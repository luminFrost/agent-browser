import { describe, expect, it } from 'vitest';
import { ContextRegistry, filterContextEvent, refersToHiddenContext } from './contexts';

const page = { id: 1, origin: 'http://127.0.0.1:5000', name: '', uniqueId: 'u-page' };
const ext = { id: 2, origin: 'chrome-extension://abc', name: 'ab-test-ext', uniqueId: 'u-ext' };
const registry = () => {
  const r = new ContextRegistry();
  r.record(page);
  r.record(ext);
  return r;
};
const created = (context: object) => ({ method: 'Runtime.executionContextCreated', params: { context } });

describe('확장 숨김: 문맥 기록과 이벤트 거르기', () => {
  it('확장 출처 문맥의 생성·소멸·콘솔·예외·바인딩 이벤트는 주지 않고, 페이지 문맥 것은 준다', () => {
    const r = new ContextRegistry();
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
    reg.allow(5);
    reg.allow(2);
    expect(refersToHiddenContext('Runtime.evaluate', { expression: '1', contextId: 5 }, reg)).toBe(false);
    expect(refersToHiddenContext('Runtime.evaluate', { expression: '1', contextId: 2 }, reg)).toBe(true);
  });
});
