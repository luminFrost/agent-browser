// 작업 20261202-shortcuts K1~K5·K7·K8: 단축키 정리(docs/spec-shortcuts.md).
// 메뉴 단축키(accelerator) 값은 단위 시험(appMenu.test.ts)이 본다. 여기서는 메뉴 항목·입력이 하는 일을 본다.
// clickMenu는 메뉴 항목을 직접 누르는 길이다(OS 키 입력 길은 사람이 확인한다, I-019).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { launch, humanUi, evaluate, targets, waitFor, createSession, shown } from './helpers';
import type { RunningApp } from '../../src/launcher/app';

let app: RunningApp | undefined;
let server: Server;
let base: string;
/** 받은 요청: 경로와 cache-control 헤더 */
let hits: { path: string; cacheControl: string }[];
/** 끝내지 않은 응답(로딩 중 상태를 만든다) */
let hanging: ServerResponse[];
const saved = { ...process.env };
/** 물었다면 꺼지지 않는다: 이 시간 안에 끝나야 "묻지 않았다" */
const EXIT_TIMEOUT_MS = 20_000;
/** 취소 응답 뒤 앱이 그대로인지 보기 전에 기다리는 시간 */
const AFTER_CANCEL_MS = 500;

test.beforeEach(async () => {
  hits = []; hanging = [];
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    hits.push({ path: req.url ?? '', cacheControl: String(req.headers['cache-control'] ?? '') });
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/slow') { res.write('<title>slow</title><p>loading'); hanging.push(res); return; }
    if (req.url === '/cached') { res.setHeader('cache-control', 'max-age=3600'); return res.end('<title>cached</title><p>cached'); }
    const n = req.url?.slice(1) || 'home';
    res.end(`<title>${n}</title><p id="p">${n}</p><script>window.keys = []; addEventListener('keydown', (e) => keys.push(e.key));</script>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  for (const r of hanging) r.destroy();
  await app?.stop().catch(() => undefined); app = undefined;
  process.env = { ...saved };
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const ui = async <T>(expr: string) => evaluate<T>(app!, (await humanUi(app!)).targetId, expr);
const menu = (id: string) => app!.request({ type: 'clickMenu', id }, 'done');
const go = async (path: string) => {
  await ui(`(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(base + path)}; i.form.requestSubmit(); })()`);
};
const loading = () => ui<boolean>(`!document.querySelector('#loading').hidden`);
const reloadButton = () => ui<{ text: string; title: string }>(`(() => { const b = document.querySelector('#reload'); return { text: b.textContent, title: b.title }; })()`);
/** 지금 보이는 내 탭의 주소(주소창 값. 내 탭은 shownTab 진단에 targetId가 없다) */
const shownUrl = () => ui<string>(`document.querySelector('#address').value`);
const exitsWithin = (p: Promise<unknown>, what: string) =>
  Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what)), EXIT_TIMEOUT_MS))]);

test('K1: ⇧⌘R 메뉴는 캐시를 무시하고 다시 불러오고 녹화는 시작되지 않는다', async () => {
  app = await launch();
  await go('/cached');
  await waitFor(async () => (await shownUrl()) === `${base}/cached`, '페이지');
  const before = hits.filter((h) => h.path === '/cached').length;
  await menu('hard-reload');
  await waitFor(async () => hits.filter((h) => h.path === '/cached').length > before, '다시 받음');
  expect(hits.filter((h) => h.path === '/cached').at(-1)?.cacheControl).toMatch(/no-cache/);
  expect((await app.request({ type: 'menuItem', id: 'record' }, 'menuItem')).label).toBe('녹화 시작');
});

test('K2: 로딩 중에는 새로고침 버튼이 멈추기(✕)가 되고, 누르거나 ⌘. 메뉴나 페이지 Esc로 로딩이 멈춘다', async () => {
  app = await launch({ hidden: false }); // 사람 키 입력 길(경계 시험과 같은 조건)
  for (const how of ['button', 'menu', 'escape'] as const) {
    await go('/slow');
    await waitFor(async () => (await loading()) || undefined, `로딩 중(${how})`);
    expect(await reloadButton()).toEqual({ text: '✕', title: '멈추기 (Esc)' }); // 전제: 로딩 중 버튼
    if (how === 'button') await ui(`document.querySelector('#reload').click()`);
    if (how === 'menu') await menu('stop');
    if (how === 'escape') await app.request({ type: 'humanKey', key: 'Escape', target: 'tab' }, 'done');
    await waitFor(async () => !(await loading()), `멈춤(${how})`, 5000);
    expect(await reloadButton()).toEqual({ text: '↻', title: '새로고침 (⌘R)' });
  }
});

test('K2: 로딩 중 키보드 포커스가 페이지가 아니라 사람 창 화면에 있어도 Esc로 로딩이 멈춘다', async () => {
  app = await launch({ hidden: false });
  await go('/slow');
  await waitFor(async () => (await loading()) || undefined, '로딩 중');
  // 주소창으로 페이지를 열면 포커스는 곧 페이지로 옮겨 간다(그때의 Esc는 위 시험이 본다). 페이지가 열린 뒤 ⌘L로 되찾은 상태를 만든다
  await waitFor(async () => (await targets(app!)).some((t) => t.type === 'page' && t.url === `${base}/slow` && t.title === 'slow'), '페이지가 열림');
  await menu('focus-address');
  await waitFor(async () => (await shown(app!)).focusedUi, '⌘L로 포커스가 사람 창 화면에 옴');
  await waitFor(() => ui<boolean>(`document.activeElement?.id === 'address'`), '주소창에 커서');
  await ui(`document.querySelector('#address').blur()`); // 주소창 안의 Esc는 쓰던 글을 되돌리는 일이다(K3)
  expect([await loading(), (await shown(app)).focusedUi], '전제: 로딩 중이고 포커스가 사람 창 화면에 있음').toEqual([true, true]);
  await app.request({ type: 'humanKey', key: 'Escape', target: 'ui' }, 'done');
  await waitFor(async () => !(await loading()), 'UI 포커스에서 Esc로 멈춤', 5000);
});

test('K2 경계: 로딩이 끝난 페이지의 Esc는 페이지에 그대로 간다', async () => {
  // 숨긴 창은 페이지에 키 입력을 넘기지 않는다(입력 시험과 같이 창을 띄운다, inputLock.spec)
  app = await launch({ hidden: false });
  await go('/done');
  const t = await waitFor(async () => (await targets(app!)).find((x) => x.url === `${base}/done`), '페이지');
  await waitFor(async () => !(await loading()), '로딩 끝');
  await app.request({ type: 'humanKey', key: 'Escape', target: 'tab' }, 'done');
  await waitFor(async () => (await evaluate<string[]>(app!, t.targetId, 'window.keys')).includes('Escape'), '페이지가 Esc를 받음');
});

test('K3: 주소창에 쓰다 Esc를 누르면 지금 주소로 돌아가고 포커스가 풀린다', async () => {
  app = await launch();
  await go('/a');
  await waitFor(async () => (await shownUrl()) === `${base}/a`, '페이지');
  const r = await ui<{ value: string; focused: boolean }>(`(() => {
    const i = document.querySelector('#address'); i.focus(); i.value = 'typing something';
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return { value: i.value, focused: document.activeElement === i };
  })()`);
  expect(r).toEqual({ value: `${base}/a`, focused: false });
});

test('K4: ⌘⌥→·← 와 ⇧⌘]·[ 메뉴로 다음·이전 탭으로 간다', async () => {
  app = await launch();
  await go('/t1');
  await waitFor(async () => (await shownUrl()) === `${base}/t1`, '첫 탭');
  await menu('new-tab');
  await go('/t2');
  await waitFor(async () => (await shownUrl()) === `${base}/t2`, '둘째 탭');
  for (const [id, url] of [['prev-tab-arrow', '/t1'], ['next-tab-arrow', '/t2'], ['prev-tab-bracket', '/t1'], ['next-tab-bracket', '/t2']] as const) {
    await menu(id);
    await waitFor(async () => (await shownUrl()) === base + url, `${id} → ${url}`);
  }
});

test('K5: 인쇄 메뉴는 지금 보이는 탭(내 탭, 보는 세션 탭)에 인쇄를 부르고 사람 창 화면은 인쇄하지 않는다', async () => {
  process.env.AGENT_BROWSER_TEST_PRINT = 'record';
  app = await launch();
  await go('/p');
  await waitFor(async () => (await shownUrl()) === `${base}/p`, '페이지');
  await menu('print');
  expect((await app.request({ type: 'printState' }, 'printState')).printed).toEqual(['human']);
  const s = await createSession(app);
  await ui(`window.humanApi.command({ cmd: 'view', sessionId: ${JSON.stringify(s.id)} })`);
  await waitFor(async () => (await app!.request({ type: 'shownTab' }, 'shownTab')).view === 'session', '세션 보기');
  await menu('print');
  expect((await app.request({ type: 'printState' }, 'printState')).printed).toEqual(['human', 'session']);
});

test('K7: 세션이 있으면 사람이 끌 때(메뉴·창 닫기) 묻고, 취소하면 그대로, 끄기면 꺼진다', async () => {
  // 시험은 확인 창 대신 시험용 응답을 쓴다(묶은 앱은 이 값을 읽지 않는다)
  process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'cancel';
  app = await launch();
  await createSession(app);
  for (const via of ['menu', 'window'] as const) {
    const before = (await app.request({ type: 'quitPrompts' }, 'quitPrompts')).count;
    await app.request({ type: 'humanQuit', via }, 'done');
    await new Promise((r) => setTimeout(r, AFTER_CANCEL_MS));
    expect((await app.request({ type: 'quitPrompts' }, 'quitPrompts')).count, `${via}: 물음`).toBe(before + 1);
    expect((await app.request({ type: 'listWindows' }, 'windows')).windows.length, `${via}: 취소 뒤 창이 그대로`).toBe(1);
  }
  expect((await app.request({ type: 'quitPrompts' }, 'quitPrompts')).text).toContain('세션 1개');
  await app.stop(); app = undefined;

  process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'quit';
  app = await launch();
  await createSession(app);
  const exited = app.exited;
  await app.request({ type: 'humanQuit', via: 'menu' }, 'done').catch(() => undefined);
  await exitsWithin(exited, '끄기를 골랐는데 꺼지지 않음');
  app = undefined;
});

test('K7: 세션이 없으면 묻지 않고, 런처 종료(Claude Code 쪽 끄기)는 세션이 있어도 묻지 않는다', async () => {
  process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'cancel'; // 물으면 취소되어 꺼지지 않으므로 시간 초과로 실패한다
  app = await launch();
  let exited = app.exited;
  await app.request({ type: 'humanQuit', via: 'menu' }, 'done').catch(() => undefined);
  await exitsWithin(exited, '세션이 없는데 꺼지지 않음');
  app = await launch();
  await createSession(app);
  exited = app.exited;
  await exitsWithin(app.stop(), '런처 종료가 막힘');
  await exited;
  app = undefined;
});

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  test(`K7: 브라우저가 종료 신호(${signal}, 터미널 Ctrl+C·닫기)를 받으면 세션이 있어도 묻지 않고 꺼진다`, async () => {
    process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'cancel'; // 물으면 취소되어 꺼지지 않는다
    app = await launch();
    await createSession(app);
    const exited = app.exited;
    process.kill(app.browserPid, signal);
    await exitsWithin(exited, `${signal}에 꺼지지 않음`);
    app = undefined;
  });
}

test('K8: 뒤로·앞으로·새로고침·새 탭 버튼 풍선 도움말에 단축키가 있다', async () => {
  app = await launch();
  const titles = await ui<Record<string, string>>(`Object.fromEntries(['back', 'forward', 'reload', 'new-tab'].map((id) => [id, document.getElementById(id).title]))`);
  expect(titles).toEqual({ back: '뒤로 (⌘[)', forward: '앞으로 (⌘])', reload: '새로고침 (⌘R)', 'new-tab': '새 탭 (⌘T)' });
});
