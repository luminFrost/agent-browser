import { describe, expect, it } from 'vitest';
import { ContextRegistry, filterContextEvent, pinContext, refersToHiddenContext, WATCH_SOURCE } from './contexts';

const page = { id: 1, origin: 'http://127.0.0.1:5000', name: '', uniqueId: 'u-page' };
const ext = { id: 2, origin: 'chrome-extension://abc', name: 'ab-test-ext', uniqueId: 'u-ext' };
const registry = () => {
  const r = new ContextRegistry();
  r.record('A', page);
  r.record('A', ext);
  return r;
};
const created = (context: object) => ({ method: 'Runtime.executionContextCreated', params: { context } });

describe('확장 숨김: 문맥 기록과 이벤트 거르기', () => {
  it('확장 출처 문맥의 생성·소멸·콘솔·예외·바인딩 이벤트는 주지 않고, 페이지 문맥 것은 준다', () => {
    const r = new ContextRegistry();
    expect(filterContextEvent(created(page), r, 'A')).toBeDefined();
    expect(filterContextEvent(created(ext), r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: 2 } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 2, args: [] } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 1, args: [{ objectId: '7.2.3' }] } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.consoleAPICalled', params: { executionContextId: 1, args: [{ objectId: '7.1.3' }] } }, r, 'A')).toBeDefined();
    expect(filterContextEvent({ method: 'Runtime.exceptionThrown', params: { exceptionDetails: { executionContextId: 2 } } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.bindingCalled', params: { executionContextId: 2 } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Runtime.inspectRequested', params: { object: { objectId: '7.2.1' } } }, r, 'A')).toBeUndefined();
  });

  it('확장 스크립트는 scriptParsed를 주지 않고, 그 스크립트의 멈춤 프레임은 지운다', () => {
    const r = registry();
    expect(filterContextEvent({ method: 'Debugger.scriptParsed', params: { scriptId: 's-ext', url: 'chrome-extension://abc/cs.js', executionContextId: 2 } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Debugger.scriptParsed', params: { scriptId: 's-page', url: 'http://127.0.0.1:5000/a.js', executionContextId: 1 } }, r, 'A')).toBeDefined();
    const onlyExt = { method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's-ext' } }], reason: 'other' } };
    expect(filterContextEvent(onlyExt, r, 'A')).toBeUndefined();
    const mixed = filterContextEvent({ method: 'Debugger.paused', params: { callFrames: [{ location: { scriptId: 's-ext' } }, { location: { scriptId: 's-page' } }], data: { objectId: '7.2.9' }, reason: 'exception' } }, r, 'A');
    expect(mixed?.params).toEqual({ callFrames: [{ location: { scriptId: 's-page' } }], reason: 'exception' });
  });

  it('확장 주소나 확장 문맥 객체를 담은 Log.entryAdded는 주지 않는다', () => {
    const r = registry();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { url: 'chrome-extension://abc/bg.js', text: 'x' } } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { args: [{ objectId: '7.2.1' }], text: 'x' } } }, r, 'A')).toBeUndefined();
    expect(filterContextEvent({ method: 'Log.entryAdded', params: { entry: { url: 'http://127.0.0.1:5000/', text: 'x' } } }, r, 'A')).toBeDefined();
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
    expect(refersToHiddenContext(method, params, r)).toBe(true);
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
    expect(refersToHiddenContext(method, params, r)).toBe(false);
  });

  it('에이전트가 만든 격리 세계(allow)는 쓸 수 있고, 숨긴 문맥은 allow로도 열리지 않는다', () => {
    const reg = registry();
    reg.allow('A', 5);
    reg.allow('A', 2);
    expect(refersToHiddenContext('Runtime.evaluate', { expression: '1', contextId: 5 }, reg)).toBe(false);
    expect(refersToHiddenContext('Runtime.evaluate', { expression: '1', contextId: 2 }, reg)).toBe(true);
  });
});

describe('확장 숨김: 문맥 id 재사용(다른 사이트로 옮겨 프로세스가 바뀜, 검증 1회차 Major-2)', () => {
  const ev = (method: string, params: Record<string, unknown>) => ({ method, params });
  it('Cleared 뒤 같은 숫자 id가 페이지 문맥이 되면 쓸 수 있고, 페이지 문맥이던 id가 확장 문맥이 되면 숨는다', () => {
    const r = new ContextRegistry();
    for (const key of [WATCH_SOURCE, 'A']) {
      filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 1, origin: 'http://a.test' } }), r, key);
      filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'chrome-extension://abc', name: 'ext' } }), r, key);
      filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 4, origin: 'http://a.test', name: 'w' } }), r, key);
    }
    expect(r.contextAllowed(3)).toBe(false);
    for (const key of [WATCH_SOURCE, 'A']) filterContextEvent(ev('Runtime.executionContextsCleared', {}), r, key);
    expect(r.contextAllowed(4)).toBe(false); // 지난 프로세스의 id는 모르는 id
    expect(filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'http://b.test', name: 'utility' } }), r, 'A')).toBeDefined();
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 3, origin: 'http://b.test', uniqueId: 'u3' } }), r, WATCH_SOURCE);
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 4, origin: 'chrome-extension://abc' } }), r, WATCH_SOURCE);
    expect(r.contextAllowed(3)).toBe(true);
    expect(r.contextAllowed(4)).toBe(false);
  });

  it('Destroyed는 그 출처에서 지운다. 감시 세션이 있으면 감시 세션이 지금 보는 문맥만 허용한다', () => {
    const r = new ContextRegistry();
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 5, origin: 'http://a.test' } }), r, WATCH_SOURCE);
    filterContextEvent(ev('Runtime.executionContextCreated', { context: { id: 5, origin: 'http://a.test' } }), r, 'A');
    filterContextEvent(ev('Runtime.executionContextDestroyed', { executionContextId: 5 }), r, WATCH_SOURCE);
    expect(r.contextAllowed(5)).toBe(false); // 에이전트 쪽 기록이 남아 있어도 감시 세션 기준
  });

  it('감시 세션이 본 uniqueId가 있으면 evaluate·callFunctionOn의 숫자 id를 uniqueContextId로 바꾼다', () => {
    const r = new ContextRegistry();
    r.record(WATCH_SOURCE, { id: 1, origin: 'http://a.test', uniqueId: 'u1' });
    expect(pinContext('Runtime.evaluate', { expression: '1', contextId: 1 }, r)).toEqual({ expression: '1', uniqueContextId: 'u1' });
    expect(pinContext('Runtime.callFunctionOn', { functionDeclaration: 'f', executionContextId: 1 }, r)).toEqual({ functionDeclaration: 'f', uniqueContextId: 'u1' });
    expect(pinContext('Runtime.evaluate', { expression: '1' }, r)).toEqual({ expression: '1' });
    expect(pinContext('DOM.resolveNode', { backendNodeId: 1, executionContextId: 1 }, r)).toEqual({ backendNodeId: 1, executionContextId: 1 });
  });
});
