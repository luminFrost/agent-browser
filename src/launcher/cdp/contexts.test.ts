import { describe, expect, it } from 'vitest';
import { checkContextUse, ContextRegistry, filterContextEvent, INVALID_OBJECT_MESSAGE, NO_CONTEXT_MESSAGE, pinContext } from './contexts';

const page = { id: 1, origin: 'http://127.0.0.1:5000', name: '', uniqueId: 'u-page' };
const ext = { id: 2, origin: 'chrome-extension://abc', name: 'ab-test-ext', uniqueId: 'u-ext' };
const created = (context: object) => ({ method: 'Runtime.executionContextCreated', params: { context } });
/** 런처 감시 세션이 페이지 문맥과 확장 문맥을 본 대상 */
const registry = () => {
  const r = new ContextRegistry();
  r.observe(created(page));
  r.observe(created(ext));
  return r;
};

describe('확장 숨김: 문맥 기록과 이벤트 거르기', () => {
  it('확장 출처 문맥의 생성·소멸·콘솔·예외·바인딩 이벤트는 주지 않고, 페이지 문맥 것은 준다', () => {
    expect(filterContextEvent(created(ext), new ContextRegistry())).toBeUndefined(); // 생김은 출처만으로 거른다(감시가 아직 못 봤어도)
    const r = registry();
    expect(filterContextEvent(created(page), r)).toBeDefined();
    expect(filterContextEvent(created(ext), r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: 2 } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 2, args: [] } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 1, args: [{ objectId: '7.2.3' }] } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 1, args: [{ objectId: '7.1.3' }] } }, r)).toBeDefined();
    expect(filterContextEvent({ method: 'Runtime.exceptionThrown', params: { exceptionDetails: { executionContextId: 2 } } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.bindingCalled', params: { executionContextId: 2 } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.inspectRequested', params: { object: { objectId: '7.2.1' } } }, r)).toBeUndefined();
  });

  it('확장 스크립트는 scriptParsed를 주지 않고, 그 스크립트의 멈춤 프레임은 지운다', () => {
    const r = registry();
    expect(filterContextEvent({ method: 'Debugger.scriptParsed', params: { scriptId: 's-ext', url: 'chrome-extension://abc/cs.js', executionContextId: 2 } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Debugger.scriptParsed', params: { scriptId: 's-page', url: 'http://127.0.0.1:5000/a.js', executionContextId: 1 } }, r)).toBeDefined();
    const onlyExt = { method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's-ext' } }], reason: 'other' } };
    expect(filterContextEvent(onlyExt, r)).toBeUndefined();
    const mixed = filterContextEvent({ method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's-ext' } }, { location: { scriptId: 's-page' } }], data: { objectId: '7.2.9' }, reason: 'exception' } }, r);
    expect(mixed?.params).toEqual({ callFrames: [{ location: { scriptId: 's-page' } }], reason: 'exception' });
  });

  it('확장 주소나 확장 문맥 객체를 담은 Log.entryAdded는 주지 않는다', () => {
    const r = registry();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { url: 'chrome-extension://abc/bg.js', text: 'x' } } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { args: [{ objectId: '7.2.1' }], text: 'x' } } }, r)).toBeUndefined();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { url: 'http://127.0.0.1:5000/', text: 'x' } } }, r)).toBeDefined();
  });
});

describe('확장 숨김: 명령 거부', () => {
  const r = registry();
  it.each([
    ['Runtime.evaluate', { expression: '1', contextId: 2 }],
    ['Runtime.evaluate', { expression: '1', uniqueContextId: 'u-ext' }],
    ['Runtime.callFunctionOn', { functionDeclaration: 'f', executionContextId: 2 }],
    ['Runtime.callFunctionOn', { functionDeclaration: 'f', objectId: '7.2.1' }],
    ['Runtime.callFunctionOn', { functionDeclaration: 'f', objectId: '7.1.1', arguments: [{ objectId: '7.2.5' }] }],
    ['Runtime.getProperties', { objectId: '7.2.1' }],
    ['Runtime.awaitPromise', { promiseObjectId: '7.2.1' }],
    ['DOM.resolveNode', { backendNodeId: 1, executionContextId: 2 }],
    ['DOM.describeNode', { objectId: '7.2.1' }],
    ['Runtime.addBinding', { name: 'b', executionContextId: 2 }],
    ['Runtime.addBinding', { name: 'b', executionContextName: 'ab-test-ext' }],
    ['Runtime.evaluate', { expression: '1', contextId: 99 }], // 모르는 문맥
    ['Runtime.getProperties', { objectId: 'not-an-object-id' }], // 형식이 다른 객체 id
  ])('%s %j 는 거부한다', (method, params) => {
    expect(checkContextUse(method, params, r)).toBeDefined();
  });

  it.each([
    ['Runtime.evaluate', { expression: '1' }],
    ['Runtime.evaluate', { expression: '1', contextId: 1 }],
    ['Runtime.evaluate', { expression: '1', uniqueContextId: 'u-page' }],
    ['Runtime.callFunctionOn', { functionDeclaration: 'f', objectId: '7.1.1', arguments: [{ value: 1 }, { objectId: '7.1.2' }] }],
    ['DOM.resolveNode', { backendNodeId: 1 }],
    ['Runtime.addBinding', { name: 'b' }],
    ['Runtime.addBinding', { name: 'b', executionContextName: 'agent-world' }],
  ])('%s %j 는 넘긴다', (method, params) => {
    expect(checkContextUse(method, params, r)).toBeUndefined();
  });

  it('에이전트가 만든 격리 세계(allowAgentWorld)는 쓸 수 있고, 숨긴 문맥은 allowAgentWorld로도 열리지 않는다', () => {
    const reg = registry();
    reg.allowAgentWorld(5);
    reg.allowAgentWorld(2);
    expect(checkContextUse('Runtime.evaluate', { expression: '1', contextId: 5 }, reg)).toBeUndefined();
    expect(checkContextUse('Runtime.evaluate', { expression: '1', contextId: 2 }, reg)).toEqual({ kind: 'extension' });
  });

  it('거부 문구를 나눈다: 아는 확장 문맥은 확장 문구, 모르는·사라진 문맥은 Chromium 문구, 형식이 틀린 객체 id는 Chromium의 그 문구(spec H2a·H2b)', () => {
    const reg = registry();
    expect(checkContextUse('Runtime.evaluate', { expression: '1', contextId: 99 }, reg)).toEqual({ kind: 'unknown', message: NO_CONTEXT_MESSAGE });
    expect(checkContextUse('Runtime.evaluate', { expression: '1', uniqueContextId: 'u-none' }, reg)).toEqual({ kind: 'unknown', message: NO_CONTEXT_MESSAGE });
    expect(checkContextUse('Runtime.getProperties', { objectId: '7.99.1' }, reg)).toEqual({ kind: 'unknown', message: NO_CONTEXT_MESSAGE });
    expect(checkContextUse('Runtime.getProperties', { objectId: 'not-an-object-id' }, reg)).toEqual({ kind: 'unknown', message: INVALID_OBJECT_MESSAGE });
    // 하나라도 확장 문맥이면 확장 문구가 먼저
    expect(checkContextUse('Runtime.callFunctionOn', { functionDeclaration: 'f', executionContextId: 99, arguments: [{ objectId: '7.2.1' }] }, reg)).toEqual({ kind: 'extension' });
    // Chromium이 V8 문구와 다르게 답하는 명령은 그 문구(원본 Chromium 대조는 E2E H2b)
    expect(checkContextUse('DOM.resolveNode', { backendNodeId: 1, executionContextId: 99 }, reg)).toEqual({ kind: 'unknown', message: 'Node with given id does not belong to the document' });
    expect(checkContextUse('Runtime.addBinding', { name: 'b', executionContextId: 99 }, reg)).toEqual({ kind: 'unknown', message: 'Cannot find execution context with given executionContextId' });
    // 놓기는 지금 보이지 않는 문맥이면 Chromium에게 넘기고, 확장 문맥이면 거부한다(compatExtended: Playwright가 이동 뒤 지난 객체를 놓는다)
    expect(checkContextUse('Runtime.releaseObject', { objectId: '7.99.1' }, reg)).toBeUndefined();
    expect(checkContextUse('Runtime.releaseObject', { objectId: '7.2.1' }, reg)).toEqual({ kind: 'extension' });
    reg.observe({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: 1 } });
    expect(checkContextUse('Runtime.evaluate', { expression: '1', contextId: 1 }, reg)).toEqual({ kind: 'unknown', message: NO_CONTEXT_MESSAGE }); // 사라진 문맥
  });
});

describe('확장 숨김: 문맥 id 재사용(다른 사이트로 옮겨 프로세스가 바뀜, 검증 1회차 Major-2)', () => {
  const ev = (method: string, params: Record<string, unknown>) => ({ method, params });
  it('Cleared 뒤 같은 숫자 id가 페이지 문맥이 되면 쓸 수 있고, 페이지 문맥이던 id가 확장 문맥이 되면 숨는다', () => {
    const r = new ContextRegistry();
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 1, origin: 'http://a.test' } }));
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'chrome-extension://abc', name: 'ext' } }));
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 4, origin: 'http://a.test', name: 'w' } }));
    expect(r.contextVerdict(3)).toBe('extension');
    r.observe(ev('Runtime.executionContextsCleared', {}));
    expect(r.contextVerdict(4)).toBe('unknown'); // 지난 프로세스의 id는 모르는 id
    expect(filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'http://b.test', name: 'utility' } }), r)).toBeDefined();
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'http://b.test', uniqueId: 'u3' } }));
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 4, origin: 'chrome-extension://abc' } }));
    expect(r.contextVerdict(3)).toBe('visible');
    expect(r.contextVerdict(4)).toBe('extension');
  });

  it('Destroyed는 감시 세션 기록에서 지운다. 에이전트 세션의 이벤트는 기록하지 않는다(끊긴 연결의 기록이 남지 않음, 검증 2회차 C)', () => {
    const r = new ContextRegistry();
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 5, origin: 'http://a.test' } }));
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 6, origin: 'http://a.test' } }), r); // 에이전트 세션에만 온 문맥
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 7, origin: 'chrome-extension://abc' } }), r);
    r.observe(ev('Runtime.executionContextDestroyed', { executionContextId: 5 }));
    expect(r.contextVerdict(5)).toBe('unknown');
    expect(r.contextVerdict(6)).toBe('unknown');
    expect(r.contextVerdict(7)).toBe('unknown'); // 감시가 본 적 없는 id는 확장 문맥이어도 "모름"(넘기지 않는 것은 같다)
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 7, origin: 'http://a.test' } }));
    expect(r.contextVerdict(7)).toBe('visible');
  });

  it('사라진 확장 문맥의 늦은 Destroyed도 거른다: 숫자 id(같은 문서) 또는 uniqueId(언제나)', () => {
    const r = registry();
    r.observe(ev('Runtime.executionContextDestroyed', { executionContextId: 2 }));
    expect(filterContextEvent(ev('Runtime.executionContextDestroyed', { executionContextId: 2 }), r)).toBeUndefined();
    r.observe(ev('Runtime.executionContextsCleared', {}));
    expect(filterContextEvent(ev('Runtime.executionContextDestroyed', { executionContextId: 2, executionContextUniqueId: 'u-ext' }), r)).toBeUndefined();
    expect(filterContextEvent(ev('Runtime.executionContextDestroyed', { executionContextId: 2, executionContextUniqueId: 'u-other' }), r)).toBeDefined();
  });

  it('감시 세션이 본 uniqueId가 있으면 evaluate·callFunctionOn의 숫자 id를 uniqueContextId로 바꾼다', () => {
    const r = new ContextRegistry();
    r.observe(ev('Runtime.executionContextCreated', { context: { id: 1, origin: 'http://a.test', uniqueId: 'u1' } }));
    expect(pinContext('Runtime.evaluate', { expression: '1', contextId: 1 }, r)).toEqual({ expression: '1', uniqueContextId: 'u1' });
    expect(pinContext('Runtime.callFunctionOn', { functionDeclaration: 'f', executionContextId: 1 }, r)).toEqual({ functionDeclaration: 'f', uniqueContextId: 'u1' });
    expect(pinContext('Runtime.evaluate', { expression: '1' }, r)).toEqual({ expression: '1' });
    expect(pinContext('DOM.resolveNode', { backendNodeId: 1, executionContextId: 1 }, r)).toEqual({ backendNodeId: 1, executionContextId: 1 });
  });
});

describe('검증 4회차 정상 경로(CR-7·CR-8)', () => {
  const ev = (method: string, params: Record<string, unknown>) => ({ method, params });
  it('CR-7: 숨긴 스크립트 id는 Cleared(새 문서·새 프로세스)에서 비운다: 같은 번호의 웹 스크립트 멈춤·콘솔은 그대로 온다', () => {
    const r = registry();
    filterContextEvent(ev('Debugger.scriptParsed', { scriptId: '12', url: 'chrome-extension://abc/cs.js', executionContextId: 2 }), r);
    expect(r.scriptHidden('12')).toBe(true);
    r.observe(ev('Runtime.executionContextsCleared', {}));
    expect(r.scriptHidden('12')).toBe(false);
    const paused = ev('Debugger.paused', { callFrames: [{ location: { scriptId: '12' }, url: 'https://ex.com/a.js' }], reason: 'other' });
    expect(filterContextEvent(paused, r)).toEqual(paused);
  });

  it('CR-8: 웹 요청은 initiator 스택에 확장 프레임이 있어도 버리지 않고 그 프레임만 뺀다(가로채기 짝이 맞게)', () => {
    const r = registry();
    const out = filterContextEvent(ev('Network.requestWillBeSent', {
      requestId: 'r1', documentURL: 'https://ex.com/', request: { url: 'https://img.ex.com/a.png' },
      initiator: { type: 'script', url: 'chrome-extension://abc/cs.js', stack: { callFrames: [{ url: 'chrome-extension://abc/cs.js', scriptId: 's1' }, { url: 'https://ex.com/app.js', scriptId: 's2' }] } },
    }), r);
    expect(out).toBeDefined();
    expect(JSON.stringify(out)).not.toContain('chrome-extension');
    expect((out!.params as { initiator: { stack: { callFrames: unknown[] } } }).initiator.stack.callFrames).toEqual([{ url: 'https://ex.com/app.js', scriptId: 's2' }]);
    // 확장 주소 요청 자체는 여전히 주지 않는다
    expect(filterContextEvent(ev('Network.requestWillBeSent', { requestId: 'r2', request: { url: 'chrome-extension://abc/x.png' } }), r)).toBeUndefined();
  });

  it('CR-8: 페이지 문맥의 콘솔·예외는 스택에 확장 프레임이 섞여도 버리지 않고 그 프레임만 뺀다', () => {
    const r = registry();
    const stack = { callFrames: [{ url: 'chrome-extension://abc/cs.js', scriptId: 's1' }, { url: 'https://ex.com/app.js', scriptId: 's2' }] };
    const c = filterContextEvent(ev('Runtime.consoleAPICalled', { type: 'error', executionContextId: 1, args: [{ type: 'string', value: 'x' }], stackTrace: stack }), r);
    expect(c).toBeDefined();
    expect(JSON.stringify(c)).not.toContain('chrome-extension');
    const e = filterContextEvent(ev('Runtime.exceptionThrown', { exceptionDetails: { executionContextId: 1, text: 'Uncaught', stackTrace: stack } }), r);
    expect(e).toBeDefined();
    expect(JSON.stringify(e)).not.toContain('chrome-extension');
    // 확장 문맥 자기의 콘솔은 여전히 주지 않는다
    expect(filterContextEvent(ev('Runtime.consoleAPICalled', { type: 'log', executionContextId: 2, args: [], stackTrace: stack }), r)).toBeUndefined();
  });
});
