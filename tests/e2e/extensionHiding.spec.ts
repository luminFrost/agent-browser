// 카드 20261128-ext-hiding H3·H4(남은 막기): 확장 주소 대상과 에이전트 쪽 길. 확장 문맥 숨김 시험은 20261129-ext-unload에서 확장 내리기로 바뀌어 지웠다(extensionUnload.spec)
// 이전: 확장 숨김(F-CP-10, DOC-02-FS 16장 4절, DOC-04-API 5장 "확장 숨김").
// 확장은 같은 세션의 모든 탭에서 돈다(RK-15). 에이전트가 확장 실행 문맥으로 확장 권한을 쓰지 못해야 한다(RK-19).
// 실험 1(문맥 id로 evaluate → chrome.runtime.sendMessage → 사람 탭 주소)과 실험 2(콘솔 이벤트의 확장 세계 객체 id)를 시험으로 옮겼다
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { CdpClient, createSession, evaluate, humanUi, launch, targets, tempDir, waitFor, type SessionInfo } from './helpers';
import { McpClient } from './mcpClient';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

const EXT = resolve(__dirname, '..', 'fixtures', 'extension');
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
  // (바뀜 20261129-ext-unload: 이벤트 글자 검사는 지운 F3 거르기의 것이라 뺐다. 에이전트가 넣은 iframe 주소는 그대로 보인다)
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
  expect(await valueIn(c, sid, '3 + 4')).toBe(7);
  c.close();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('H4: 세션 중에는 확장이 내려져 있어, 원본 CDP로 옮겨도 에이전트 탭이 살아 있는 확장 페이지가 되지 않고 목록에 확장 대상이 없다(바뀜 20261129-ext-unload)', async () => {
  const s = await createSession(app);
  const { c, sid, targetId } = await attachAgent(s);
  expect((await app.request({ type: 'extensions' }, 'extensions')).items.map((r) => r.state)).toEqual(['suspended']);
  // 런처(시험)가 원본 CDP로 탭을 확장 페이지로 옮겨 본다(에이전트의 이동은 탭이 막는다, H3·H4-막힌 이동)
  const extId = (await app.request({ type: 'extensions' }, 'extensions')).items[0].id;
  const raw = (await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId as string;
  await app.rawCdp.send('Page.navigate', { url: `chrome-extension://${extId}/frame.html` }, raw).catch(() => undefined);
  await sleep(1000);
  const live = await app.rawCdp.send('Runtime.evaluate', { expression: 'typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.id', returnByValue: true }, raw).catch(() => undefined);
  await app.rawCdp.send('Target.detachFromTarget', { sessionId: raw });
  test.info().annotations.push({ type: 'url', description: String((await targets(app)).find((t) => t.targetId === targetId)?.url) });
  expect((live?.result as { value?: unknown } | undefined)?.value, '확장 문맥(chrome.runtime.id)이 없다').not.toBe('string');
  const isExt = (u: unknown) => String(u).startsWith('chrome-extension://') && !String(u).includes('chrome-error');
  const list = await (await fetch(`${s.browserUrl}json/list`)).json() as { url: string; id: string }[];
  expect(list.filter((t) => isExt(t.url))).toEqual([]);
  expect(((await c.send('Target.getTargets', { filter: [{}] })).targetInfos as { url: string; type: string }[]).filter((t) => isExt(t.url) || t.type === 'service_worker')).toEqual([]);
  void sid;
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
