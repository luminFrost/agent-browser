import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { launch, createSession, humanUi, evaluate, targets, waitFor, shown, tempDir, CdpClient, approvals } from './helpers';
import { startTestServer, startAuthProxy, AUTH_USER, AUTH_PASSWORD, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

// 작업 20261204-http-auth (docs/spec-http-auth.md A1~A9, 막을 것 표 1~9)
/** 멈추지 않고 이 안에 끝나야 한다(A2) */
const QUICK_MS = 2_000;
/** 띠가 뜨지 않는다고 볼 때 기다리는 시간 */
const NO_BAND_WAIT_MS = 1_000;
/** macOS 창 전체 화면 애니메이션이 끝나기를 기다리는 시간(spec-site-permissions 알려진 한계) */
const FULLSCREEN_SETTLE_MS = 1_500;

let app: RunningApp;
let server: TestServer;
const opened: Browser[] = [];
test.beforeEach(async () => { server = await startTestServer(); });
test.afterEach(async () => {
  for (const b of opened.splice(0)) await b.close().catch(() => undefined);
  await app?.stop();
  await server.close();
});

const ui = async <T>(expr: string) => evaluate<T>(app, (await humanUi(app)).targetId, expr);
const go = (url: string) => ui(`(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(url)}; i.form.requestSubmit(); })()`);
const page = <T>(targetId: string, expr: string) => evaluate<T>(app, targetId, expr);
const titleOf = async (url: string) => (await targets(app)).find((t) => t.url === url && t.type === 'page')?.title;

interface Band { visible: boolean; host?: string; text?: string }
const authBand = () => ui<Band>(`(() => { const b = document.querySelector('#auth'); return { visible: !!b && !b.hidden, host: b?.dataset.host, text: b?.querySelector('.text')?.textContent }; })()`);
const authShown = (what: string) => waitFor(async () => { const b = await authBand(); return b.visible ? b : undefined; }, what);
const authGone = (what: string) => waitFor(async () => !(await authBand()).visible, what);
const permBand = () => ui<boolean>(`!document.querySelector('#permission').hidden`);
/** 띠에 입력하고 로그인을 누른다(사람이 친 것과 같이 칸에 값을 넣는다) */
const login = (user: string, password: string) => ui(`(() => {
  document.querySelector('#auth-user').value = ${JSON.stringify(user)};
  document.querySelector('#auth-password').value = ${JSON.stringify(password)};
  document.querySelector('#auth .login').click(); })()`);
const cancel = () => ui(`document.querySelector('#auth .cancel').click()`);
const authHits = () => server.hits.filter((h) => h.startsWith('AUTH '));

async function agentPage(): Promise<Page> {
  const s = await createSession(app);
  const b = await chromium.connectOverCDP(s.browserUrl);
  opened.push(b);
  return b.contexts()[0].pages()[0];
}

test('A1: 내 탭이 인증을 요구받으면 띠로 묻고, 틀리면 다시 묻고, 맞으면 페이지가 열린다', async () => {
  app = await launch();
  const host = new URL(server.base).host;
  await go(`${server.base}/auth`);
  const b = await authShown('인증 띠');
  expect(b.host).toBe(host);
  expect(b.text).toContain(host);
  expect(b.text).toContain('암호화되지 않은 연결'); // http
  await login(AUTH_USER, 'wrong');
  await waitFor(async () => authHits().includes('AUTH bad /auth'), '서버가 틀린 값을 받음');
  await authShown('틀리면 다시 묻기');
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Authed', '페이지가 열림');
  expect(authHits()).toContain('AUTH ok /auth');
  await authGone('띠 사라짐');
});

test('A1: 취소하거나 입력 칸에서 Esc를 누르면 401 페이지가 보이고 띠가 사라진다', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('인증 띠');
  await cancel();
  await authGone('취소하면 띠 사라짐');
  await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Unauthorized', '401 페이지');

  // 불러오는 중에는 새로고침 버튼이 멈추기(✕)다(작업 20261202-shortcuts). 다 열린 뒤 누른다
  await waitFor(() => ui<boolean>(`document.querySelector('#loading').hidden`), '401 페이지 다 열림');
  await ui(`document.querySelector('#reload').click()`);
  await authShown('다시 열면 다시 묻기');
  await ui(`document.querySelector('#auth-password').focus()`);
  await app.request({ type: 'humanKey', key: 'Escape', target: 'ui' }, 'done');
  await authGone('Esc면 띠 사라짐');
  expect(authHits()).toEqual([]); // 값을 보내지 않았다
});

test('A2·표 1: 에이전트 탭은 묻지 않고 곧바로 401로 끝난다', async () => {
  app = await launch();
  await humanUi(app);
  const p = await agentPage();
  const t0 = Date.now();
  const res = await p.goto(`${server.base}/auth`);
  expect(Date.now() - t0).toBeLessThan(QUICK_MS);
  expect(res?.status()).toBe(401);
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
  expect(authHits()).toEqual([]);
});

test('A3·표 4: 다른 origin 하위 요청의 인증은 묻지 않고, 같은 origin 하위 요청은 묻는다', async () => {
  app = await launch();
  await go(`${server.base}/auth-sub?which=other`);
  await waitFor(async () => (await titleOf(`${server.base}/auth-sub?which=other`)) === 'Auth sub', '다른 origin 페이지');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
  expect(server.hits.some((h) => h.startsWith('GET /auth/img'))).toBe(true); // 전제: 이미지 요청이 실제로 갔다

  await go(`${server.base}/auth-sub?which=same`);
  await authShown('같은 origin 이미지는 묻기');
  await cancel();

  // iframe 이동(자체 검토 1회차): Electron은 iframe 이동도 '이동'으로 알린다. 다른 origin iframe은 묻지 않는다
  const before = server.hits.filter((h) => h === 'GET /auth').length;
  await go(`${server.base}/auth-sub?which=otherframe`);
  await waitFor(async () => server.hits.filter((h) => h === 'GET /auth').length > before, '전제: iframe 요청이 실제로 갔다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
  await go(`${server.base}/auth-sub?which=sameframe`);
  await authShown('같은 origin iframe은 묻기');
  await cancel();
});

test('A4·표 7: 로그인은 앱을 켠 동안 기억하고, 다시 켜면 다시 묻고, 비밀번호는 프로필 파일에 없다', async () => {
  const profile = tempDir();
  app = await launch({ userDataDir: profile });
  await go(`${server.base}/auth`);
  await authShown('처음 묻기');
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Authed', '페이지가 열림');
  // 새 탭에서 다시 열어도 묻지 않는다
  await ui(`document.querySelector('#new-tab').click()`);
  await go(`${server.base}/auth?again=1`);
  await waitFor(async () => (await titleOf(`${server.base}/auth?again=1`)) === 'Authed', '다시 열어도 묻지 않고 열림');
  expect((await authBand()).visible).toBe(false);
  await app.stop();

  const files: string[] = [];
  const walk = (dir: string) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
  walk(profile);
  expect(files.length).toBeGreaterThan(0); // 전제: 프로필에 파일이 있다
  const forms = [AUTH_PASSWORD, Buffer.from(`${AUTH_USER}:${AUTH_PASSWORD}`).toString('base64')];
  const leaked = files.filter((f) => { const data = readFileSync(f); return forms.some((x) => data.includes(x)); });
  expect(leaked).toEqual([]);

  app = await launch({ userDataDir: profile });
  await go(`${server.base}/auth`);
  await authShown('다시 켜면 다시 묻기');
  await cancel();
});

test('A5·표 2: 에이전트는 사람 창 UI를 볼 수 없고, 사람이 입력한 값이 에이전트 CDP에 나타나지 않는다', async () => {
  app = await launch();
  await humanUi(app);
  const s = await createSession(app);
  const ws = ((await (await fetch(s.browserUrl + 'json/version')).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
  const agent = await CdpClient.connect(ws);
  try {
    await agent.send('Target.setDiscoverTargets', { discover: true });
    await go(`${server.base}/auth`);
    await authShown('인증 띠');
    await login(AUTH_USER, AUTH_PASSWORD);
    await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Authed', '페이지가 열림');
    const { targetInfos } = await agent.send('Target.getTargets') as { targetInfos: { url: string }[] };
    expect(targetInfos.length).toBeGreaterThan(0); // 전제: 에이전트가 자기 탭은 본다
    expect(targetInfos.some((t) => t.url.includes('/renderer/human/'))).toBe(false);
    expect(targetInfos.some((t) => t.url.startsWith(server.base))).toBe(false); // 사람 탭도 보이지 않는다
    expect(JSON.stringify(agent.events)).not.toContain(AUTH_PASSWORD);
  } finally { agent.close(); }
});

test('표 3(알려진 한계): 사람이 내 탭에서 로그인하면 에이전트 탭도 그 인증으로 같은 페이지를 연다(묻지는 않는다)', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('인증 띠');
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Authed', '페이지가 열림');
  const p = await agentPage();
  const res = await p.goto(`${server.base}/auth`);
  // 재현 결과(2026-12-04): 같은 저장소의 인증 기억을 함께 써서 에이전트 탭도 열린다. 쿠키 공유와 같은 알려진 한계(목표 문서 표 3)
  expect(res?.status()).toBe(200);
  expect(await p.title()).toBe('Authed');
  expect((await authBand()).visible).toBe(false); // 에이전트 탭은 묻지 않는다
});

test('A6·표 9: 전체 화면인 내 탭이 인증을 요구받으면 전체 화면을 나가 띠를 보인다', async () => {
  app = await launch({ hidden: false });
  await go(`${server.base}/a`);
  const h = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(h.targetId, `document.readyState === 'complete'`), '다 열림');
  expect(await page(h.targetId, `document.documentElement.requestFullscreen().then(() => 'ok', (e) => e.name)`)).toBe('ok');
  await waitFor(async () => { const s = await shown(app); return (process.platform !== 'darwin' || s.windowFullScreen) && s.htmlFullscreen !== undefined ? s : undefined; }, '전체 화면');
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
  await page(h.targetId, `void (new Image().src = '/auth/img')`);
  await waitFor(async () => { const s = await shown(app); return s.htmlFullscreen === undefined && (s.viewBounds?.y ?? 0) > 0 ? s : undefined; }, '전체 화면을 나감');
  await authShown('띠가 보임');
  await cancel();
});

test('A6: 권한 띠가 기다리는 동안 온 인증은 권한 띠에 답한 뒤 보인다', async () => {
  process.env.AGENT_BROWSER_TEST_FAKE_MEDIA = '1';
  try {
    app = await launch();
  } finally { delete process.env.AGENT_BROWSER_TEST_FAKE_MEDIA; }
  await go(`${server.base}/a`);
  const h = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(h.targetId, `document.readyState === 'complete'`), '다 열림');
  await page(h.targetId, `void navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined)`);
  await waitFor(permBand, '권한 띠');
  await page(h.targetId, `void (new Image().src = '/auth/img')`);
  await waitFor(async () => server.hits.includes('GET /auth/img'), '전제: 인증 요청이 왔다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false); // 권한 띠가 먼저
  expect(await permBand()).toBe(true);
  await ui(`document.querySelector('#permission .deny').click()`);
  await authShown('권한 띠에 답한 뒤 인증 띠');
  expect(await permBand()).toBe(false);
  await cancel();
});

test('A7: 띠가 떠 있는 동안 다른 주소로 가거나 탭을 닫으면 사라지고, 다른 탭에 갔다 오면 다시 보인다', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('띠');
  await go(`${server.base}/b`);
  await authGone('다른 주소로 가면 사라짐');
  await waitFor(async () => (await titleOf(`${server.base}/b`)) === 'Page B', 'B로 이동');

  await go(`${server.base}/auth`);
  await authShown('다시 띠');
  await ui(`document.querySelector('#new-tab').click()`);
  await authGone('새 탭에서는 숨음');
  await ui(`document.querySelectorAll('#tabs .tab')[0].click()`);
  await authShown('돌아오면 다시 보임');
  await ui(`document.querySelectorAll('#tabs .tab')[0].querySelector('.close').click()`);
  await authGone('탭을 닫으면 사라짐');
  expect(authHits()).toEqual([]);
});

test('A8·표 8: 인증을 요구하는 프록시는 "프록시"와 프록시 주소로 묻고, 맞으면 페이지가 열린다. 에이전트 탭은 거부', async () => {
  const proxy = await startAuthProxy();
  process.env.AGENT_BROWSER_TEST_PROXY = proxy.url;
  try {
    app = await launch();
  } finally { delete process.env.AGENT_BROWSER_TEST_PROXY; }
  try {
    await go(`${server.base}/a`);
    const b = await authShown('프록시 띠');
    expect(b.text).toContain('프록시');
    expect(b.host).toBe(new URL(proxy.url).host);
    for (const width of [1000, 560]) expect((await bandLook(width)).prefix, `프록시 글자 ${width}px`).toBe(true); // 표 5·8: 프록시 띠는 "프록시"가 보이고, 좁아도 남는다
    await login(AUTH_USER, AUTH_PASSWORD);
    await waitFor(async () => (await titleOf(`${server.base}/a`)) === 'Page A', '프록시를 거쳐 열림');
    expect(proxy.hits.some((h) => h.startsWith('ok '))).toBe(true);

    // 표 10: 에이전트 탭 요청에 붙는 프록시 인증도 에이전트에게 보이지 않는다
    const okBefore = proxy.hits.filter((h) => h.startsWith('ok ')).length;
    const all = JSON.stringify(await agentNetworkEvents(`${server.base}/b`));
    expect(proxy.hits.filter((h) => h.startsWith('ok ')).length).toBeGreaterThan(okBefore); // 전제: 에이전트 요청도 프록시 인증을 거쳤다
    for (const secret of secretForms()) expect(all).not.toContain(secret);
    expect((await authBand()).visible).toBe(false);
  } finally { await proxy.close(); }
});

// 자체 검토 1회차: 띠가 뜨면 키보드가 페이지가 아니라 띠의 아이디 칸으로 가고, 답한 뒤에는 탭으로 돌아온다(dev.md I-027: 시작 상태는 페이지 포커스)
test('A1: 페이지에 포커스가 있을 때 띠가 뜨면 아이디 칸으로 포커스가 오고, 사람이 친 값이 띠에 들어가며 Esc로 취소된다. 답한 뒤 포커스는 탭으로', async () => {
  app = await launch({ hidden: false });
  await go(`${server.base}/a`);
  const tab = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(tab.targetId, `document.readyState === 'complete'`), '다 열림');
  await app.request({ type: 'humanKey', key: 'Shift', target: 'tab' }, 'done'); // 사람이 페이지를 눌러 둔 것과 같다
  await waitFor(async () => { const s = await shown(app); return !s.focusedUi && s.focusedContentsId !== undefined ? s : undefined; }, '전제: 페이지에 포커스');
  const tabContents = (await shown(app)).focusedContentsId;

  await page(tab.targetId, `void (new Image().src = '/auth/img')`); // 같은 origin 하위 요청이 인증을 요구
  await authShown('띠');
  await waitFor(async () => (await shown(app)).focusedUi, 'UI로 포커스');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '아이디 칸에 커서');
  await app.request({ type: 'humanKey', key: 'Escape', target: 'ui' }, 'done');
  await authGone('Esc로 취소');
  await waitFor(async () => { const s = await shown(app); return !s.focusedUi && s.focusedContentsId === tabContents ? s : undefined; }, '포커스가 탭으로 돌아옴');
  expect(authHits()).toEqual([]);
});

// 자체 검토 2회차(사람 결정 2026-12-05 "추천대로")
test('앱 창이 앞에 없을 때 띠가 떠도 포커스를 옮기지 않는다(다른 앱의 입력을 빼앗지 않는다)', async () => {
  app = await launch({ hidden: true }); // 창을 띄우지 않아 앞에 없다. CI(Linux)는 AB_TEST_SHOW로 창을 띄우므로 이 시험은 직접 숨긴다
  await go(`${server.base}/a`);
  const tab = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(tab.targetId, `document.readyState === 'complete'`), '다 열림');
  const before = await shown(app);
  expect(before.windowFocused).toBe(false); // 전제: 창이 앞에 없다
  await page(tab.targetId, `void (new Image().src = '/auth/img')`);
  await authShown('띠');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  const after = await shown(app);
  expect(after.windowFocused).toBe(false);
  expect(after.focusedContentsId).toBe(before.focusedContentsId); // 포커스를 건드리지 않았다
  await cancel();
});

test('주소창에 주소를 치고 Enter를 눌러 인증 페이지로 가면 띠의 아이디 칸에 커서가 온다', async () => {
  app = await launch({ hidden: false });
  await humanUi(app);
  // 사람이 주소창을 눌러 주소를 치고 Enter를 누른 것과 같다(포커스는 주소창에 있다)
  await ui(`(() => { const i = document.querySelector('#address'); i.focus(); i.value = ${JSON.stringify(`${server.base}/auth`)}; i.form.requestSubmit(); })()`);
  await authShown('띠');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '아이디 칸에 커서');
  expect((await shown(app)).focusedUi).toBe(true);
  await cancel();
});

test('띠가 기다리는 뒤쪽 탭으로 옮겨 가면 그때 아이디 칸으로 포커스가 온다', async () => {
  app = await launch({ hidden: false });
  await go(`${server.base}/a`);
  const a = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭 A');
  await ui(`document.querySelector('#new-tab').click()`);
  await go(`${server.base}/b`);
  const b = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/b`), '탭 B');
  await waitFor(() => page<boolean>(b.targetId, `document.readyState === 'complete'`), 'B 다 열림');
  // 탭 A로 돌아가 페이지에 포커스를 둔다
  await ui(`document.querySelectorAll('#tabs .tab')[0].click()`);
  await app.request({ type: 'humanKey', key: 'Shift', target: 'tab' }, 'done');
  await waitFor(async () => !(await shown(app)).focusedUi, '전제: 페이지에 포커스');
  // 보이지 않는 탭 B가 인증을 요구한다: 지금은 띠가 보이지 않는다
  await page(b.targetId, `void (new Image().src = '/auth/img')`);
  await waitFor(async () => server.hits.includes('GET /auth/img'), '전제: 인증 요청이 왔다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
  expect((await shown(app)).focusedUi).toBe(false);
  // 스크립트로 탭을 눌러 OS 포커스는 그대로 둔 채 B로 옮긴다
  await ui(`document.querySelectorAll('#tabs .tab')[1].click()`);
  await authShown('B의 띠');
  await waitFor(async () => (await shown(app)).focusedUi, 'UI로 포커스');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '아이디 칸에 커서');
  // 답하면(취소) 포커스는 지금 보이는 탭 B로 돌아온다(자체 검토 2회차: 탭을 옮겨 본 띠도 돌려준다)
  await cancel();
  await waitFor(async () => { const st = await shown(app); return !st.focusedUi && st.focusedContentsId !== undefined && st.focusedSession === null ? st : undefined; }, '포커스가 탭으로 돌아옴');
  void a;
});

test('띠가 떠 있는 동안 세션 보기로 바꾸면 포커스가 에이전트 페이지로 가지 않는다', async () => {
  app = await launch({ hidden: false });
  const s = await createSession(app);
  const browser = await chromium.connectOverCDP(s.browserUrl);
  opened.push(browser);
  const agent = browser.contexts()[0].pages()[0];
  await agent.goto(`${server.base}/a`);
  await go(`${server.base}/auth`);
  await authShown('띠');
  await waitFor(async () => (await shown(app)).focusedUi, '전제: UI로 포커스');
  await waitFor(() => ui<boolean>(`!!document.querySelector('#sessions button.view')`), '세션 줄');
  await ui(`document.querySelector('#sessions button.view').click()`);
  await waitFor(async () => (await shown(app)).view === 'session', '세션 보기');
  expect((await shown(app)).focusedSession).toBeNull(); // 전제: 보기로 바꾼 직후에는 에이전트 페이지에 포커스가 없다
  // 보는 세션의 탭 상태가 바뀌어 툴바가 다시 그려진다(이동 없이 제목만: 이동하면 보이는 세션 탭이 원래 포커스를 가져간다)
  await agent.evaluate(() => { document.title = '제목만 바뀜'; });
  await waitFor(() => ui<boolean>(`[...document.querySelectorAll('#tabs .tab')].some((t) => t.dataset.title === '제목만 바뀜')`), '툴바가 다시 그려짐');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await shown(app)).focusedSession).toBeNull();
});

test('한글 조합 중의 Esc는 로그인을 취소하지 않는다', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('띠');
  await ui(`document.querySelector('#auth-user').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))`);
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(true);
  await cancel();
});

test('표 4: 끝나지 않은 본문 이동(다운로드)의 주소와 같은 다른 origin iframe도 묻지 않는다', async () => {
  app = await launch({ downloadsDir: tempDir() });
  await go(`${server.base}/a`);
  const tab = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(tab.targetId, `document.readyState === 'complete'`), '다 열림');
  const port = new URL(server.base).port;
  const other = `http://localhost:${port}/dl-or-auth`;
  await page(tab.targetId, `location.href = ${JSON.stringify(other)}`); // 다운로드라 본문은 그대로 남는다
  await waitFor(async () => server.hits.includes('GET /dl-or-auth'), '전제: 본문 이동 요청이 갔다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await targets(app)).some((t) => t.targetId === tab.targetId && t.url === `${server.base}/a`)).toBe(true); // 전제: 본문 이동이 끝나지 않았다
  await page(tab.targetId, `(() => { const f = document.createElement('iframe'); f.src = ${JSON.stringify(other)}; document.body.append(f); })()`);
  await waitFor(async () => server.hits.some((h) => h.startsWith('AUTH-IFRAME')), '전제: iframe 요청이 인증을 요구했다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
});

// 검증 1회차 FAIL 고침
/** 아이디:비밀번호가 들어갈 수 있는 모든 꼴(원문·base64) */
const secretForms = () => [AUTH_PASSWORD, Buffer.from(`${AUTH_USER}:${AUTH_PASSWORD}`).toString('base64')];
/** 새 세션의 에이전트가 원본 CDP로 Network를 켜고 url을 열 때 받은 모든 메시지 */
async function agentNetworkEvents(url: string): Promise<{ method: string }[]> {
  const s = await createSession(app);
  const ws = ((await (await fetch(s.browserUrl + 'json/version')).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
  const agent = await CdpClient.connect(ws);
  try {
    const { targetInfos } = await agent.send('Target.getTargets') as { targetInfos: { targetId: string; type: string }[] };
    const { sessionId } = await agent.send('Target.attachToTarget', { targetId: targetInfos.find((t) => t.type === 'page')!.targetId, flatten: true }) as { sessionId: string };
    await agent.send('Network.enable', {}, sessionId);
    await agent.send('Page.enable', {}, sessionId);
    await agent.send('Page.navigate', { url }, sessionId);
    await waitFor(async () => agent.events.some((e) => e.method === 'Network.loadingFinished'), '에이전트 탭이 열림', 10_000);
    await waitFor(async () => agent.events.some((e) => e.method === 'Network.requestWillBeSentExtraInfo'), '전제: 실제 보낸 헤더 이벤트가 왔다');
    return [...agent.events];
  } finally { agent.close(); }
}

test('A10·표 10: 사람이 로그인한 사이트를 에이전트 탭이 열어도 에이전트가 받는 CDP 메시지에 비밀번호가 없다', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('띠');
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => (await titleOf(`${server.base}/auth`)) === 'Authed', '사람 탭 로그인');

  const events = await agentNetworkEvents(`${server.base}/auth?agent=1`);
  expect(server.hits).toContain('AUTH ok /auth'); // 전제: 에이전트 요청에도 인증이 붙었다(표 3)
  const all = JSON.stringify(events);
  expect(all.toLowerCase()).toContain('authorization'); // 전제: 헤더 이름은 있다(값만 가린다)
  for (const secret of secretForms()) expect(all).not.toContain(secret);
});

test('표 5: 긴 host로도 띠의 끝(진짜 도메인·포트)과 "암호화되지 않은 연결" 경고가 잘리지 않는다', async () => {
  app = await launch();
  const port = new URL(server.base).port;
  const host = `hr.company.com.${'a'.repeat(60)}.evil.localhost`;
  await go(`http://${host}:${port}/auth`);
  const b = await authShown('띠');
  expect(b.host).toBe(`${host}:${port}`);
  const look = await ui<{ shown: string; warnVisible: boolean; hostEnd: boolean }>(`(() => {
    const band = document.querySelector('#auth').getBoundingClientRect();
    const warn = document.querySelector('#auth .warn');
    const r = warn.getBoundingClientRect();
    const shown = document.querySelector('#auth .host').textContent.replaceAll('\\u200e', '');
    return { shown, warnVisible: !warn.hidden && r.width > 0 && r.right <= band.right && warn.scrollWidth <= warn.clientWidth + 1, hostEnd: shown.endsWith('.evil.localhost:${port}') };
  })()`);
  expect(look.hostEnd).toBe(true);
  expect(look.warnVisible).toBe(true);
  await cancel();
});

test('A7: 띠가 떠 있는 동안 멈추기(✕)를 누르면 띠가 사라진다', async () => {
  app = await launch();
  await go(`${server.base}/auth`);
  await authShown('띠');
  await ui(`document.querySelector('#reload').click()`); // 불러오는 중이라 멈추기(✕)다
  await authGone('멈추면 띠 사라짐');
  expect(authHits()).toEqual([]);
});

test('A1: 느린 이동이 끝나기 전에 인증 페이지로 가도 띠가 뜬다(앞 이동이 끊기는 신호가 새 이동 기록을 지우지 않는다)', async () => {
  app = await launch();
  await go(`${server.base}/slow?ms=3000`);
  await waitFor(async () => server.hits.some((h) => h.startsWith('GET /slow')), '전제: 느린 이동이 시작됨');
  await go(`${server.base}/auth`);
  await authShown('띠');
  await cancel();
});

// 검증 2회차 FAIL 고침
/** 띠 폭을 좁혀(좁은 창과 같다) 경고·접두어·주소가 보이는지 잰다 */
const bandLook = (width: number) => ui<{ warn: boolean; prefix: boolean; hostWidth: number; hostInside: boolean }>(`(() => {
  const band = document.querySelector('#auth');
  band.style.right = 'auto';
  band.style.width = '${width}px';
  const b = band.getBoundingClientRect();
  const inside = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && el.scrollWidth <= el.clientWidth + 1; };
  const warn = band.querySelector('.warn');
  const prefix = band.querySelector('.prefix');
  const host = band.querySelector('.host');
  const hr = host.getBoundingClientRect();
  const out = { warn: !warn.hidden && inside(warn), prefix: !prefix.hidden && inside(prefix), hostWidth: hr.width, hostInside: hr.left >= b.left - 0.5 && hr.right <= b.right + 0.5 };
  band.style.width = ''; band.style.right = '';
  return out;
})()`);

test('표 5: 좁은 창에서도 경고는 잘리지 않고 주소 칸이 남는다(문구가 먼저 줄어든다)', async () => {
  app = await launch();
  const port = new URL(server.base).port;
  await go(`http://hr.company.com.${'a'.repeat(60)}.evil.localhost:${port}/auth`);
  await authShown('띠');
  for (const width of [1000, 700, 560]) {
    const look = await bandLook(width);
    expect(look.warn, `경고 ${width}px`).toBe(true);
    expect(look.hostInside, `주소 칸 ${width}px`).toBe(true);
    expect(look.hostWidth, `주소 칸 너비 ${width}px`).toBeGreaterThanOrEqual(90);
  }
  await cancel();
});

test('표 4·9: 인증 띠가 이미 기다리는 내 탭은 전체 화면에 들어가지 않는다', async () => {
  app = await launch({ hidden: false });
  await go(`${server.base}/a`);
  const h = await waitFor(async () => (await targets(app)).find((t) => t.url === `${server.base}/a`), '탭');
  await waitFor(() => page<boolean>(h.targetId, `document.readyState === 'complete'`), '다 열림');
  await page(h.targetId, `void (new Image().src = '/auth/img')`);
  await authShown('띠');
  await page(h.targetId, `document.documentElement.requestFullscreen().catch(() => undefined)`);
  await new Promise((r) => setTimeout(r, FULLSCREEN_SETTLE_MS));
  await waitFor(async () => { const s = await shown(app); return s.htmlFullscreen === undefined && (s.viewBounds?.y ?? 0) > 0 ? s : undefined; }, '전체 화면이 아님');
  expect((await authBand()).visible).toBe(true);
  await cancel();
});

test('검증 3회차 M1: 같은 인증을 함께 기다리는 하위 요청 셋은 띠 하나로 묻고, 한 번 로그인하면 모두 열린다', async () => {
  app = await launch();
  await go(`${server.base}/auth-sub?which=many`);
  await authShown('같은 인증 요구 띠');
  await waitFor(async () => [1, 2, 3].every((n) => server.hits.includes(`GET /auth/img?n=${n}`)), '전제: 세 요청이 모두 인증 없이 갔다');
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => authHits().filter((h) => h === 'AUTH ok /auth/img').length >= 3, '한 번 로그인으로 세 요청이 모두 열림');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
});

test('검증 3회차 M2: 기다리던 요청이 끊겨도 띠가 쌓이지 않고, 한 번 로그인하면 남은 요청이 열린다', async () => {
  app = await launch();
  await go(`${server.base}/auth-sub?which=abort`);
  await authShown('띠');
  await waitFor(async () => server.hits.includes('GET /auth/img?n=final'), '전제: 끊긴 요청들 뒤에 마지막 요청이 갔다');
  expect(['a1', 'a2', 'a3'].every((n) => server.hits.includes(`GET /auth/img?n=${n}`))).toBe(true); // 전제: 끊긴 요청들이 실제로 갔다
  await login(AUTH_USER, AUTH_PASSWORD);
  await waitFor(async () => authHits().includes('AUTH ok /auth/img'), '한 번 로그인으로 남은 요청이 열림');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect((await authBand()).visible).toBe(false);
});

// 검증 4회차 표 12(사람 결정 "막는다"): 사람이 답하지 않았는데 페이지 때문에 띠가 사라지거나 바뀌면, 치던 글자가 그 페이지나 새 띠로 가지 않는다
async function evilBand(then: 'stop' | 'again' | 'popup' | 'focus' | 'alert' | 'wait', options: { keepFollow?: boolean } = {}) {
  app = await launch({ hidden: false, ...options });
  const evilBase = server.base.replace('127.0.0.1', 'localhost'); // 나쁜 페이지는 다른 사이트
  await go(`${evilBase}/auth-evil?then=${then}`);
  await authShown('나쁜 페이지가 연 인증 이동의 띠');
  const tabContents = await waitFor(async () => (await targets(app)).find((t) => t.url.startsWith(`${evilBase}/auth-evil`)), '전제: 탭에 이전 문서(나쁜 페이지)가 남아 있다');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '전제: 아이디 칸에 커서');
  await ui(`(() => { document.querySelector('#auth-user').value = 'hr-user'; document.querySelector('#auth-password').focus(); document.querySelector('#auth-password').value = 'pw-7f'; })()`); // 비밀번호를 치는 중
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-password'`), '전제: 비밀번호 칸에 커서');
  return tabContents;
}

test('표 12: 비밀번호를 치는 중에 페이지가 띠를 없애도 포커스는 그 페이지로 가지 않는다', async () => {
  const evil = await evilBand('stop');
  await authGone('페이지가 이동을 멈춰 띠가 사라짐');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  const s = await shown(app);
  expect(s.focusedUi).toBe(true); // 사람 창 화면에 남는다(페이지로 가지 않는다)
  expect(await page<string>(evil.targetId, 'document.hasFocus() ? "focused" : "no"')).toBe('no');
});

test('표 12: 비밀번호를 치는 중에 페이지가 띠를 바꿔 다시 띄우면 새 띠의 칸에 커서를 자동으로 두지 않는다. 사람이 누르면 풀린다', async () => {
  await evilBand('again');
  await authGone('띠가 사라짐');
  await authShown('곧이어 새 띠');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect(await ui<string>(`document.activeElement?.id ?? ''`)).not.toMatch(/^auth-(user|password)$/);
  expect(await ui<string>(`document.querySelector('#auth-password').value`)).toBe(''); // 앞 띠에 친 값도 남지 않는다
  expect((await shown(app)).focusedUi).toBe(true);
  // 사람이 마우스로 누르고 답하면 다음 띠부터는 다시 자동으로 커서를 둔다
  await ui(`document.querySelector('#auth').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
  await cancel();
  await authGone('취소');
  await go(`${server.base}/auth?next=1`);
  await authShown('다음 띠');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '다시 아이디 칸에 커서');
});

// 검증 5회차 표 13(사람 결정 "원칙 하나로 막기"): 띠가 보이는 동안 키보드 포커스는 사람이 직접 옮길 때만 움직인다
const stillTyping = async () => {
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  const s = await shown(app);
  expect(s.view).toBe('human');
  expect(s.focusedUi).toBe(true);
  expect((await authBand()).visible).toBe(true);
  expect(await ui<string>(`document.activeElement?.id ?? ''`)).toBe('auth-password');
};

test('표 13: 띠에 치는 중에 에이전트가 움직여도 따라 보기로 화면·포커스가 넘어가지 않고, 답한 뒤에는 다시 따라간다', async () => {
  await evilBand('wait', { keepFollow: true });
  const agent = await agentPage();
  await agent.goto(`${server.base}/b`);
  await stillTyping();
  await cancel();
  await authGone('취소');
  await agent.goto(`${server.base}/c`);
  await waitFor(async () => (await shown(app)).view === 'session', '전제: 따라 보기는 켜져 있다(띠가 없으면 따라간다)');
});

test('표 13: 띠에 치는 중에 페이지가 새 탭을 띄우면 뒤쪽에 열리고 포커스는 띠에 남는다', async () => {
  await evilBand('popup');
  await waitFor(async () => (await targets(app)).some((t) => t.url.endsWith('/b')), '전제: 페이지가 새 탭을 실제로 띄웠다');
  await stillTyping();
  expect(await ui<number>(`document.querySelectorAll('#tabs .tab').length`)).toBe(2);
});

test('표 13: 띠에 치는 중에 페이지가 window.focus()로 포커스를 가져가려 해도 띠에 남는다', async () => {
  await evilBand('focus');
  const since = server.hits.length; // 띠가 뜬 뒤만 센다(나쁜 페이지를 처음 열 때 받는 포커스는 빼고, 마지막 검증)
  await waitFor(async () => server.hits.slice(since).includes('GET /evil-focus-call'), '전제: 띠가 뜬 뒤 페이지가 window.focus()를 부르기 시작했다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  await stillTyping();
  expect(server.hits.slice(since)).not.toContain('GET /evil-focused');
});

test('표 13: 틀린 비밀번호로 답해 다시 물을 때 이전 문서(다른 사이트)로 포커스가 가지 않는다', async () => {
  await evilBand('wait');
  const since = server.hits.length; // 띠가 뜬 뒤만 센다
  await login(AUTH_USER, 'wrong');
  await waitFor(async () => authHits().includes('AUTH bad /auth'), '전제: 틀린 값이 서버에 갔다');
  await authShown('다시 묻기');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect(server.hits.slice(since)).not.toContain('GET /evil-focused');
  expect((await shown(app)).focusedUi).toBe(true);
});

test('표 13: 띠에 치는 중에 사람이 다른 탭에 갔다 돌아오면(키보드·명령) 아이디 칸에 다시 커서가 온다', async () => {
  await evilBand('wait');
  await ui(`document.querySelector('#new-tab').click()`); // 마우스 누름(pointerdown) 없이 명령으로
  await authGone('새 탭에서는 숨음');
  await ui(`document.querySelectorAll('#tabs .tab')[0].click()`);
  await authShown('돌아오면 다시 보임');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '아이디 칸에 커서');
});

// 검증 6회차 뒤 사람 결정: 표 13 원칙에서 빠진 길
test('표 13: 띠에 치는 중에 페이지가 그 탭을 닫아 옆 탭의 다른 사이트 띠가 보여도 칸에 커서를 자동으로 두지 않는다', async () => {
  app = await launch({ hidden: false });
  const evilBase = server.base.replace('127.0.0.1', 'localhost');
  const intranetHost = new URL(server.base).host;
  await go(`${evilBase}/auth-opener`);
  await waitFor(async () => { const b = await authBand(); return b.visible && b.host === intranetHost ? b : undefined; }, '전제: 팝업 탭에 사내 띠');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'auth-user'`), '전제: 아이디 칸에 커서');
  await ui(`(() => { document.querySelector('#auth-user').value = 'hr-user'; document.querySelector('#auth-password').focus(); document.querySelector('#auth-password').value = 'pw-7f'; })()`);
  await waitFor(async () => server.hits.includes('GET /auth/img?n=opener'), '전제: 나쁜 페이지도 자기 사이트 인증을 기다린다');
  await waitFor(async () => { const b = await authBand(); return b.visible && b.host !== intranetHost ? b : undefined; }, '전제: 팝업이 닫혀 옆 탭의 다른 사이트 띠가 보임', 10_000);
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  expect(await ui<string>(`document.activeElement?.id ?? ''`)).not.toMatch(/^auth-(user|password)$/);
  expect((await shown(app)).focusedUi).toBe(true);
});

test('표 13: 띠에 치는 중에 에이전트가 승인을 요청해도 따라 보기로 화면이 넘어가지 않는다', async () => {
  await evilBand('wait', { keepFollow: true });
  const agent = await agentPage();
  await agent.goto(`${server.base}/form`);
  await waitFor(async () => (await shown(app)).view === 'human' ? true : undefined, '띠가 있어 페이지 이동으로는 옮기지 않음');
  await agent.evaluate(() => setTimeout(() => (document.querySelector('#submit') as HTMLButtonElement).click(), 0));
  await waitFor(async () => { const l = await approvals(app); return l.length ? l : undefined; }, '전제: 승인 요청이 생겼다');
  await stillTyping();
});

test('표 13: 띠에 치는 중에 이전 문서가 alert을 띄워도 포커스가 띠에 남는다', async () => {
  await evilBand('alert');
  await waitFor(async () => server.hits.includes('GET /evil-alert-open'), '전제: 이전 문서가 alert을 불렀다');
  await new Promise((r) => setTimeout(r, NO_BAND_WAIT_MS));
  await stillTyping();
});
