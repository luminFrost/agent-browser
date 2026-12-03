import { describe, expect, it } from 'vitest';
import { asksOf, decideCheck, decideRequest, displayShareAllowed, originOf, PermissionMemory, PermissionPrompts, promptText } from './sitePermissions';

// 작업 20261203-site-permissions: 권한 허용 목록(spec-site-permissions.md "권한 허용 목록")
const O = 'https://meet.example.com';

describe('asksOf: 요청이 무엇을 묻는가', () => {
  it('media는 mediaTypes로 마이크·카메라를 가른다', () => {
    expect(asksOf('media', ['audio'])).toEqual(['microphone']);
    expect(asksOf('media', ['video'])).toEqual(['camera']);
    expect(asksOf('media', ['audio', 'video'])).toEqual(['microphone', 'camera']);
  });
  it('display-capture는 화면 공유', () => expect(asksOf('display-capture', ['video'])).toEqual(['display']));
  it('mediaTypes가 비었거나 모르는 값이면 물을 것이 없다(거부)', () => {
    expect(asksOf('media', [])).toBeUndefined();
    expect(asksOf('media', undefined)).toBeUndefined();
    expect(asksOf('media', ['audio', 'weird'])).toBeUndefined();
  });
  it('묻는 권한이 아니면 없다', () => expect(asksOf('notifications', undefined)).toBeUndefined());
});

describe('decideRequest: 요청 처리기', () => {
  const fresh = () => new PermissionMemory();
  it('P5 에이전트 탭: 전체 화면만 허용(탭 안에서), 나머지는 모두 거부', () => {
    const m = fresh();
    m.answer(O, ['microphone', 'camera', 'display'], true); // 사람 탭에서 허용해도
    expect(decideRequest({ permission: 'fullscreen', isHuman: false }, O, m)).toEqual({ kind: 'allow' });
    for (const p of ['media', 'display-capture', 'clipboard-sanitized-write', 'clipboard-read', 'notifications', 'geolocation', 'unknown', 'some-future-permission']) {
      expect(decideRequest({ permission: p, isHuman: false, mediaTypes: ['audio'] }, O, m)).toEqual({ kind: 'deny' });
    }
  });
  it('P4 사람 탭: 복사·전체 화면은 묻지 않고 허용', () => {
    expect(decideRequest({ permission: 'clipboard-sanitized-write', isHuman: true }, O, fresh())).toEqual({ kind: 'allow' });
    expect(decideRequest({ permission: 'fullscreen', isHuman: true }, O, fresh())).toEqual({ kind: 'allow' });
  });
  it('사람 탭: 목록에 없는 권한(새 이름 포함)은 거부', () => {
    for (const p of ['notifications', 'geolocation', 'clipboard-read', 'midi', 'usb', 'some-future-permission']) {
      expect(decideRequest({ permission: p, isHuman: true }, O, fresh())).toEqual({ kind: 'deny' });
    }
  });
  it('P2 사람 탭: 마이크·카메라·화면 공유는 묻는다', () => {
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio', 'video'] }, O, fresh())).toEqual({ kind: 'ask', asks: ['microphone', 'camera'] });
    expect(decideRequest({ permission: 'display-capture', isHuman: true, mediaTypes: ['video'] }, O, fresh())).toEqual({ kind: 'ask', asks: ['display'] });
  });
  it('P3 기억: 모두 허용했으면 허용, 하나라도 거부했으면 거부, 모르는 것이 있으면 다시 묻는다', () => {
    const m = fresh();
    m.answer(O, ['microphone'], true);
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio'] }, O, m)).toEqual({ kind: 'allow' });
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio', 'video'] }, O, m)).toEqual({ kind: 'ask', asks: ['microphone', 'camera'] });
    m.answer(O, ['camera'], false);
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio', 'video'] }, O, m)).toEqual({ kind: 'deny' });
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio'] }, O, m)).toEqual({ kind: 'allow' });
  });
  it('화면 공유는 기억하지 않고 매번 묻는다(고르기 창이 없으면 화면 전체가 묻지 않고 넘어가므로, 자체 검토 1회차)', () => {
    const m = fresh();
    m.answer(O, ['display'], true);
    expect(decideRequest({ permission: 'display-capture', isHuman: true, mediaTypes: ['video'] }, O, m)).toEqual({ kind: 'ask', asks: ['display'] });
    m.answer(O, ['microphone', 'display'], true);
    expect(m.get(O, 'microphone')).toBe(true);
    expect(m.get(O, 'display')).toBeUndefined();
  });
  it('P3 기억은 사이트(origin)마다 따로다', () => {
    const m = fresh();
    m.answer(O, ['microphone'], true);
    expect(decideRequest({ permission: 'media', isHuman: true, mediaTypes: ['audio'] }, 'https://other.example.com', m)).toEqual({ kind: 'ask', asks: ['microphone'] });
  });
});

describe('decideCheck: 권한 조회(navigator.permissions.query 등)', () => {
  it('에이전트 탭은 모두 거짓', () => {
    const m = new PermissionMemory();
    m.answer(O, ['microphone'], true);
    for (const p of ['media', 'clipboard-sanitized-write', 'fullscreen', 'notifications']) expect(decideCheck({ permission: p, isHuman: false, mediaType: 'audio' }, O, m)).toBe(false);
  });
  it('사람 탭: 복사·전체 화면은 참, 목록 밖은 거짓', () => {
    const m = new PermissionMemory();
    expect(decideCheck({ permission: 'clipboard-sanitized-write', isHuman: true }, O, m)).toBe(true);
    expect(decideCheck({ permission: 'fullscreen', isHuman: true }, O, m)).toBe(true);
    expect(decideCheck({ permission: 'notifications', isHuman: true }, O, m)).toBe(false);
    expect(decideCheck({ permission: 'geolocation', isHuman: true }, O, m)).toBe(false);
  });
  it('사람 탭 마이크·카메라: 띠에서 허용한 사이트만 참. 묻기 전·거부면 거짓(장치 이름이 묻지 않고 새지 않게, 사람 결정 2026-12-03)', () => {
    const m = new PermissionMemory();
    expect(decideCheck({ permission: 'media', isHuman: true, mediaType: 'audio' }, O, m)).toBe(false);
    m.answer(O, ['microphone'], true);
    expect(decideCheck({ permission: 'media', isHuman: true, mediaType: 'audio' }, O, m)).toBe(true);
    expect(decideCheck({ permission: 'media', isHuman: true, mediaType: 'video' }, O, m)).toBe(false);
    m.answer(O, ['camera'], false);
    expect(decideCheck({ permission: 'media', isHuman: true, mediaType: 'video' }, O, m)).toBe(false);
    expect(decideCheck({ permission: 'media', isHuman: true, mediaType: 'unknown' }, O, m)).toBe(false);
  });
});

describe('originOf·promptText', () => {
  it('끝 / 가 있든 없든 같은 origin', () => {
    expect(originOf('http://127.0.0.1:4000/')).toBe('http://127.0.0.1:4000');
    expect(originOf('http://127.0.0.1:4000/a?b=1')).toBe('http://127.0.0.1:4000');
    expect(originOf('not a url')).toBeUndefined();
  });
  it('띠 문구에 사이트와 권한이 들어간다', () => {
    expect(promptText('meet.example.com', ['microphone', 'camera'])).toBe('meet.example.com에서 마이크·카메라를 쓰려고 합니다');
    expect(promptText('a.com', ['display'])).toBe('a.com에서 화면 공유를 쓰려고 합니다');
  });
});

describe('PermissionPrompts: 묻는 중인 요청(띠)', () => {
  const setup = () => {
    const memory = new PermissionMemory();
    let changes = 0;
    const prompts = new PermissionPrompts(memory, () => { changes++; });
    const answers: [string, boolean][] = [];
    const add = (contentsId: number, origin: string, asks: ('microphone' | 'camera' | 'display')[], name: string) =>
      prompts.add(contentsId, origin, new URL(origin).host, asks, (allow) => answers.push([name, allow]));
    return { memory, prompts, answers, add, changes: () => changes };
  };
  it('P2 탭마다 맨 앞 요청 하나를 보이고, 답하면 콜백·기억 후 다음을 보인다', () => {
    const t = setup();
    t.add(1, O, ['microphone'], 'a');
    t.add(1, O, ['display'], 'b');
    expect(t.prompts.current(1)).toMatchObject({ host: 'meet.example.com', text: 'meet.example.com에서 마이크를 쓰려고 합니다' });
    expect(t.prompts.current(2)).toBeUndefined();
    t.prompts.answer(t.prompts.current(1)!.id, true);
    expect(t.answers).toEqual([['a', true]]);
    expect(t.memory.get(O, 'microphone')).toBe(true);
    expect(t.prompts.current(1)?.text).toContain('화면 공유');
    expect(t.changes()).toBeGreaterThanOrEqual(3);
  });
  it('P3 답하면 같은 사이트의 다른 탭에서 기다리던 같은 요청도 함께 풀린다(다른 사이트는 그대로)', () => {
    const t = setup();
    t.add(1, O, ['microphone'], 'a');
    t.add(2, O, ['microphone'], 'b');
    t.add(3, 'https://other.example.com', ['microphone'], 'c');
    t.prompts.answer(t.prompts.current(1)!.id, false);
    expect(t.answers).toEqual([['a', false], ['b', false]]);
    expect(t.prompts.current(2)).toBeUndefined();
    expect(t.prompts.current(3)).toBeDefined();
  });
  it('P2 이동·닫기(cancel)면 그 탭의 요청은 모두 거부로 끝나고 기억하지 않는다', () => {
    const t = setup();
    t.add(1, O, ['microphone'], 'a');
    t.add(1, O, ['camera'], 'b');
    t.prompts.cancel(1);
    expect(t.answers).toEqual([['a', false], ['b', false]]);
    expect(t.prompts.current(1)).toBeUndefined();
    expect(t.memory.get(O, 'microphone')).toBeUndefined();
  });
  it('이미 끝난 id에 다시 답해도 아무 일도 없다(두 번 누름)', () => {
    const t = setup();
    const id = t.add(1, O, ['microphone'], 'a');
    t.prompts.answer(id, true);
    t.prompts.answer(id, false);
    expect(t.answers).toEqual([['a', true]]);
  });
});

describe('displayShareAllowed: 화면 공유 처리기의 마지막 확인(자체 검토 2회차)', () => {
  it('요청한 프레임이 사람 탭에 있을 때만 준다', () => {
    const isHuman = (id: number) => id === 7;
    expect(displayShareAllowed(7, isHuman)).toBe(true);
    expect(displayShareAllowed(8, isHuman)).toBe(false);
    expect(displayShareAllowed(undefined, isHuman)).toBe(false);
  });
});
