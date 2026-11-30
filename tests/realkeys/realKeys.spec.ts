// 작업 20261130-embedded-reverify V2: 보이지 않는 세션 탭이 포커스를 가져가도, 사람이 실제 키보드로 친 글자는 사람 쪽에 간다(ADR-0009 3-1)
// 실제 OS 키 입력(osascript)을 보낸다. 실행: `npm run test:realkeys`
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { launch, createSession, humanUi, evaluate, shown, targets, waitFor, CdpClient, type SessionInfo } from '../e2e/helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

let server: TestServer;
let app: RunningApp;
const clients: CdpClient[] = [];
test.beforeEach(async () => { server = await startTestServer(); app = await launch({ hidden: false }); });
test.afterEach(async () => { for (const c of clients.splice(0)) c.close(); await app?.stop(); await server.close(); });

const osa = (script: string) => execFileSync('osascript', ['-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** macOS가 키보드 대신 누르기를 거부할 때 내는 오류 표시(1002: 키스트로크 허용 안 됨, -1719·-25211: 보조 접근 허용 안 됨) */
const PERMISSION_ERRORS = ['(1002)', '-1719', '-25211', '허용되지 않습니다', 'not allowed'];
/** 실제 OS 키 입력. 권한 거부면 무엇을 해야 하는지 알려 주고, 그 밖의 오류는 원래 오류 그대로 실패한다 */
const typeKeys = (s: string) => {
  const quoted = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  try { osa(`tell application "System Events" to keystroke "${quoted}"`); } catch (e) {
    const text = `${String(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`;
    if (!PERMISSION_ERRORS.some((m) => text.includes(m))) throw e;
    throw new Error('실제 키 입력을 보내지 못했다: macOS가 이 시험을 돌리는 앱(터미널, Orca에서는 "Orca Agents")에 키보드를 대신 누를 권한을 주지 않았다.\n' +
      '시스템 설정 → 개인정보 보호 및 보안 → 기기 제어 및 데이터 접근(macOS 26까지의 이름은 "손쉬운 사용")에서 그 앱을 켠다(목록에 없으면 + 로 더한다). 켠 뒤 `npm run test:realkeys`를 다시 돌린다.\n' +
      `원래 오류: ${text}`, { cause: e });
  }
};
const frontPid = () => Number(osa('tell application "System Events" to get unix id of first process whose frontmost is true'));
const bringAppFront = async () => {
  osa(`tell application "System Events" to set frontmost of (first process whose unix id is ${app.browserPid}) to true`);
  await waitFor(async () => frontPid() === app.browserPid, '앱이 앞에');
};
const otherAppFront = async () => {
  osa('tell application "Finder" to activate');
  await waitFor(async () => frontPid() !== app.browserPid, '다른 앱이 앞에');
};

/** 세션 첫 탭의 페이지 CDP 연결 */
const pageClient = async (s: SessionInfo) => {
  const [first] = (await (await fetch(s.browserUrl + 'json/list')).json()) as { id: string }[];
  const c = await CdpClient.connect(`ws://${new URL(s.browserUrl).host}${new URL(s.browserUrl).pathname}devtools/page/${first.id}`);
  clients.push(c);
  return { c, targetId: first.id };
};
const evalIn = async (c: CdpClient, expression: string) => (await c.send('Runtime.evaluate', { expression, returnByValue: true })).result as { value?: unknown };
/**
 * 에이전트 흉내: 입력칸 페이지로 이동해 입력칸에 포커스를 두고 bringToFront를 부른다.
 * 세션 탭이 실제로 포커스를 받았는지(offscreenFocusCount 늘어남)를 확인한다 — 안 받았으면 이 시험은 아무것도 보지 않은 것이다
 */
const agentGrabsFocus = async (s: SessionInfo) => {
  const before = (await shown(app)).offscreenFocusCount;
  const { c, targetId } = await pageClient(s);
  await c.send('Page.navigate', { url: `${server.base}/input` });
  await waitFor(async () => (await evalIn(c, `document.readyState === 'complete' && !!document.getElementById('i')`)).value === true, '세션 탭 입력칸 페이지');
  await evalIn(c, `document.getElementById('i').focus()`);
  await c.send('Page.bringToFront');
  await waitFor(async () => (await shown(app)).offscreenFocusCount > before, '보이지 않는 세션 탭이 포커스를 받음');
  return targetId;
};
const agentValue = (targetId: string) => evaluate<string>(app, targetId, `document.getElementById('i').value`);

test('K1: 사람이 내 탭 입력칸에 쓰던 중 보이지 않는 세션이 포커스를 가져가도, 실제로 친 글자는 내 탭 입력칸에 들어가고 세션 탭에는 안 들어간다', async () => {
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `window.humanApi.command({ cmd: 'navigate', input: ${JSON.stringify(`${server.base}/widgets`)} })`);
  const mine = await waitFor(async () => (await targets(app)).find((t) => t.type === 'page' && t.url === `${server.base}/widgets`), '내 탭');
  await waitFor(async () => evaluate<boolean>(app, mine.targetId, `document.readyState === 'complete' && !!document.getElementById('name')`), '내 탭 입력칸');
  await bringAppFront();
  await evaluate(app, mine.targetId, `document.getElementById('name').focus()`);
  const agentTab = await agentGrabsFocus(await createSession(app));
  await waitFor(async () => (await shown(app)).focusedSession === null, '포커스가 사람 쪽으로 돌아옴');
  typeKeys('abc');
  await waitFor(async () => (await evaluate<string>(app, mine.targetId, `document.getElementById('name').value`)) === 'abc', '내 탭 입력칸에 abc');
  expect(await agentValue(agentTab)).toBe('');
});

test('K2: 사람이 주소창에 쓰던 중 보이지 않는 세션이 포커스를 가져가도, 실제로 친 글자는 주소창에 들어가고 세션 탭에는 안 들어간다', async () => {
  const ui = await humanUi(app);
  await bringAppFront();
  await evaluate(app, ui.targetId, `(() => { const a = document.querySelector('#address'); a.focus(); a.value = ''; })()`);
  const agentTab = await agentGrabsFocus(await createSession(app));
  await waitFor(async () => (await shown(app)).focusedSession === null, '포커스가 사람 쪽으로 돌아옴');
  typeKeys('xyz');
  await waitFor(async () => (await evaluate<string>(app, ui.targetId, `document.querySelector('#address').value`)) === 'xyz', '주소창에 xyz');
  expect(await agentValue(agentTab)).toBe('');
});

test('K3: 다른 앱을 쓰는 중 세션이 생기고 이동해도 앱 창이 OS 앞으로 오지 않는다(bringToFront 없이)', async () => {
  await otherAppFront();
  const other = frontPid();
  const { c } = await pageClient(await createSession(app));
  await c.send('Page.navigate', { url: `${server.base}/input` });
  await waitFor(async () => (await evalIn(c, `document.readyState === 'complete'`)).value === true, '세션 탭 이동');
  expect(frontPid()).toBe(other);
});

test('K4: 다른 앱을 쓰는 중 보이지 않는 세션이 bringToFront로 포커스를 가져가도 앱 창을 끌어오지 않고, 사람이 앱으로 돌아와 친 글자는 주소창에 들어간다(ADR-0009 3-1 미뤘다 돌림)', async () => {
  const ui = await humanUi(app);
  await bringAppFront();
  await evaluate(app, ui.targetId, `(() => { const a = document.querySelector('#address'); a.focus(); a.value = ''; })()`);
  await otherAppFront();
  const other = frontPid();
  const agentTab = await agentGrabsFocus(await createSession(app)); // 세션 탭이 실제로 포커스를 받았다
  expect(frontPid()).toBe(other); // 앞에 없던 창을 끌어오지 않았다
  expect((await shown(app)).windowFocused).toBe(false);
  await bringAppFront(); // 사람이 앱으로 돌아온다
  await waitFor(async () => (await shown(app)).focusedSession === null, '돌아오면 포커스가 사람 쪽');
  typeKeys('qq');
  await waitFor(async () => (await evaluate<string>(app, ui.targetId, `document.querySelector('#address').value`)) === 'qq', '주소창에 qq');
  expect(await agentValue(agentTab)).toBe('');
});
