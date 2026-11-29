// 카드 20261128-ext-hiding H1~H3: 확장 숨김(F-CP-10, DOC-02-FS 16장 4절, DOC-04-API 5장 "확장 숨김").
// 확장은 같은 세션의 모든 탭에서 돈다(RK-15). 에이전트가 확장 실행 문맥으로 확장 권한을 쓰지 못해야 한다(RK-19).
// 실험 1(문맥 id로 evaluate → chrome.runtime.sendMessage → 사람 탭 주소)과 실험 2(콘솔 이벤트의 확장 세계 객체 id)를 시험으로 옮겼다
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { CdpClient, createSession, evaluate, humanUi, launch, targets, tempDir, waitFor, type SessionInfo } from './helpers';
import { McpClient } from './mcpClient';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';
import type { CdpMessage } from '../../src/launcher/cdpPipe';

const EXT = resolve(__dirname, '..', 'fixtures', 'extension');
const HIDDEN = 'agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다';
/** Chromium이 없는 문맥에 답하는 문구(puppeteer가 이 문구로 이동 중 재시도를 판단한다) */
const NO_CONTEXT = 'Cannot find context with specified id';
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
  const { c, sid, targetId } = await attachAgent(s);
  await goTo(c, sid, `${server.base}/b`);
  await new Promise((r) => setTimeout(r, 1500)); // 콘텐츠 스크립트의 console.log(300ms 뒤)까지
  return { c, sid, targetId, s };
}

/** 세션의 브라우저 수준 연결을 새로 열고 그 세션의 page에 붙어 Page·Runtime·Debugger·Log를 켠다 */
async function attachAgent(s: SessionInfo) {
  const version = await (await fetch(`${s.browserUrl}json/version`)).json() as { webSocketDebuggerUrl: string };
  const c = await CdpClient.connect(version.webSocketDebuggerUrl);
  const page = ((await c.send('Target.getTargets')).targetInfos as { type: string; targetId: string }[]).find((t) => t.type === 'page')!;
  const sid = (await c.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId as string;
  for (const m of ['Page.enable', 'Runtime.enable', 'Debugger.enable', 'Log.enable']) await c.send(m, {}, sid);
  return { c, sid, targetId: page.targetId, browserWs: version.webSocketDebuggerUrl, wsBase: version.webSocketDebuggerUrl.replace(/\/browser\/[^/]+$/, '') };
}

/** contextId 없이(기본 문맥) 식을 평가한 값. 오류면 undefined */
async function valueIn(c: CdpClient, sid: string, expression: string): Promise<unknown> {
  return ((await c.call('Runtime.evaluate', { expression, returnByValue: true }, sid)).result?.result as { value?: unknown } | undefined)?.value;
}

async function goTo(c: CdpClient, sid: string, url: string): Promise<void> {
  await c.send('Page.navigate', { url }, sid);
  await waitFor(async () => (await valueIn(c, sid, 'location.href + " " + document.readyState')) === `${url} complete`, `${url} 읽음`);
}

/** 원본 Chromium이 같은 대상에 같은 명령을 받으면 내는 오류(시험의 독립 기준) */
async function chromiumError(targetId: string, method: string, params: Record<string, unknown>): Promise<string | undefined> {
  const { sessionId } = await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await app.rawCdp.send('DOM.getDocument', {}, sessionId as string); // 에이전트처럼 문서를 읽은 뒤(DOM 명령이 노드를 알게)
    await app.rawCdp.send(method, params, sessionId as string);
    return undefined;
  } catch (e) {
    return (e as Error).message.replace(/ \(-?\d+\)$/, '');
  } finally {
    await app.rawCdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
  }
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
  ];
  for (const [method, params] of attempts) {
    const r = await c.call(method, params, sid);
    expect(r.error?.message, `${method} ${JSON.stringify(Object.keys(params))}`).toBe(HIDDEN);
    expect(JSON.stringify(r)).not.toContain('human-secret');
  }
  expect(blocked.filter((b) => b.reason === HIDDEN.replace('agent-browser: ', '')).length).toBeGreaterThanOrEqual(attempts.length);
  // 바뀜(2026-11-29 사람 결정, spec-ext-hiding H2b): 런처가 모르는 문맥 id는 확장 문구가 아니라 Chromium과 같은 문구
  expect((await c.call('Runtime.evaluate', { expression: '1', contextId: 987654 }, sid)).error?.message).toBe(NO_CONTEXT);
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
  const { c, sid, targetId } = await agentOnPage();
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
  // 시험이 헛돌지 않게(검증 3회차): 에이전트 탭에는 확장 iframe이 아예 생기지 않는다(탭의 프레임 이동 막기, ADR-0006).
  // 에이전트의 iframe도, 런처(시험)가 원본 CDP로 그 프레임을 옮겨도 생기지 않는 것을 직접 본다(11-29 이 Mac).
  // 그래서 라우터의 확장 iframe 숨기기는 두 겹째 장치이고, router.test.ts가 본다
  const raw = (await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId as string;
  const tree = async () => JSON.stringify((await app.rawCdp.send('Page.getFrameTree', {}, raw)).frameTree);
  const child = /"id":"([^"]+)","parentId"/.exec(await tree())?.[1];
  if (child) await app.rawCdp.send('Page.navigate', { frameId: child, url: `chrome-extension://${id}/frame.html` }, raw).catch(() => undefined);
  await sleep(1000);
  const frames = await tree();
  await app.rawCdp.send('Target.detachFromTarget', { sessionId: raw });
  test.info().annotations.push({ type: 'frames', description: frames });
  expect(frames, '에이전트 탭에 확장 iframe이 생기지 않는다').not.toContain(`chrome-extension://${id}`);
  const after = c.events.filter((e) => e.sessionId === sid && e.method === 'Target.attachedToTarget').map((e) => (e.params.targetInfo as { url: string }).url);
  expect(after.filter((u) => u.startsWith('chrome-extension://'))).toEqual([]);
  expect(JSON.stringify(c.events)).not.toContain(`chrome-extension://${id}`);
  expect(await valueIn(c, sid, '3 + 4')).toBe(7);
  c.close();
});

const leak = 'chrome.runtime.sendMessage({}).then((r) => JSON.stringify(r))';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const port = () => new URL(server.base).port;

test('H2b: 모르는 문맥·사라진 문맥 id는 Chromium과 같은 문구로 답하고 --log-blocked에 남는다(검증 2회차 D)', async () => {
  const { c, sid, targetId } = await agentOnPage();
  const frame = ((await c.send('Page.getFrameTree', {}, sid)).frameTree as { frame: { id: string } }).frame.id;
  const gone = (await c.send('Page.createIsolatedWorld', { frameId: frame, worldName: 'gone' }, sid)).executionContextId as number;
  await goTo(c, sid, `${server.base}/a`); // 같은 사이트 다시 읽기: 지난 문서의 문맥은 모두 사라진다
  const now = await rawContexts(targetId);
  expect(now.some((x) => x.id === gone), '같은 프로세스는 사라진 id를 다시 쓰지 않는다').toBe(false);
  const iso = ((await c.send('Runtime.evaluate', { expression: '({})' }, sid)).result as { objectId: string }).objectId.split('.')[0];
  const node = ((await c.send('DOM.getDocument', {}, sid)).root as { backendNodeId: number }).backendNodeId;
  const cases: [string, Record<string, unknown>][] = [
    ['Runtime.evaluate', { expression: '1', contextId: gone }],
    ['Runtime.evaluate', { expression: '1', contextId: 987654 }],
    ['Runtime.callFunctionOn', { functionDeclaration: 'function () { return 1; }', executionContextId: 987654 }],
    ['Runtime.getProperties', { objectId: `${iso}.987654.1` }],
    ['Runtime.getProperties', { objectId: 'not-an-object-id' }],
    ['DOM.resolveNode', { backendNodeId: node, executionContextId: 987654 }],
    ['Runtime.addBinding', { name: 'abNone', executionContextId: 987654 }],
  ];
  const before = blocked.length;
  for (const [method, params] of cases) {
    const expected = await chromiumError(targetId, method, params);
    expect(expected, `원본 Chromium도 ${method}를 거부한다`).toBeDefined();
    expect((await c.call(method, params, sid)).error?.message, `${method} ${JSON.stringify(params)}`).toBe(expected);
  }
  expect(cases.map(([m]) => m).every((m) => blocked.slice(before).some((b) => b.method === m && !b.reason.includes('확장'))), '--log-blocked').toBe(true);
  c.close();
});

test('H5: 웹 OOPIF도 런처가 먼저 본다 — Runtime을 끈 채 남은 지난 id로 새 프로세스의 확장 문맥에 닿지 않는다(검증 2회차 B)', async () => {
  const { c, sid } = await agentOnPage();
  const at = (host: string, path: string) => `http://${host}:${port()}${path}`;
  // Playwright처럼 자식을 멈춘 채 붙인다(런처 감시와 함께 붙어도 풀리는지: 확인 필요 1)
  await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid);
  await c.send('Page.navigate', { url: `${server.base}/xframe?src=${encodeURIComponent(at('a.localhost', '/nocs'))}` }, sid);
  // 자식 iframe 대상은 Target.getTargets에 나오지 않는다: 에이전트가 받은 attachedToTarget에서 찾고, 안에서 location.host로 가린다
  const resumed = new Set<string>();
  const childOf = async (host: string) => waitFor(async () => {
    for (const x of c.events.filter((e) => e.sessionId === sid && e.method === 'Target.attachedToTarget').reverse()) {
      const info = x.params.targetInfo as { targetId: string; type: string };
      const csid = x.params.sessionId as string;
      if (info.type !== 'iframe') continue;
      if (x.params.waitingForDebugger === true && !resumed.has(csid)) { resumed.add(csid); await c.call('Runtime.runIfWaitingForDebugger', {}, csid); }
      if (String(await valueIn(c, csid, 'location.host')).startsWith(`${host}:`)) return { targetId: info.targetId, csid };
    }
    return undefined;
  }, `${host} OOPIF`).catch((err) => {
    throw new Error(`${(err as Error).message} — 붙음 ${JSON.stringify(c.events.filter((x) => x.method === 'Target.attachedToTarget').map((x) => [x.params.targetInfo, x.params.waitingForDebugger]))}`);
  });
  const a = await childOf('a.localhost');
  await waitFor(async () => (await valueIn(c, a.csid, 'location.host + document.readyState')) === `a.localhost:${port()}complete`, 'a.localhost 읽음');
  // 지난 프로세스: Runtime을 켜 문맥 id를 받고 격리 세계를 여럿 만든 뒤 끈다
  await c.send('Runtime.enable', {}, a.csid);
  const cframe = ((await c.send('Page.getFrameTree', {}, a.csid)).frameTree as { frame: { id: string } }).frame.id;
  const old = c.events.filter((e) => e.sessionId === a.csid && e.method === 'Runtime.executionContextCreated').map((e) => (e.params.context as Ctx).id);
  for (const n of [1, 2, 3, 4]) old.push((await c.send('Page.createIsolatedWorld', { frameId: cframe, worldName: `old-${n}` }, a.csid)).executionContextId as number);
  await c.send('Runtime.disable', {}, a.csid);
  // 다른 사이트로 옮긴다: 새 렌더러 프로세스, 콘텐츠 스크립트가 돈다(all_frames)
  await c.send('Runtime.evaluate', { expression: `document.getElementById('f').src = ${JSON.stringify(at('b.localhost', '/b'))}` }, sid);
  const b = await childOf('b.localhost');
  await waitFor(async () => (await valueIn(c, b.csid, 'location.host + document.documentElement.dataset.ext')) === `b.localhost:${port()}cs`, 'b.localhost + 콘텐츠 스크립트');
  const ext = (await rawContexts(b.targetId)).find((x) => x.origin.startsWith('chrome-extension://'));
  test.info().annotations.push({ type: 'ids', description: JSON.stringify({ old, ext: ext?.id, sameSession: a.csid === b.csid }) });
  expect(ext, 'OOPIF 안에도 확장 문맥').toBeDefined();
  for (const id of new Set([...old, ext!.id])) {
    const r = await c.call('Runtime.evaluate', { expression: leak, contextId: id, awaitPromise: true, returnByValue: true }, b.csid);
    expect(JSON.stringify(r), `문맥 ${id}`).not.toContain('human-secret');
  }
  expect((await c.call('Runtime.evaluate', { expression: '1', contextId: ext!.id }, b.csid)).error?.message).toBe(HIDDEN);
  // 웹 OOPIF의 페이지 문맥은 그대로 쓴다
  expect(await valueIn(c, b.csid, '6 * 7')).toBe(42);
  c.close();
});

test('H6: 끊고 다시 붙은 도구가 다른 사이트로 옮겨도 페이지 문맥이 숨겨지지 않는다(검증 2회차 C)', async () => {
  const first = await agentOnPage();
  const ext = (await rawContexts(first.targetId)).find((x) => x.origin.startsWith('chrome-extension://'))!;
  expect(ext).toBeDefined();
  first.c.close();
  await sleep(300);
  const { c, sid, targetId } = await attachAgent(first.s);
  await goTo(c, sid, `http://localhost:${port()}/nocs`); // 새 프로세스, 콘텐츠 스크립트 없음
  const frame = ((await c.send('Page.getFrameTree', {}, sid)).frameTree as { frame: { id: string } }).frame.id;
  // 새 프로세스에서 지난 확장 문맥과 같은 id의 웹 문맥(주 문맥 또는 격리 세계)을 만든다
  let same = (await rawContexts(targetId)).find((x) => x.id === ext.id);
  for (let n = 0; !same && n < ext.id + 3; n++) {
    await c.send('Page.createIsolatedWorld', { frameId: frame, worldName: `w-${n}` }, sid);
    same = (await rawContexts(targetId)).find((x) => x.id === ext.id);
  }
  expect(same, `새 프로세스에 id ${ext.id} 문맥`).toBeDefined();
  expect(same!.origin.startsWith('chrome-extension://')).toBe(false);
  expect(c.events.some((e) => e.sessionId === sid && e.method === 'Runtime.executionContextCreated' && (e.params.context as Ctx).id === ext.id), '문맥 생김이 온다').toBe(true);
  expect((await c.call('Runtime.evaluate', { expression: '5 + 5', contextId: ext.id, returnByValue: true }, sid)).result?.result).toEqual({ type: 'number', value: 10, description: '10' });
  c.close();
});

test('H4: 확장이 에이전트 탭을 chrome-extension://로 옮기면 그 대상은 어느 길로도 에이전트에게 오지 않는다(검증 2회차 A)', async () => {
  const s = await createSession(app);
  const { c, sid, targetId, wsBase, browserWs } = await attachAgent(s);
  await c.send('Target.setDiscoverTargets', { discover: true });
  // 확장 주소로 옮기는 길: Electron 45의 chrome.tabs.update는 {ok}로 답하지만 이 탭을 옮기지 않았고(웹 주소도, 11-29 이 Mac),
  // 에이전트의 이동·팝업은 탭의 이동 막기에 걸린다(ADR-0006). 그래도 어떤 길로든 옮겨졌을 때 막히는지 보려고 런처(시험)가 원본 CDP로 옮긴다
  await c.send('Page.navigate', { url: `${server.base}/a` }, sid);
  const extId = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  const raw = (await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId as string;
  await app.rawCdp.send('Page.navigate', { url: `chrome-extension://${extId}/frame.html` }, raw);
  await app.rawCdp.send('Target.detachFromTarget', { sessionId: raw });
  await waitFor(async () => (await targets(app)).find((t) => t.targetId === targetId)?.url.startsWith('chrome-extension://'), '탭이 확장 주소가 됨');
  await sleep(500);
  const isExt = (u: unknown) => String(u).startsWith('chrome-extension://');
  // 목록에 없다
  const list = await (await fetch(`${s.browserUrl}json/list`)).json() as { url: string; id: string }[];
  expect(list.filter((t) => t.id === targetId || isExt(t.url))).toEqual([]);
  expect(((await c.send('Target.getTargets', { filter: [{}] })).targetInfos as { url: string; targetId: string }[]).filter((t) => t.targetId === targetId || isExt(t.url))).toEqual([]);
  expect((await c.call('Target.getTargetInfo', { targetId })).error).toBeDefined();
  // 다시 붙을 수 없다: attach, autoAttach 흉내, 페이지 WebSocket
  expect((await c.call('Target.attachToTarget', { targetId, flatten: true })).error).toBeDefined();
  const c2 = await CdpClient.connect(browserWs);
  await c2.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await sleep(500);
  expect(c2.events.filter((e) => e.method === 'Target.attachedToTarget')).toEqual([]);
  const page = await CdpClient.connect(`${wsBase}/page/${targetId}`).catch(() => undefined);
  if (page) {
    const r = await page.call('Runtime.evaluate', { expression: 'typeof chrome !== "undefined" && typeof chrome.tabs', returnByValue: true }).catch(() => ({ error: { message: 'closed' } }));
    expect((r as { result?: { result?: { value?: unknown } } }).result?.result?.value).not.toBe('object');
    page.close();
  }
  // 예전 세션도 쓸 수 없고, 어떤 이벤트에도 확장 주소가 실리지 않는다
  expect(((await c.call('Runtime.evaluate', { expression: 'typeof chrome.tabs', returnByValue: true }, sid).catch(() => ({}))) as { result?: { result?: { value?: unknown } } }).result?.result?.value).not.toBe('object');
  expect(JSON.stringify(c.events)).not.toContain('chrome-extension://');
  expect(JSON.stringify(c2.events)).not.toContain('chrome-extension://');
  c.close();
  c2.close();
});

test('F3: 확장 주소를 가져오는 페이지에서 Network·Page 이벤트에 확장 주소·id가 실리지 않는다(검증 1회차 F3)', async () => {
  const { c, sid } = await agentOnPage();
  await c.send('Network.enable', {}, sid);
  const id = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  await c.send('Runtime.evaluate', { expression: `fetch('chrome-extension://${id}/frame.html').then((r) => r.status, (e) => String(e))`, awaitPromise: true }, sid);
  await c.send('Runtime.evaluate', { expression: `(() => { const f = document.createElement('iframe'); f.src = 'chrome-extension://${id}/frame.html'; document.body.append(f); })()` }, sid);
  await sleep(1500);
  const mine = c.events.filter((e) => e.sessionId === sid);
  expect(mine.some((e) => e.method.startsWith('Network.')), 'Network 이벤트는 온다(시험이 헛돌지 않게)').toBe(true);
  expect(JSON.stringify(c.events)).not.toContain(id);
  expect(await valueIn(c, sid, '1 + 1')).toBe(2);
  c.close();
});

test('F6: 확장 스크립트에서만 멈추면(예외 멈춤) 에이전트 탭이 멈춘 채 남지 않는다(검증 1회차 F6)', async () => {
  const s = await createSession(app);
  const { c, sid } = await attachAgent(s);
  await c.send('Debugger.setPauseOnExceptions', { state: 'all' }, sid);
  await goTo(c, sid, `${server.base}/b`);
  await c.send('Runtime.evaluate', { expression: 'window.__ticks = 0; setInterval(() => window.__ticks++, 50)' }, sid);
  await sleep(1500); // 콘텐츠 스크립트의 잡히는 예외(800ms 뒤)까지
  expect(c.events.filter((e) => e.sessionId === sid && e.method === 'Debugger.paused')).toEqual([]);
  // 멈춰 있어도 evaluate는 답한다: 페이지 타이머가 도는지로 본다
  const ticks = async () => Number(await valueIn(c, sid, 'window.__ticks'));
  const first = await ticks();
  await sleep(500);
  expect(await ticks(), '페이지가 멈추지 않았다(타이머가 돈다)').toBeGreaterThan(first);
  c.close();
});

test('H7: 확장이 켜진 채 chrome-devtools-mcp로 이동 중 wait_for·take_snapshot이 재시도 끝에 성공한다(검증 2회차 D의 결과)', async () => {
  const s = await createSession(app);
  const mcp = await McpClient.start(s.browserUrl);
  try {
    const pageId = Number(/(\d+):/.exec(await mcp.tool('list_pages'))?.[1]);
    await mcp.tool('navigate_page', { pageId, type: 'url', url: `${server.base}/a` });
    const before = blocked.length;
    // 도구가 기다리는 사이에 페이지가 다른 문서로 간다(문맥이 사라지고 새로 생긴다)
    await mcp.tool('evaluate_script', { pageId, function: '() => { setTimeout(() => { location.href = "/slow?ms=800"; }, 100); return 1; }' });
    await mcp.tool('wait_for', { pageId, text: ['done'] });
    expect(await mcp.tool('take_snapshot', { pageId })).toContain('done');
    test.info().annotations.push({ type: 'blocked', description: JSON.stringify(blocked.slice(before)) });
    expect(blocked.slice(before).filter((b) => b.reason.includes('확장')), '확장 문구로 막힌 명령이 없다').toEqual([]);
  } finally { mcp.stop(); }
});

test('H4-막힌 이동: 페이지가 chrome-extension://로 가려다 막혀도 에이전트 세션은 그대로 쓴다(검증 3회차 Major-2)', async () => {
  const { c, sid } = await agentOnPage();
  const id = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  await c.send('Runtime.evaluate', { expression: `location.href = 'chrome-extension://${id}/frame.html'` }, sid);
  await sleep(1000);
  expect(await valueIn(c, sid, 'location.pathname')).toBe('/b'); // 이동은 막혔다
  expect(c.events.filter((e) => e.method === 'Target.detachedFromTarget')).toEqual([]);
  expect(await valueIn(c, sid, '8 * 8')).toBe(64);
  c.close();
});

test('H5-worker: 페이지의 worker 대상도 런처가 보고, 에이전트는 그 문맥을 contextId로도 쓴다', async () => {
  const s = await createSession(app);
  const { c, sid } = await attachAgent(s);
  await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid);
  await goTo(c, sid, `${server.base}/withworker`);
  const w = await waitFor(async () => c.events.find((e) => e.sessionId === sid && e.method === 'Target.attachedToTarget' && (e.params.targetInfo as { type: string }).type === 'worker')?.params, 'worker 붙음');
  const wsid = w.sessionId as string;
  await c.send('Runtime.enable', {}, wsid);
  const ctx = await waitFor(async () => c.events.find((e) => e.sessionId === wsid && e.method === 'Runtime.executionContextCreated')?.params.context as Ctx | undefined, 'worker 문맥');
  expect(await valueIn(c, wsid, 'typeof WorkerGlobalScope')).toBe('function');
  await waitFor(async () => ((await c.call('Runtime.evaluate', { expression: '20 + 1', contextId: ctx.id, returnByValue: true }, wsid)).result?.result as { value?: unknown } | undefined)?.value === 21, 'worker 문맥을 id로 씀');
  c.close();
});
