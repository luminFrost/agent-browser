import { describe, expect, it } from 'vitest';
import { AuthPrompts, authDecision, authView } from './httpAuth';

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

describe('authView: 띠에 보일 것(표 5·8)', () => {
  it('요청한 host와 http 경고', () => {
    expect(authView({ isProxy: false, host: 'intra.example.com', port: 80, realm: 'HR', scheme: 'basic' }, 'http://intra.example.com/a'))
      .toEqual({ host: 'intra.example.com', proxy: false, insecure: true, text: 'intra.example.com에서 아이디와 비밀번호를 요구합니다 · 암호화되지 않은 연결' });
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

describe('AuthPrompts: 기다리는 인증', () => {
  const setup = () => {
    let changes = 0;
    const prompts = new AuthPrompts(() => { changes++; });
    const got: [string, string | undefined, string | undefined][] = [];
    const view = { host: 'h', proxy: false, insecure: true, text: 't' };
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
  it('이미 끝난 id에 다시 답해도 아무 일도 없다', () => {
    const t = setup();
    const a = t.add(1, 'a');
    t.prompts.login(a, 'u', 'p');
    t.prompts.cancel(a);
    t.prompts.login(a, 'x', 'y');
    expect(t.got).toEqual([['a', 'u', 'p']]);
  });
  it('id는 넘겨받은 번호 생성기를 쓴다(권한 띠와 순서를 견줄 수 있게, A6)', () => {
    let n = 100;
    const prompts = new AuthPrompts(() => undefined, () => ++n);
    expect(prompts.add(1, { host: 'h', proxy: false, insecure: false, text: 't' }, () => undefined)).toBe(101);
  });
});
