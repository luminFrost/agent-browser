import { describe, expect, it } from 'vitest';
import { AuthPrompts, authDecision, authKey, authView, shortHost } from './httpAuth';

// 작업 20261204-http-auth (docs/spec-http-auth.md, 막을 것 표)
const PAGE = 'https://hr.example.com/home';

describe('authDecision: 누구에게 묻나', () => {
  it('표 1: 에이전트 탭은 언제나 거부', () => {
    expect(authDecision({ isHuman: false, isMainFrameNavigation: true, isProxy: false, requestUrl: PAGE, pageUrl: PAGE })).toBe('deny');
    expect(authDecision({ isHuman: false, isMainFrameNavigation: false, isProxy: true, requestUrl: PAGE, pageUrl: PAGE })).toBe('deny');
  });
  it('A1 내 탭의 페이지 이동은 묻는다(다른 사이트로 가는 이동도)', () => {
    expect(authDecision({ isHuman: true, isMainFrameNavigation: true, isProxy: false, requestUrl: 'https://other.example.com/', pageUrl: PAGE })).toBe('ask');
  });
  it('표 4: 하위 요청은 주소창 사이트와 같은 origin만 묻고 다른 origin은 거부', () => {
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'https://hr.example.com/img.png', pageUrl: PAGE })).toBe('ask');
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'https://evil.example.com/img.png', pageUrl: PAGE })).toBe('deny');
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'http://hr.example.com/img.png', pageUrl: PAGE })).toBe('deny'); // 스킴이 다르면 다른 origin
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'https://hr.example.com/x', pageUrl: '' })).toBe('deny');
  });
  it('표 4: iframe 이동(본문 이동이 아님)은 하위 요청처럼 같은 origin만 묻는다(자체 검토 1회차)', () => {
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'https://evil.example.com/login', pageUrl: PAGE })).toBe('deny');
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: false, requestUrl: 'https://hr.example.com/frame', pageUrl: PAGE })).toBe('ask');
  });
  it('표 8: 내 탭의 프록시 인증은 묻는다', () => {
    expect(authDecision({ isHuman: true, isMainFrameNavigation: false, isProxy: true, requestUrl: 'https://evil.example.com/', pageUrl: PAGE })).toBe('ask');
  });
});

describe('authKey: 같은 인증 요구(검증 3회차 M1)', () => {
  it('프록시 여부·host·port·realm·scheme이 모두 같아야 같다', () => {
    const base = { isProxy: false, host: 'h', port: 80, realm: 'r', scheme: 'basic' };
    const url = 'https://h:80/a';
    expect(authKey(base, url)).toBe(authKey({ ...base }, 'https://h:80/b'));
    for (const diff of [{ isProxy: true }, { host: 'g' }, { port: 81 }, { realm: 'q' }, { scheme: 'digest' }]) {
      expect(authKey({ ...base, ...diff }, url)).not.toBe(authKey(base, url));
    }
  });
  it('요청 주소의 프로토콜이 다르면 다른 요구다: https 띠에 넣은 값이 보지 못한 http 요청으로 가지 않게(마지막 검증)', () => {
    const base = { isProxy: false, host: 'intranet', port: 8443, realm: 'r', scheme: 'basic' };
    expect(authKey(base, 'https://intranet:8443/')).not.toBe(authKey(base, 'http://intranet:8443/'));
    // 프록시는 요청 주소와 상관없이 같은 프록시의 같은 요구다
    const proxy = { ...base, isProxy: true };
    expect(authKey(proxy, 'https://a.example/')).toBe(authKey(proxy, 'http://b.example/'));
  });
});

describe('authView: 띠에 보일 것(표 5·8)', () => {
  it('요청한 host와 http 경고', () => {
    expect(authView({ isProxy: false, host: 'intra.example.com', port: 80, realm: 'HR', scheme: 'basic' }, 'http://intra.example.com/a'))
      .toMatchObject({ host: 'intra.example.com', shownHost: 'intra.example.com', proxy: false, insecure: true, text: 'intra.example.com에서 아이디와 비밀번호를 요구합니다 · 암호화되지 않은 연결' });
    expect(authView({ isProxy: false, host: 'intra.example.com', port: 443, realm: 'HR', scheme: 'basic' }, 'https://intra.example.com/a').insecure).toBe(false);
  });
  it('기본이 아닌 포트는 host에 붙인다', () => {
    expect(authView({ isProxy: false, host: '127.0.0.1', port: 4100, realm: '', scheme: 'basic' }, 'http://127.0.0.1:4100/auth').host).toBe('127.0.0.1:4100');
  });
  it('프록시는 "프록시"와 프록시 host. 기본 인증(basic)이면 값이 그대로 가므로 경고한다(자체 검토 1회차)', () => {
    const v = authView({ isProxy: true, host: 'proxy.corp', port: 8080, realm: 'p', scheme: 'basic' }, 'https://site.example.com/');
    expect(v).toMatchObject({ host: 'proxy.corp:8080', proxy: true, insecure: true });
    expect(v.text).toBe('프록시 proxy.corp:8080에서 아이디와 비밀번호를 요구합니다 · 암호화되지 않은 연결');
    expect(authView({ isProxy: true, host: 'proxy.corp', port: 8080, realm: 'p', scheme: 'negotiate' }, 'https://site.example.com/').insecure).toBe(false);
  });
});

describe('표 5: 긴 host로 진짜 도메인과 경고를 가리지 못한다(검증 1회차)', () => {
  it('shortHost는 길면 앞을 줄여 끝(진짜 도메인·포트)을 남긴다', () => {
    const long = `hr.company.com.${'a'.repeat(60)}.evil.localhost:8080`;
    const short = shortHost(long);
    expect(short.startsWith('…')).toBe(true);
    expect(short.endsWith('.evil.localhost:8080')).toBe(true);
    expect(short.length).toBeLessThanOrEqual(48);
    expect(shortHost('intra.example.com')).toBe('intra.example.com');
  });
  it('authView는 보일 host(shownHost)와 경고(warning)를 따로 준다. host는 줄이지 않은 값', () => {
    const long = `hr.company.com.${'a'.repeat(60)}.evil.localhost`;
    const v = authView({ isProxy: false, host: long, port: 80, realm: '', scheme: 'basic' }, `http://${long}/`);
    expect(v.host).toBe(long);
    expect(v.shownHost.endsWith('.evil.localhost')).toBe(true);
    expect(v.warning).toBe('암호화되지 않은 연결');
    expect(authView({ isProxy: false, host: 'a.com', port: 443, realm: '', scheme: 'basic' }, 'https://a.com/').warning).toBeUndefined();
  });
});

describe('AuthPrompts: 기다리는 인증', () => {
  const setup = () => {
    let changes = 0;
    const prompts = new AuthPrompts(() => { changes++; });
    const got: [string, string | undefined, string | undefined][] = [];
    const view = { host: 'h', shownHost: 'h', proxy: false, insecure: true, text: 't' };
    const add = (contentsId: number, name: string) => prompts.add(contentsId, view, (u, p) => got.push([name, u, p]));
    return { prompts, got, add, changes: () => changes };
  };
  it('A1 탭마다 맨 앞 하나를 보이고, 로그인이면 값을 넘긴 뒤 다음을 보인다', () => {
    const t = setup();
    const a = t.add(1, 'a');
    t.add(1, 'b');
    expect(t.prompts.current(1)?.id).toBe(a);
    t.prompts.login(a, 'u', 'p');
    expect(t.got).toEqual([['a', 'u', 'p']]);
    expect(t.prompts.current(1)?.id).not.toBe(a);
    expect(t.changes()).toBeGreaterThanOrEqual(3);
  });
  it('A1 취소면 값 없이 끝난다(401 페이지)', () => {
    const t = setup();
    const a = t.add(1, 'a');
    t.prompts.cancel(a);
    expect(t.got).toEqual([['a', undefined, undefined]]);
    expect(t.prompts.current(1)).toBeUndefined();
  });
  it('A7 탭을 닫거나 이동하면 그 탭의 인증은 모두 취소', () => {
    const t = setup();
    t.add(1, 'a'); t.add(1, 'b'); t.add(2, 'c');
    t.prompts.cancelTab(1);
    expect(t.got).toEqual([['a', undefined, undefined], ['b', undefined, undefined]]);
    expect(t.prompts.current(2)).toBeDefined();
  });
  it('A7 멈추기·실패: 그 주소를 기다리던 인증만 취소한다(새 이동의 인증은 남는다, 검증 1회차)', () => {
    let changes = 0;
    const prompts = new AuthPrompts(() => { changes++; });
    const got: string[] = [];
    const view = { host: 'h', shownHost: 'h', proxy: false, insecure: false, text: 't' };
    prompts.add(1, view, (u) => got.push(`a:${u ?? 'cancel'}`), 'http://h/a');
    prompts.add(1, view, (u) => got.push(`b:${u ?? 'cancel'}`), 'http://h/b');
    prompts.cancelUrl(1, 'http://h/a#x');
    expect(got).toEqual(['a:cancel']);
    expect(prompts.current(1)).toBeDefined();
    prompts.cancelUrl(2, 'http://h/b');
    expect(got).toEqual(['a:cancel']);
    expect(changes).toBeGreaterThan(0);
  });
  it('이미 끝난 id에 다시 답해도 아무 일도 없다', () => {
    const t = setup();
    const a = t.add(1, 'a');
    t.prompts.login(a, 'u', 'p');
    t.prompts.cancel(a);
    t.prompts.login(a, 'x', 'y');
    expect(t.got).toEqual([['a', 'u', 'p']]);
  });
  it('같은 탭의 같은 인증 요구는 띠 하나로 묶고, 로그인하면 묶인 요청을 모두 끝낸다(검증 3회차 M1)', () => {
    let changes = 0;
    const prompts = new AuthPrompts(() => { changes++; });
    const got: string[] = [];
    const view = { host: 'h', shownHost: 'h', proxy: false, insecure: false, text: 't' };
    const a = prompts.add(1, view, (u) => got.push(`a:${u ?? 'cancel'}`), 'http://h/1', 'k');
    const before = changes;
    const b = prompts.add(1, view, (u) => got.push(`b:${u ?? 'cancel'}`), 'http://h/2', 'k');
    expect(b).toBe(a); // 새 띠가 아니다
    expect(changes).toBe(before); // 띠가 바뀌지 않는다
    const other = prompts.add(1, view, (u) => got.push(`c:${u ?? 'cancel'}`), 'http://h/3', 'other-realm');
    expect(other).not.toBe(a);
    prompts.login(a, 'u', 'p');
    expect(got).toEqual(['a:u', 'b:u']); // 한 번씩만 부른다
    expect(prompts.current(1)?.id).toBe(other);
    prompts.login(a, 'x', 'y');
    expect(got).toEqual(['a:u', 'b:u']);
  });
  it('로그인하면 다른 탭에서 같은 인증 요구를 기다리는 띠도 함께 끝난다. 취소는 그 띠만(검증 3회차 M1)', () => {
    const prompts = new AuthPrompts(() => undefined);
    const got: string[] = [];
    const view = { host: 'proxy', shownHost: 'proxy', proxy: true, insecure: true, text: 't' };
    const a = prompts.add(1, view, (u) => got.push(`a:${u ?? 'cancel'}`), 'http://x/', 'k');
    const b = prompts.add(2, view, (u) => got.push(`b:${u ?? 'cancel'}`), 'http://y/', 'k');
    prompts.add(3, view, (u) => got.push(`c:${u ?? 'cancel'}`), 'http://z/', 'k');
    expect(b).not.toBe(a); // 탭마다 띠는 따로
    prompts.cancel(b);
    expect(got).toEqual(['b:cancel']);
    expect(prompts.current(1)?.id).toBe(a);
    prompts.login(a, 'u', 'p');
    expect(got).toEqual(['b:cancel', 'a:u', 'c:u']);
    expect(prompts.current(3)).toBeUndefined();
  });
  it('묶인 띠에서 멈추기·실패한 주소의 요청만 빠지고, 다 빠지면 띠가 사라진다(검증 3회차)', () => {
    const prompts = new AuthPrompts(() => undefined);
    const got: string[] = [];
    const view = { host: 'h', shownHost: 'h', proxy: false, insecure: false, text: 't' };
    const a = prompts.add(1, view, (u) => got.push(`a:${u ?? 'cancel'}`), 'http://h/1', 'k');
    prompts.add(1, view, (u) => got.push(`b:${u ?? 'cancel'}`), 'http://h/2', 'k');
    prompts.cancelUrl(1, 'http://h/1');
    expect(got).toEqual(['a:cancel']);
    expect(prompts.current(1)?.id).toBe(a);
    prompts.cancelUrl(1, 'http://h/2');
    expect(got).toEqual(['a:cancel', 'b:cancel']);
    expect(prompts.current(1)).toBeUndefined();
  });
  it('id는 넘겨받은 번호 생성기를 쓴다(권한 띠와 순서를 견줄 수 있게, A6)', () => {
    let n = 100;
    const prompts = new AuthPrompts(() => undefined, () => ++n);
    expect(prompts.add(1, { host: 'h', shownHost: 'h', proxy: false, insecure: false, text: 't' }, () => undefined)).toBe(101);
  });
});
