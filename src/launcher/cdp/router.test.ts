import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { CdpMessage, CdpPipe } from '../cdpPipe';
import type { Connection } from './connection';
import { Router } from './router';

/** 응답을 테스트가 직접 주는 가짜 파이프 */
class FakePipe extends EventEmitter {
  readonly raw: CdpMessage[] = [];
  readonly calls: { method: string; params: Record<string, unknown>; resolve(r: Record<string, unknown>): void }[] = [];
  sendRaw(m: CdpMessage) { this.raw.push(m); }
  send(method: string, params: Record<string, unknown> = {}) {
    return new Promise<Record<string, unknown>>((resolve) => this.calls.push({ method, params, resolve }));
  }
  /** 브라우저가 보낸 메시지 */
  emitBrowser(m: CdpMessage) { this.emit('message', m); }
  answer(method: string, result: Record<string, unknown>) {
    const i = this.calls.findIndex((c) => c.method === method);
    if (i < 0) throw new Error(`${method} 호출 없음`);
    const [c] = this.calls.splice(i, 1);
    c.resolve(result);
  }
}

const fakeConn = (name: string) => {
  const got: CdpMessage[] = [];
  const conn = { name, closed: false, sessions: new Set<string>(), deliverEvent: (m: CdpMessage) => got.push(m), sendToClient: (m: CdpMessage) => got.push(m) };
  return { conn: conn as unknown as Connection & { closed: boolean }, got };
};
const tick = () => new Promise((r) => setImmediate(r));
const attachedEvent = (sessionId: string, targetId: string): CdpMessage => ({ method: 'Target.attachedToTarget', params: { sessionId, targetInfo: { targetId, type: 'page', title: '', url: '' }, waitingForDebugger: false } });

describe('Router (검증 2회차 경쟁 상황)', () => {
  it('끊긴 연결의 attach 이벤트는 같은 탭을 기다리는 다른 연결에 가지 않고 바로 떼어진다', async () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    const b = fakeConn('B');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'T', flatten: true } });
    router.forward(b.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'T', flatten: true } });
    a.conn.closed = true;
    router.release(a.conn);
    pipe.emitBrowser(attachedEvent('S-A', 'T')); // 브라우저는 요청 순서대로 답한다: 먼저 A의 것
    pipe.emitBrowser(attachedEvent('S-B', 'T'));
    await tick();
    expect(b.got.map((m) => (m.params as { sessionId?: string })?.sessionId)).toEqual(['S-B']);
    expect(router.ownerOf('S-A')).toBeUndefined();
    expect(pipe.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'S-A')).toBe(true);
  });

  it('범위에 더하는 중에 탭이 닫히면, 더하기가 끝나도 범위에 남지 않는다', async () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const scope = router.addScope('s1', { newTab: async () => '', closeTab: async () => undefined, activateTab: async () => undefined });
    const adding = router.addTarget('s1', 'P');
    await tick();
    pipe.answer('Target.getTargetInfo', { targetInfo: { targetId: 'P', type: 'page', title: '', url: '' } });
    await tick();
    router.removeTarget('s1', 'P'); // 짝 tab을 찾는 중에 닫힘
    pipe.answer('Target.getTargets', { targetInfos: [] });
    await adding;
    expect(scope.owns('P')).toBe(false);
  });
});

describe('Router (검증 3회차)', () => {
  it('짝 tab을 더하는 동안(연결의 자동 붙기를 기다리는 동안) 닫혀도 page는 범위에 남지 않는다', async () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const scope = router.addScope('s1', { newTab: async () => '', closeTab: async () => undefined, activateTab: async () => undefined });
    let releaseTabAdd!: () => void;
    const slowConn = { onTargetAdded: () => new Promise<void>((r) => { releaseTabAdd = r; }), onTargetRemoved: () => undefined };
    scope.connections.add(slowConn as unknown as Connection);
    const adding = router.addTarget('s1', 'P');
    await tick();
    pipe.answer('Target.getTargetInfo', { targetInfo: { targetId: 'P', type: 'page', title: '', url: '' } });
    await tick();
    pipe.answer('Target.getTargets', { targetInfos: [{ targetId: 'T', type: 'tab', title: '', url: '' }] });
    await tick();
    pipe.answer('Target.attachToTarget', { sessionId: 'TS' }); // probeTab
    await tick();
    pipe.emitBrowser({ sessionId: 'TS', method: 'Target.attachedToTarget', params: { sessionId: 'PS', targetInfo: { targetId: 'P', type: 'page', title: '', url: '' } } });
    pipe.answer('Target.setAutoAttach', {});
    await tick();
    pipe.answer('Target.detachFromTarget', {});
    await tick();
    expect(scope.owns('T')).toBe(true); // tab을 더하고 연결을 기다리는 중
    router.removeTarget('s1', 'P');
    releaseTabAdd();
    await adding;
    expect(scope.owns('P')).toBe(false);
  });
});

describe('Router (확장 숨김 검증 1회차 Major-1: 확장 출처 자식 대상)', () => {
  const ownedPage = () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'P', flatten: true } });
    pipe.emitBrowser(attachedEvent('PS', 'P'));
    return { pipe, router, a };
  };
  const child = (sessionId: string, targetId: string, url: string): CdpMessage => ({ sessionId: 'PS', method: 'Target.attachedToTarget', params: { sessionId, targetInfo: { targetId, type: 'iframe', title: '', url }, waitingForDebugger: false } });

  it('chrome-extension:// 자식 대상의 attachedToTarget은 주지 않고, 그 세션은 주인이 없으며 런처가 뗀다', () => {
    const { pipe, router, a } = ownedPage();
    pipe.emitBrowser(child('XS', 'X', 'chrome-extension://abc/frame.html'));
    pipe.emitBrowser({ sessionId: 'XS', method: 'Runtime.executionContextCreated', params: { context: { id: 1, origin: 'chrome-extension://abc', name: '' } } });
    expect(a.got.filter((m) => JSON.stringify(m).includes('chrome-extension'))).toEqual([]);
    expect(router.ownerOf('XS')).toBeUndefined();
    expect(pipe.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'XS')).toBe(true);
  });

  it('웹 자식 대상은 그대로 그 연결 것이다', () => {
    const { pipe, router, a } = ownedPage();
    pipe.emitBrowser(child('WS', 'W', 'http://127.0.0.1:1/frame'));
    expect(router.ownerOf('WS')).toBe(a.conn);
    expect(a.got.some((m) => m.method === 'Target.attachedToTarget' && m.params?.sessionId === 'WS')).toBe(true);
  });

  it('이미 준 자식 대상이 chrome-extension://으로 바뀌면 그 세션을 빼앗아 떼고, 이벤트를 주지 않는다', () => {
    const { pipe, router, a } = ownedPage();
    pipe.emitBrowser(child('WS', 'W', 'http://127.0.0.1:1/frame'));
    pipe.emitBrowser({ method: 'Target.targetInfoChanged', params: { targetInfo: { targetId: 'W', type: 'iframe', title: '', url: 'chrome-extension://abc/frame.html' } } });
    expect(router.ownerOf('WS')).toBeUndefined();
    expect(pipe.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'WS')).toBe(true);
    const before = a.got.length;
    pipe.emitBrowser({ sessionId: 'WS', method: 'Runtime.consoleAPICalled', params: { executionContextId: 1, args: [] } });
    expect(a.got.length).toBe(before);
  });
});

describe('Router (spec-ext-hiding H4·H5·F3: 확장 주소 대상과 자식 감시)', () => {
  const ownedPage = () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'P', flatten: true } });
    pipe.emitBrowser(attachedEvent('PS', 'P'));
    return { pipe, router, a };
  };
  const detached = (pipe: FakePipe, sessionId: string) => pipe.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === sessionId);

  it('attach 사이에 확장 주소가 된 대상의 attachedToTarget은 주지 않고 런처가 뗀다. 그 detached도 알리지 않는다', () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'X', flatten: true } });
    pipe.emitBrowser({ method: 'Target.attachedToTarget', params: { sessionId: 'XS', targetInfo: { targetId: 'X', type: 'page', title: '', url: 'chrome-extension://abc/frame.html' }, waitingForDebugger: false } });
    expect(router.ownerOf('XS')).toBeUndefined();
    expect(detached(pipe, 'XS')).toBe(true);
    pipe.emitBrowser({ method: 'Target.detachedFromTarget', params: { sessionId: 'XS' } });
    expect(a.got).toEqual([]);
  });

  it('자기 탭의 주 프레임이 확장 주소로 가기 시작하면 그 이벤트는 주지 않되 세션은 그대로다(막힌 이동일 수 있다, 검증 3회차 Major-2)', () => {
    const { pipe, router, a } = ownedPage();
    const before = a.got.length;
    pipe.emitBrowser({ sessionId: 'PS', method: 'Page.frameStartedNavigating', params: { frameId: 'P', url: 'chrome-extension://abc/frame.html', loaderId: 'L' } });
    expect(router.ownerOf('PS')).toBe(a.conn);
    expect(detached(pipe, 'PS')).toBe(false);
    expect(a.got.length).toBe(before);
  });

  it('주 프레임이 확장 주소로 커밋되면(frameNavigated) 세션을 빼앗고 에이전트에게 detachedFromTarget을 알린다(검증 3회차 Major-2)', () => {
    const { pipe, router, a } = ownedPage();
    pipe.emitBrowser({ sessionId: 'PS', method: 'Page.frameNavigated', params: { frame: { id: 'P', url: 'chrome-extension://abc/frame.html' }, type: 'Navigation' } });
    expect(router.ownerOf('PS')).toBeUndefined();
    expect(detached(pipe, 'PS')).toBe(true);
    expect(router.targetOfSession('PS')).toBeUndefined();
    expect(a.got.filter((m) => m.method === 'Target.detachedFromTarget')).toEqual([{ method: 'Target.detachedFromTarget', params: { sessionId: 'PS', targetId: 'P' } }]);
    expect(JSON.stringify(a.got)).not.toContain('chrome-extension');
  });

  it('빼앗은 자식 세션의 detachedFromTarget은 부모 세션으로 알린다', () => {
    const { pipe, router, a } = ownedPage();
    pipe.emitBrowser({ sessionId: 'PS', method: 'Target.attachedToTarget', params: { sessionId: 'WS', targetInfo: { targetId: 'W', type: 'iframe', title: '', url: 'http://127.0.0.1:1/frame' }, waitingForDebugger: false } });
    pipe.emitBrowser({ method: 'Target.targetInfoChanged', params: { targetInfo: { targetId: 'W', type: 'iframe', title: '', url: 'chrome-extension://abc/frame.html' } } });
    expect(router.ownerOf('WS')).toBeUndefined();
    expect(a.got.filter((m) => m.method === 'Target.detachedFromTarget')).toEqual([{ sessionId: 'PS', method: 'Target.detachedFromTarget', params: { sessionId: 'WS', targetId: 'W' } }]);
  });

  it('확장 주소가 아닌 웹 이벤트는 그 글자가 쿼리·문구에 들어 있어도 준다(검증 3회차 Major-1)', () => {
    const { pipe, a } = ownedPage();
    const before = a.got.length;
    pipe.emitBrowser({ sessionId: 'PS', method: 'Page.frameNavigated', params: { frame: { id: 'P', url: 'https://ex.com/?next=chrome-extension://abc/' }, type: 'Navigation' } });
    pipe.emitBrowser({ sessionId: 'PS', method: 'Page.javascriptDialogOpening', params: { url: 'https://ex.com/', message: 'open chrome-extension://abc/ please', type: 'alert' } });
    pipe.emitBrowser({ sessionId: 'PS', method: 'Network.requestWillBeSent', params: { requestId: 'r3', request: { url: 'https://ex.com/a', headers: { Referer: 'chrome-extension://abc/x' } } } });
    expect(a.got.length).toBe(before + 3);
    // 웹 주소의 가로챈 요청은 에이전트에게 가고 런처가 대신 이어 보내지 않는다
    pipe.emitBrowser({ sessionId: 'PS', method: 'Fetch.requestPaused', params: { requestId: 'q2', request: { url: 'https://ex.com/?u=chrome-extension://abc/' } } });
    expect(a.got.length).toBe(before + 4);
    expect(pipe.calls.some((c) => c.method === 'Fetch.continueRequest' && c.params.requestId === 'q2')).toBe(false);
  });

  it('attach 응답이 먼저 와 성공을 받은 뒤 확장 주소로 드러나면 에이전트에게 detachedFromTarget을 알린다', () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 8, method: 'Target.attachToTarget', params: { targetId: 'X', flatten: true } });
    const sent = pipe.raw.find((m) => m.method === 'Target.attachToTarget')!;
    pipe.emitBrowser({ id: sent.id, result: { sessionId: 'XS' } });
    pipe.emitBrowser({ method: 'Target.attachedToTarget', params: { sessionId: 'XS', targetInfo: { targetId: 'X', type: 'page', title: '', url: 'chrome-extension://abc/frame.html' }, waitingForDebugger: false } });
    expect(router.ownerOf('XS')).toBeUndefined();
    expect(a.got.at(-1)).toEqual({ method: 'Target.detachedFromTarget', params: { sessionId: 'XS', targetId: 'X' } });
    pipe.emitBrowser({ method: 'Target.detachedFromTarget', params: { sessionId: 'XS' } });
    expect(a.got.filter((m) => m.method === 'Target.detachedFromTarget').length).toBe(1);
  });

  it('attach 사이에 숨긴(withheld) 세션은 뒤이은 attach 응답으로 되살아나지 않고, 에이전트에게는 오류로 답한다(검증 3회차 Major-3)', () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 7, method: 'Target.attachToTarget', params: { targetId: 'X', flatten: true } });
    pipe.emitBrowser({ method: 'Target.attachedToTarget', params: { sessionId: 'XS', targetInfo: { targetId: 'X', type: 'page', title: '', url: 'chrome-extension://abc/frame.html' }, waitingForDebugger: false } });
    const sent = pipe.raw.find((m) => m.method === 'Target.attachToTarget')!;
    pipe.emitBrowser({ id: sent.id, result: { sessionId: 'XS' } });
    expect(router.ownerOf('XS')).toBeUndefined();
    expect(a.conn.sessions.has('XS')).toBe(false);
    expect(a.got).toEqual([{ id: 7, error: { code: -32000, message: 'agent-browser: 확장 프로그램 페이지인 탭에는 붙을 수 없다' } }]);
  });

  it('자식 프레임이 확장 주소로 가는 Page 이벤트는 주지 않되 세션은 그대로다(확장 iframe은 따로 막힌다)', () => {
    const { pipe, router, a } = ownedPage();
    const before = a.got.length;
    pipe.emitBrowser({ sessionId: 'PS', method: 'Page.frameNavigated', params: { frame: { id: 'F', parentId: 'P', url: 'chrome-extension://abc/frame.html' } } });
    pipe.emitBrowser({ sessionId: 'PS', method: 'Network.requestWillBeSent', params: { requestId: 'r1', request: { url: 'chrome-extension://abc/x.png' } } });
    expect(a.got.length).toBe(before);
    expect(router.ownerOf('PS')).toBe(a.conn);
    pipe.emitBrowser({ sessionId: 'PS', method: 'Network.requestWillBeSent', params: { requestId: 'r2', request: { url: 'http://127.0.0.1:1/x.png' } } });
    expect(a.got.length).toBe(before + 1);
  });

  it('주지 않은 확장 주소의 가로챈 요청은 런처가 이어 보낸다(멈춘 채 남지 않게)', () => {
    const { pipe } = ownedPage();
    pipe.emitBrowser({ sessionId: 'PS', method: 'Fetch.requestPaused', params: { requestId: 'q1', request: { url: 'chrome-extension://abc/x.js' } } });
    expect(pipe.calls.some((c) => c.method === 'Fetch.continueRequest' && c.params.requestId === 'q1')).toBe(true);
  });
});

describe('Router (검증 1회차 F6: 확장 프레임만 있는 멈춤)', () => {
  it('주지 않은 Debugger.paused는 런처가 그 세션에서 resume한다. 보여 준 멈춤은 건드리지 않는다', () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'P', flatten: true } });
    pipe.emitBrowser(attachedEvent('PS', 'P'));
    pipe.emitBrowser({ sessionId: 'PS', method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's1' }, url: 'http://127.0.0.1:1/a.js' }], reason: 'other' } });
    expect(pipe.calls.some((c) => c.method === 'Debugger.resume')).toBe(false);
    pipe.emitBrowser({ sessionId: 'PS', method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's2' }, url: 'chrome-extension://abc/cs.js' }], reason: 'exception' } });
    expect(pipe.calls.some((c) => c.method === 'Debugger.resume')).toBe(true);
  });
});

describe('Router (검증 4회차 CR-1·CR-11)', () => {
  it('CR-1: 같은 연결이 같은 탭에 attach를 두 번 보낸 사이 확장 주소가 되면 둘 다 주인이 되지 않는다', () => {
    const pipe = new FakePipe();
    const router = new Router(pipe as unknown as CdpPipe);
    const a = fakeConn('A');
    router.forward(a.conn, { id: 1, method: 'Target.attachToTarget', params: { targetId: 'X', flatten: true } });
    router.forward(a.conn, { id: 2, method: 'Target.attachToTarget', params: { targetId: 'X', flatten: true } });
    const [s1, s2] = pipe.raw.filter((m) => m.method === 'Target.attachToTarget');
    const ext = (sessionId: string): CdpMessage => ({ method: 'Target.attachedToTarget', params: { sessionId, targetInfo: { targetId: 'X', type: 'page', title: '', url: 'chrome-extension://abc/frame.html' }, waitingForDebugger: false } });
    pipe.emitBrowser(ext('A1'));
    pipe.emitBrowser({ id: s1.id, result: { sessionId: 'A1' } });
    pipe.emitBrowser(ext('A2'));
    pipe.emitBrowser({ id: s2.id, result: { sessionId: 'A2' } });
    expect(router.ownerOf('A1')).toBeUndefined();
    expect(router.ownerOf('A2')).toBeUndefined();
    expect(a.got.filter((m) => m.result)).toEqual([]);
  });

  it('CR-11: 감시 세션이 콘솔·예외 객체를 받으면 잠시 뒤 console 객체 그룹을 놓는다(렌더러 메모리가 쌓이지 않게)', async () => {
    vi.useFakeTimers();
    try {
      const pipe = new FakePipe();
      const router = new Router(pipe as unknown as CdpPipe);
      void (router as unknown as { watchSession(s: string, t: string): Promise<void> }).watchSession('WS', 'P');
      for (let i = 0; i < 5; i++) pipe.emitBrowser({ sessionId: 'WS', method: 'Runtime.consoleAPICalled', params: { type: 'log', executionContextId: 1, args: [{ type: 'object', objectId: `1.1.${i}` }] } });
      expect(pipe.calls.filter((c) => c.method === 'Runtime.releaseObjectGroup')).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
      const released = pipe.calls.filter((c) => c.method === 'Runtime.releaseObjectGroup');
      expect(released.map((c) => c.params)).toEqual([{ objectGroup: 'console' }]);
    } finally { vi.useRealTimers(); }
  });
});
