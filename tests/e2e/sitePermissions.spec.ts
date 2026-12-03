import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import { launch, createSession, humanUi, evaluate, targets, waitFor, shown, tempDir } from './helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

// 작업 20261203-site-permissions (docs/spec-site-permissions.md P1~P5)
/** 기준: 멈추지 않고 이 안에 끝나야 한다(P1) */
const QUICK_MS = 2_000;
/** macOS 창 전체 화면 애니메이션이 끝나기를 기다리는 시간(재현: 0.6초 뒤 Esc는 정상) */
const FULLSCREEN_SETTLE_MS = 1_500;

let app: RunningApp;
let server: TestServer;
const opened: Browser[] = [];
test.beforeAll(() => {
  // 시험에서만: Chromium 가짜 마이크·카메라, 화면 공유는 고르기 창 대신 그 탭 화면(묶은 앱은 읽지 않는다)
  process.env.AGENT_BROWSER_TEST_FAKE_MEDIA = '1';
});
test.afterAll(() => { delete process.env.AGENT_BROWSER_TEST_FAKE_MEDIA; });
test.beforeEach(async () => { server = await startTestServer(); });
test.afterEach(async () => {
  for (const b of opened.splice(0)) await b.close().catch(() => undefined);
  await app?.stop();
  await server.close();
});

const ui = async <T>(expr: string) => evaluate<T>(app, (await humanUi(app)).targetId, expr);
const go = (url: string) => ui(`(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(url)}; i.form.requestSubmit(); })()`);
/** 사람 탭을 열고 그 대상 id를 돌려준다 */
const page = <T>(targetId: string, expr: string) => evaluate<T>(app, targetId, expr);
async function humanTab(url: string): Promise<string> {
  await go(url);
  const t = await waitFor(async () => (await targets(app)).find((x) => x.url === url && x.type === 'page'), `사람 탭 ${url}`);
  await waitFor(() => page<boolean>(t.targetId, `document.readyState === 'complete'`), `${url} 다 열림`);
  return t.targetId;
}

const REQUESTS = {
  mic: `navigator.mediaDevices.getUserMedia({ audio: true })`,
  cam: `navigator.mediaDevices.getUserMedia({ video: true })`,
  display: `navigator.mediaDevices.getDisplayMedia({ video: true })`,
  full: `document.documentElement.requestFullscreen()`,
} as const;
/** 요청을 걸어 두고 결과를 window.__perm[name]에 남긴다(기다리지 않는다) */
const start = (targetId: string, name: string, expr: string) =>
  page(targetId, `(() => { window.__perm = window.__perm || {}; window.__perm[${JSON.stringify(name)}] = 'pending'; const t0 = performance.now();
    Promise.resolve().then(() => ${expr}).then((s) => { s && s.getTracks && s.getTracks().forEach((t) => t.stop()); window.__perm[${JSON.stringify(name)}] = 'granted@' + Math.round(performance.now() - t0); },
      (e) => { window.__perm[${JSON.stringify(name)}] = 'err:' + e.name + '@' + Math.round(performance.now() - t0); }); })()`);
const result = (targetId: string, name: string) => page<string>(targetId, `(window.__perm || {})[${JSON.stringify(name)}] || 'none'`);
const settled = (targetId: string, name: string, timeoutMs = 5_000) =>
  waitFor(async () => { const r = await result(targetId, name); return r !== 'pending' && r !== 'none' ? r : undefined; }, `${name} 결과`, timeoutMs);
const elapsed = (r: string) => Number(r.split('@')[1]);

interface Bar { visible: boolean; host?: string; text?: string }
const bar = () => ui<Bar>(`(() => { const b = document.querySelector('#permission'); return { visible: !!b && !b.hidden, host: b?.dataset.host, text: b?.querySelector('.text')?.textContent }; })()`);
const answer = (choice: 'allow' | 'deny') => ui(`document.querySelector('#permission .${choice}').click()`);
const barShown = (what: string) => waitFor(async () => { const b = await bar(); return b.visible ? b : undefined; }, what);

async function agentPage(): Promise<Page> {
  const s = await createSession(app);
  const b = await chromium.connectOverCDP(s.browserUrl);
  opened.push(b);
  return b.contexts()[0].pages()[0];
}
const agentRun = (p: Page, expr: string) =>
  p.evaluate(`(() => { const t0 = performance.now(); return Promise.race([Promise.resolve().then(() => ${expr}).then((s) => { s && s.getTracks && s.getTracks().forEach((t) => t.stop()); return 'granted@' + Math.round(performance.now() - t0); },
    (e) => 'err:' + e.name + '@' + Math.round(performance.now() - t0)), new Promise((r) => setTimeout(() => r('HANG'), 5000))]); })()`) as Promise<string>;

test('P1·P5: 에이전트 탭의 마이크·카메라·화면 공유는 곧바로 거부, 전체 화면은 곧바로 끝나고 사람 창은 그대로, 띠는 뜨지 않는다', async () => {
  app = await launch();
  await humanUi(app);
  const p = await agentPage();
  await p.goto(`${server.base}/a`);
  for (const k of ['mic', 'cam', 'display'] as const) {
    const r = await agentRun(p, REQUESTS[k]);
    expect(r, k).toMatch(/^err:NotAllowedError@/);
    expect(elapsed(r), k).toBeLessThan(QUICK_MS);
  }
  const full = await agentRun(p, REQUESTS.full);
  expect(full).toMatch(/^granted@/);
  expect(elapsed(full)).toBeLessThan(QUICK_MS);
  expect(await p.evaluate('!!document.fullscreenElement')).toBe(true); // 그 탭 안에서는 전체 화면
  const s = await shown(app);
  expect(s.windowFullScreen).toBe(false);
  expect(s.htmlFullscreen).toBeUndefined(); // 사람 창이 배치를 바꾸지 않았다
  expect((await bar()).visible).toBe(false);

  // 에이전트 탭이 연 팝업(새 탭)도 같다
  const [popup] = await Promise.all([p.context().waitForEvent('page'), p.evaluate(`window.open('/b')`)]);
  await popup.waitForLoadState();
  expect(await agentRun(popup, REQUESTS.full)).toMatch(/^granted@/);
  await new Promise((r) => setTimeout(r, 500));
  expect((await shown(app)).windowFullScreen).toBe(false);
});

test('P5: 에이전트 탭의 권한 조회는 모두 denied, 복사는 거부되고 사람 클립보드는 그대로다. 사람 탭에서 허용한 사이트여도 거부', async () => {
  app = await launch();
  // 사람 탭에서 같은 사이트의 마이크를 허용해 둔다
  const h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('사람 탭 띠');
  await answer('allow');
  expect(await settled(h, 'mic')).toMatch(/^granted@/);

  const p = await agentPage();
  await p.goto(`${server.base}/a`);
  for (const name of ['microphone', 'camera', 'clipboard-write', 'notifications', 'geolocation']) {
    expect(await p.evaluate(`navigator.permissions.query({ name: ${JSON.stringify(name)} }).then((s) => s.state, (e) => 'err:' + e.name)`), name).toBe('denied');
  }
  expect(await agentRun(p, REQUESTS.mic)).toMatch(/^err:NotAllowedError@/);
  const before = (await app.request({ type: 'clipboard' }, 'clipboard')).text;
  expect(await p.evaluate(`navigator.clipboard.writeText('agent-wrote-this').then(() => 'ok', (e) => 'err:' + e.name)`)).toMatch(/^err:/);
  expect((await app.request({ type: 'clipboard' }, 'clipboard')).text).toBe(before);
  expect((await bar()).visible).toBe(false);
});

test('P2: 사람 탭의 마이크 요청은 띠로 묻고, 허용하면 성공한다. 카메라를 허용 안 함이면 곧바로 거부된다', async () => {
  app = await launch();
  const h = await humanTab(`${server.base}/a`);
  const host = new URL(server.base).host;
  const query = () => page<string>(h, `navigator.permissions.query({ name: 'microphone' }).then((s) => s.state)`);
  expect(await query()).toBe('denied'); // 묻기 전에는 장치 이름이 새지 않게 denied(사람 결정 2026-12-03)
  await start(h, 'mic', REQUESTS.mic);
  const b = await barShown('마이크 띠');
  expect(b.host).toBe(host);
  expect(b.text).toContain(host);
  expect(b.text).toContain('마이크');
  await new Promise((r) => setTimeout(r, 300));
  expect(await result(h, 'mic')).toBe('pending'); // 답하기 전에는 기다린다
  await answer('allow');
  expect(await settled(h, 'mic')).toMatch(/^granted@/);
  await waitFor(async () => !(await bar()).visible, '띠 사라짐');
  expect(await query()).toBe('granted');

  await start(h, 'cam', REQUESTS.cam);
  expect((await barShown('카메라 띠')).text).toContain('카메라');
  const t0 = Date.now();
  await answer('deny');
  expect(await settled(h, 'cam')).toMatch(/^err:NotAllowedError@/);
  expect(Date.now() - t0).toBeLessThan(QUICK_MS);
});

test('P2: 화면 공유도 띠로 묻고, 허용하면 성공한다(시험은 고르기 창 대신 그 탭 화면)', async () => {
  app = await launch();
  const h = await humanTab(`${server.base}/a`);
  await start(h, 'display', REQUESTS.display);
  expect((await barShown('화면 공유 띠')).text).toContain('화면 공유');
  await answer('allow');
  expect(await settled(h, 'display')).toMatch(/^granted@/);
});

test('P2: 답하기 전에 다른 주소로 이동하면 띠가 사라지고, 새 문서에서 다시 요청하면 다시 묻는다', async () => {
  app = await launch();
  const h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('띠');
  await page(h, `setTimeout(() => { location.href = '/b'; }, 0)`);
  await waitFor(async () => !(await bar()).visible, '이동하면 띠 사라짐');
  await waitFor(async () => (await page<string>(h, 'document.title').catch(() => '')) === 'Page B', 'B로 이동');
  // 답하지 않았으니 기억하지 않는다
  await start(h, 'mic2', REQUESTS.mic);
  await barShown('다시 묻는 띠');
  await answer('deny');
  expect(await settled(h, 'mic2')).toMatch(/^err:NotAllowedError@/);
});

test('P2: 다른 탭으로 가면 띠가 숨었다가 돌아오면 다시 보이고, 답하기 전에 탭을 닫으면 사라진다', async () => {
  app = await launch();
  const h1 = await humanTab(`${server.base}/a`);
  await start(h1, 'mic', REQUESTS.mic);
  await barShown('첫 탭 띠');
  await ui(`document.querySelector('#new-tab').click()`);
  await waitFor(async () => !(await bar()).visible, '새 탭에서는 띠 숨음');
  await ui(`document.querySelectorAll('#tabs .tab')[0].click()`);
  await barShown('돌아오면 다시 보임');
  await ui(`document.querySelectorAll('#tabs .tab')[0].querySelector('.close').click()`);
  await waitFor(async () => !(await targets(app)).some((t) => t.targetId === h1), '첫 탭 닫힘');
  await waitFor(async () => !(await bar()).visible, '탭을 닫으면 띠 사라짐');
});

test('P3: 같은 사이트·권한은 새로 고침·다른 사람 탭에서도 묻지 않고, 다른 사이트는 다시 묻는다', async () => {
  app = await launch();
  const h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('처음 묻기');
  await answer('allow');
  expect(await settled(h, 'mic')).toMatch(/^granted@/);
  await waitFor(async () => !(await bar()).visible, '띠 사라짐');

  await page(h, 'setTimeout(() => location.reload(), 0)');
  await waitFor(async () => (await result(h, 'mic').catch(() => 'x')) === 'none', '새로 고침됨');
  await start(h, 'again', REQUESTS.mic);
  expect(await settled(h, 'again')).toMatch(/^granted@/);
  expect((await bar()).visible).toBe(false);

  // 다른 사람 탭, 같은 사이트
  await ui(`document.querySelector('#new-tab').click()`);
  const h2 = await humanTab(`${server.base}/b`);
  await start(h2, 'mic', REQUESTS.mic);
  expect(await settled(h2, 'mic')).toMatch(/^granted@/);
  expect((await bar()).visible).toBe(false);

  // 다른 사이트(localhost는 127.0.0.1과 다른 origin)
  const other = `${server.base.replace('127.0.0.1', 'localhost')}/a`;
  const h3 = await humanTab(other);
  await start(h3, 'mic', REQUESTS.mic);
  expect((await barShown('다른 사이트는 다시 묻기')).host).toBe(new URL(other).host);
  await answer('deny');
  expect(await settled(h3, 'mic')).toMatch(/^err:NotAllowedError@/);
});

test('P3: 앱을 다시 켜면 다시 묻는다(디스크에 남기지 않는다)', async () => {
  const profile = tempDir();
  app = await launch({ userDataDir: profile });
  let h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('처음 묻기');
  await answer('allow');
  expect(await settled(h, 'mic')).toMatch(/^granted@/);
  await app.stop();

  app = await launch({ userDataDir: profile });
  h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('다시 켜면 다시 묻기');
  await answer('deny');
  expect(await settled(h, 'mic')).toMatch(/^err:NotAllowedError@/);
});

test('P4: 사람 탭의 복사 버튼(clipboard.writeText)은 묻지 않고 시스템 클립보드에 들어간다', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  expect(await page(h, `navigator.permissions.query({ name: 'clipboard-write' }).then((s) => s.state)`)).toBe('granted');
  const text = `copied-${Date.now()}`;
  await app.request({ type: 'humanKey', key: 'Shift', target: 'tab' }, 'done'); // 사람이 페이지를 눌러 포커스를 둔 것과 같다
  await waitFor(() => page<boolean>(h, 'document.hasFocus()'), '페이지 포커스');
  expect(await page(h, `navigator.clipboard.writeText(${JSON.stringify(text)}).then(() => 'ok', (e) => 'err:' + e.name + ':' + e.message)`)).toBe('ok');
  expect((await app.request({ type: 'clipboard' }, 'clipboard')).text).toBe(text);
  expect((await bar()).visible).toBe(false);
});

test('P4: 사람 탭의 전체 화면은 곧바로 되고 그 탭이 창 전체를 덮으며, Esc로 나가면 배치가 원래대로다', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  const before = await shown(app);
  expect(before.htmlFullscreen).toBeUndefined();
  const r = await page<string>(h, `document.documentElement.requestFullscreen().then(() => 'granted', (e) => 'err:' + e.name)`);
  expect(r).toBe('granted');
  // macOS: 창이 커지는 애니메이션 중(들어가고 0.6초쯤 안) Esc는 페이지를 전체 화면에 남긴다(알려진 한계). 다 커질 때까지 기다린다
  const during = await waitFor(async () => {
    const s = await shown(app);
    const settled = process.platform !== 'darwin' || s.windowFullScreen;
    return settled && s.htmlFullscreen !== undefined && s.viewBounds?.width === s.content.width && s.viewBounds?.height === s.content.height ? s : undefined;
  }, '탭이 창 전체를 덮음');
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
  expect(during.viewBounds).toEqual({ x: 0, y: 0, width: during.content.width, height: during.content.height });

  await app.request({ type: 'humanKey', key: 'Escape', target: 'tab' }, 'done');
  await waitFor(async () => !(await page<boolean>(h, '!!document.fullscreenElement')), '페이지가 전체 화면을 나감');
  const after = await waitFor(async () => { const s = await shown(app); return s.htmlFullscreen === undefined && !s.windowFullScreen && s.content.width === before.content.width && s.content.height === before.content.height ? s : undefined; }, '창이 원래 크기', 10_000);
  expect(after.viewBounds).toEqual(before.viewBounds);
});

/** 내 탭을 전체 화면으로 하고 창이 다 커질 때까지 기다린다 */
async function enterFullscreen(h: string) {
  expect(await page<string>(h, `document.documentElement.requestFullscreen().then(() => 'granted', (e) => 'err:' + e.name)`)).toBe('granted');
  await waitFor(async () => {
    const s = await shown(app);
    return (process.platform !== 'darwin' || s.windowFullScreen) && s.htmlFullscreen !== undefined && s.viewBounds?.y === 0 ? s : undefined;
  }, '탭이 창 전체를 덮음');
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
}
const outOfFullscreen = (what: string) =>
  waitFor(async () => { const s = await shown(app); return s.htmlFullscreen === undefined && s.viewBounds !== undefined && s.viewBounds.y > 0 ? s : undefined; }, what, 10_000);

// 자체 검토 1회차: 전체 화면 탭은 창 전체를 덮어 띠·승인 패널을 가린다. 답할 화면이 보이게 전체 화면을 나간다
test('P2: 전체 화면인 내 탭이 마이크를 요청하면 전체 화면을 나가 띠를 보인다', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  await enterFullscreen(h);
  await start(h, 'mic', REQUESTS.mic);
  await outOfFullscreen('전체 화면을 나감');
  await barShown('띠가 보임');
  await answer('allow');
  expect(await settled(h, 'mic')).toMatch(/^granted@/);
});

test('전체 화면인 내 탭을 보는 동안 에이전트의 폼 허용 요청이 오면 전체 화면을 나가 승인 패널이 보인다', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  const p = await agentPage();
  await p.goto(`${server.base}/form`);
  await enterFullscreen(h);
  await p.evaluate(() => setTimeout(() => (document.querySelector('#submit') as HTMLButtonElement).click(), 0));
  await outOfFullscreen('전체 화면을 나감');
  await waitFor(async () => (await ui<boolean>(`!document.querySelector('#approvals-section').hidden && document.querySelectorAll('#approvals .approval').length === 1`)), '승인 요청이 보임');
});

// 자체 검토 2회차(사람 결정 2026-12-03 "세 건 고치고 검증으로")
test('이미 띠가 떠 있는 내 탭이 전체 화면을 요청하면 들어가지 않는다(띠가 가려지지 않게)', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  await start(h, 'mic', REQUESTS.mic);
  await barShown('띠');
  await page(h, `document.documentElement.requestFullscreen().catch(() => undefined)`);
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
  await outOfFullscreen('전체 화면이 아님');
  expect((await bar()).visible).toBe(true);
});

test('에이전트 허용 요청이 이미 기다리는 동안에는 내 탭이 전체 화면에 들어가지 않는다(승인 패널이 가려지지 않게)', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  const p = await agentPage();
  await p.goto(`${server.base}/form`);
  await p.evaluate(() => setTimeout(() => (document.querySelector('#submit') as HTMLButtonElement).click(), 0));
  await waitFor(async () => (await ui<number>(`document.querySelectorAll('#approvals .approval').length`)) === 1, '승인 요청이 보임');
  await page(h, `document.documentElement.requestFullscreen().catch(() => undefined)`);
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
  await outOfFullscreen('전체 화면이 아님');
});

test('페이지가 exitFullscreen을 바꿔치기해도, 띠가 필요하면 전체 화면을 나간다', async () => {
  app = await launch({ hidden: false });
  const h = await humanTab(`${server.base}/a`);
  await page(h, `Document.prototype.exitFullscreen = () => Promise.resolve(); document.exitFullscreen = () => Promise.resolve()`);
  await enterFullscreen(h);
  await start(h, 'mic', REQUESTS.mic);
  await outOfFullscreen('전체 화면을 나감');
  await barShown('띠가 보임');
});
