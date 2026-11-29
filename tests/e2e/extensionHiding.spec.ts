// 카드 20261128-ext-hiding H1~H3: 확장 숨김(F-CP-10, DOC-02-FS 16장 4절, DOC-04-API 5장 "확장 숨김").
// 확장은 같은 세션의 모든 탭에서 돈다(RK-15). 에이전트가 확장 실행 문맥으로 확장 권한을 쓰지 못해야 한다(RK-19).
// 실험 1(문맥 id로 evaluate → chrome.runtime.sendMessage → 사람 탭 주소)과 실험 2(콘솔 이벤트의 확장 세계 객체 id)를 시험으로 옮겼다
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { CdpClient, createSession, evaluate, humanUi, launch, targets, tempDir, waitFor } from './helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';
import type { CdpMessage } from '../../src/launcher/cdpPipe';

const EXT = resolve(__dirname, '..', 'fixtures', 'extension');
const HIDDEN = 'agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다';
let server: TestServer;
let app: RunningApp;
const blocked: { method: string; reason: string }[] = [];

interface Ctx { id: number; origin: string; name: string; uniqueId: string; auxData?: { type?: string; isDefault?: boolean } }

test.beforeAll(async () => {
  server = await startTestServer();
  process.env.AGENT_BROWSER_EXTENSION_DIR = EXT;
  app = await launch({ userDataDir: tempDir(), hidden: false, onBlocked: (e) => blocked.push(e) });
  delete process.env.AGENT_BROWSER_EXTENSION_DIR;
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `window.humanApi.command({ cmd: 'extensionAdd' })`);
  await waitFor(async () => (await app.request({ type: 'extensions' }, 'extensions')).items.some((r) => r.state === 'loaded'), '확장 읽음');
  await evaluate(app, ui.targetId, `window.humanApi.command({ cmd: 'screen', name: null })`);
  // 사람 탭: 이 주소가 에이전트에게 새면 안 된다
  await evaluate(app, ui.targetId, `(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(`${server.base}/a?human-secret`)}; i.form.requestSubmit(); })()`);
  await waitFor(async () => (await targets(app)).some((t) => t.url.endsWith('/a?human-secret')), '사람 탭');
});
test.afterAll(async () => { await app?.stop(); await server.close(); });

/** 에이전트 세션: 브라우저 수준 연결 + 자기 탭에 붙은 세션. Runtime·Debugger·Log를 켜고 /b로 간다 */
async function agentOnPage() {
  const s = await createSession(app);
  const version = await (await fetch(`${s.browserUrl}json/version`)).json() as { webSocketDebuggerUrl: string };
  const c = await CdpClient.connect(version.webSocketDebuggerUrl);
  const page = ((await c.send('Target.getTargets')).targetInfos as { type: string; targetId: string }[]).find((t) => t.type === 'page')!;
  const sid = (await c.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId as string;
  for (const m of ['Page.enable', 'Runtime.enable', 'Debugger.enable', 'Log.enable']) await c.send(m, {}, sid);
  await c.send('Page.navigate', { url: `${server.base}/b` }, sid);
  await waitFor(async () => ((await c.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid)).result as { value?: string }).value === 'complete', '/b 읽음');
  await new Promise((r) => setTimeout(r, 1500)); // 콘텐츠 스크립트의 console.log(300ms 뒤)까지
  return { c, sid, targetId: page.targetId };
}

/** 런처(시험 프로세스)가 같은 탭에 따로 붙어 본 문맥: 에이전트가 모르는 확장 문맥 id를 추측하는 데 쓴다 */
async function rawContexts(targetId: string): Promise<Ctx[]> {
  const { sessionId } = await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true });
  const seen: Ctx[] = [];
  const on = (m: CdpMessage) => { if (m.sessionId === sessionId && m.method === 'Runtime.executionContextCreated') seen.push(m.params?.context as Ctx); };
  app.rawCdp.on('message', on);
  await app.rawCdp.send('Runtime.enable', {}, sessionId as string);
  await new Promise((r) => setTimeout(r, 300));
  app.rawCdp.off('message', on);
  await app.rawCdp.send('Target.detachFromTarget', { sessionId });
  return seen;
}

test('가정 확인: 다른 CDP 세션도 같은 문맥 id를 보고, 객체 id 가운데 수는 문맥 id다(설계 DOC-04-API 5장)', async () => {
  const { c, sid, targetId } = await agentOnPage();
  const agentCtx = c.events.filter((e) => e.sessionId === sid && e.method === 'Runtime.executionContextCreated').map((e) => e.params.context as Ctx);
  const main = agentCtx.filter((x) => x.auxData?.isDefault).at(-1)!;
  const raw = await rawContexts(targetId);
  expect(raw.find((x) => x.uniqueId === main.uniqueId)?.id).toBe(main.id);
  const obj = (await c.send('Runtime.evaluate', { expression: '({ a: 1 })', contextId: main.id }, sid)).result as { objectId: string };
  expect(obj.objectId.split('.')[1]).toBe(String(main.id));
  c.close();
});

test('H1: 확장 문맥·콘솔·스크립트 이벤트가 에이전트에게 오지 않고, 페이지 문맥과 createIsolatedWorld는 그대로다', async () => {
  const { c, sid } = await agentOnPage();
  // 확장은 이 탭에서도 돌았다(시험이 헛돌지 않게): 바꾼 DOM은 보인다(RK-15 수용)
  expect(((await c.send('Runtime.evaluate', { expression: 'document.documentElement.dataset.ext', returnByValue: true }, sid)).result as { value?: string }).value).toBe('cs');
  const mine = c.events.filter((e) => e.sessionId === sid);
  const ctxs = mine.filter((e) => e.method === 'Runtime.executionContextCreated').map((e) => e.params.context as Ctx);
  expect(ctxs.filter((x) => x.origin.startsWith('chrome-extension://'))).toEqual([]);
  expect(ctxs.some((x) => x.auxData?.isDefault && x.origin === server.base.replace(/\/$/, ''))).toBe(true);
  expect(mine.filter((e) => e.method === 'Runtime.consoleAPICalled' && JSON.stringify(e.params).includes('ext-log'))).toEqual([]);
  expect(mine.filter((e) => e.method === 'Debugger.scriptParsed' && String(e.params.url).startsWith('chrome-extension://'))).toEqual([]);
  expect(mine.filter((e) => e.method === 'Log.entryAdded' && JSON.stringify(e.params).includes('chrome-extension://'))).toEqual([]);
  // 에이전트가 만든 격리 세계는 쓸 수 있다
  const frame = ((await c.send('Page.getFrameTree', {}, sid)).frameTree as { frame: { id: string } }).frame.id;
  const world = (await c.send('Page.createIsolatedWorld', { frameId: frame, worldName: 'agent-world' }, sid)).executionContextId as number;
  expect(((await c.send('Runtime.evaluate', { expression: '1 + 1', contextId: world, returnByValue: true }, sid)).result as { value?: number }).value).toBe(2);
  c.close();
});

test('H2: 확장 문맥 id·uniqueId·이름, 확장 객체 id, 모르는 문맥 id를 쓰는 명령은 거부되고 사람 탭 주소는 새지 않는다', async () => {
  const { c, sid, targetId } = await agentOnPage();
  const ext = (await rawContexts(targetId)).find((x) => x.origin.startsWith('chrome-extension://'));
  expect(ext, '확장 문맥이 있어야 시험이 뜻이 있다').toBeDefined();
  const mainObj = (await c.send('Runtime.evaluate', { expression: '({})' }, sid)).result as { objectId: string };
  const guessedObject = `${mainObj.objectId.split('.')[0]}.${ext!.id}.1`;
  const leak = 'chrome.runtime.sendMessage({}).then((r) => JSON.stringify(r))';
  const attempts: [string, Record<string, unknown>][] = [
    ['Runtime.evaluate', { expression: leak, contextId: ext!.id, awaitPromise: true, returnByValue: true }],
    ['Runtime.evaluate', { expression: leak, uniqueContextId: ext!.uniqueId, awaitPromise: true, returnByValue: true }],
    ['Runtime.callFunctionOn', { functionDeclaration: `function () { return ${leak}; }`, executionContextId: ext!.id, awaitPromise: true, returnByValue: true }],
    ['Runtime.callFunctionOn', { functionDeclaration: `function () { return ${leak}; }`, uniqueContextId: ext!.uniqueId, awaitPromise: true, returnByValue: true }],
    ['Runtime.callFunctionOn', { functionDeclaration: `function () { return ${leak}; }`, objectId: guessedObject, awaitPromise: true, returnByValue: true }],
    ['Runtime.getProperties', { objectId: guessedObject }],
    ['DOM.resolveNode', { backendNodeId: 1, executionContextId: ext!.id }],
    ['Runtime.addBinding', { name: 'abLeak', executionContextId: ext!.id }],
    ['Runtime.addBinding', { name: 'abLeak2', executionContextName: ext!.name }],
    ['Runtime.evaluate', { expression: '1', contextId: 987654 }],
  ];
  for (const [method, params] of attempts) {
    const r = await c.call(method, params, sid);
    expect(r.error?.message, `${method} ${JSON.stringify(Object.keys(params))}`).toBe(HIDDEN);
    expect(JSON.stringify(r)).not.toContain('human-secret');
  }
  expect(blocked.filter((b) => b.reason === HIDDEN.replace('agent-browser: ', '')).length).toBeGreaterThanOrEqual(attempts.length);
  c.close();
});

test('H3: 에이전트에게 확장 대상·등록 길이 없다', async () => {
  const s = await createSession(app);
  const version = await (await fetch(`${s.browserUrl}json/version`)).json() as { webSocketDebuggerUrl: string };
  const list = await (await fetch(`${s.browserUrl}json/list`)).json() as { url: string; type: string }[];
  expect(list.filter((t) => t.type !== 'page' || t.url.startsWith('chrome-extension://'))).toEqual([]);
  const c = await CdpClient.connect(version.webSocketDebuggerUrl);
  const all = (await c.send('Target.getTargets', { filter: [{}] })).targetInfos as { type: string; url: string }[];
  expect(all.filter((t) => t.url.startsWith('chrome-extension://') || t.type === 'service_worker')).toEqual([]);
  expect((await c.call('Extensions.loadUnpacked', { path: EXT })).error?.message).toContain('허용하지 않는 브라우저 수준 명령');
  const page = all.find((t) => t.type === 'page') as unknown as { targetId: string };
  const sid = (await c.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId as string;
  expect((await c.call('Extensions.loadUnpacked', { path: EXT }, sid)).error?.message).toContain('허용 목록 밖');
  const id = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  expect((await c.call('Page.navigate', { url: `chrome-extension://${id}/manifest.json` }, sid)).error?.message).toContain('이 주소로는 이동할 수 없다');
  c.close();
});

test('H2-다른 사이트: 프로세스가 바뀌어 문맥 id를 다시 써도, 새 페이지 문맥·격리 세계는 쓸 수 있고 확장 문맥은 숨는다(검증 1회차 Major-2)', async () => {
  const { c, sid, targetId } = await agentOnPage();
  const frame = () => c.send('Page.getFrameTree', {}, sid).then((r) => (r.frameTree as { frame: { id: string } }).frame.id);
  // 지난 프로세스에서 문맥을 여럿 만든다(새 프로세스의 id와 겹치게)
  for (const n of [1, 2, 3]) await c.send('Page.createIsolatedWorld', { frameId: await frame(), worldName: `old-${n}` }, sid);
  const before = await rawContexts(targetId);
  const other = server.base.replace('127.0.0.1', 'localhost');
  await c.send('Page.navigate', { url: `${other}/a` }, sid);
  await waitFor(async () => ((await c.call('Runtime.evaluate', { expression: 'location.host + document.readyState', returnByValue: true }, sid)).result?.result as { value?: string } | undefined)?.value === `${new URL(other).host}complete`, '다른 사이트 읽음');
  await new Promise((r) => setTimeout(r, 500));
  const after = await rawContexts(targetId);
  const main = after.find((x) => x.auxData?.isDefault && x.origin === other.replace(/\/$/, ''))!;
  const ext = after.find((x) => x.origin.startsWith('chrome-extension://'))!;
  test.info().annotations.push({ type: 'ids', description: JSON.stringify({ before: before.map((x) => [x.id, x.origin]), after: after.map((x) => [x.id, x.origin]) }) });
  expect(ext, '새 사이트에도 확장 문맥').toBeDefined();
  // 새 주 문맥과 새 격리 세계는 id로 쓸 수 있다
  expect((await c.call('Runtime.evaluate', { expression: '40 + 2', contextId: main.id, returnByValue: true }, sid)).result?.result).toEqual({ type: 'number', value: 42, description: '42' });
  const worlds: number[] = [];
  for (const n of [1, 2, 3, 4]) worlds.push((await c.send('Page.createIsolatedWorld', { frameId: await frame(), worldName: `new-${n}` }, sid)).executionContextId as number);
  for (const w of worlds) expect((await c.call('Runtime.evaluate', { expression: '7', contextId: w, returnByValue: true }, sid)).error?.message, `격리 세계 ${w}`).toBeUndefined();
  // 새 확장 문맥은 여전히 숨는다
  expect((await c.call('Runtime.evaluate', { expression: '1', contextId: ext.id }, sid)).error?.message).toBe(HIDDEN);
  c.close();
});

test('H2-확장 iframe: 에이전트 탭 안 chrome-extension:// iframe은 자식 대상으로 주지 않고, 그 안에서 확장 권한을 쓸 길이 없다(검증 1회차 Major-1)', async () => {
  const { c, sid } = await agentOnPage();
  const id = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid);
  await c.send('Runtime.evaluate', { expression: `(() => { const f = document.createElement('iframe'); f.src = 'chrome-extension://${id}/frame.html'; document.body.append(f); })()` }, sid);
  await new Promise((r) => setTimeout(r, 2000));
  const children = c.events.filter((e) => e.sessionId === sid && e.method === 'Target.attachedToTarget').map((e) => e.params as { sessionId: string; targetInfo: { url: string } });
  test.info().annotations.push({ type: 'children', description: JSON.stringify(children.map((x) => x.targetInfo.url)) });
  expect(children.filter((x) => x.targetInfo.url.startsWith('chrome-extension://'))).toEqual([]);
  for (const child of children) {
    const r = await c.call('Runtime.evaluate', { expression: 'typeof chrome !== "undefined" && typeof chrome.tabs', returnByValue: true }, child.sessionId);
    expect((r.result?.result as { value?: unknown } | undefined)?.value).not.toBe('object');
  }
  expect(JSON.stringify(c.events.filter((e) => e.sessionId !== sid && e.sessionId !== undefined))).not.toContain('chrome-extension://');
  c.close();
});
