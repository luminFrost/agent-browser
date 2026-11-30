// 작업 20261130-embedded-reverify V2: 보이지 않는 세션 탭이 포커스를 가져가도, 사람이 실제 키보드로 친 글자는 사람 쪽에 간다(ADR-0009 3-1)
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { launch, createSession, humanUi, evaluate, targets, waitFor, CdpClient, type SessionInfo } from '../e2e/helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

let server: TestServer;
let app: RunningApp;
const clients: CdpClient[] = [];
test.beforeEach(async () => { server = await startTestServer(); app = await launch({ hidden: false }); });
test.afterEach(async () => { for (const c of clients.splice(0)) c.close(); await app?.stop(); await server.close(); });

const osa = (script: string) => execFileSync('osascript', ['-e', script], { encoding: 'utf8' }).trim();
/** 실제 OS 키 입력. 권한이 없으면 무엇을 해야 하는지 알려 주고 실패한다 */
const typeKeys = (s: string) => {
  try { osa(`tell application "System Events" to keystroke "${s}"`); } catch (e) {
    throw new Error(`실제 키 입력을 보내지 못했다: macOS가 이 시험을 돌리는 앱(터미널, Orca에서는 "Orca Agents")에 키보드를 대신 누를 권한("손쉬운 사용")을 주지 않았다.\n` +
      `시스템 설정 → 개인정보 보호 및 보안 → 기기 제어 및 데이터 접근(macOS 26 이전 이름 "손쉬운 사용")에서 그 앱을 켠다(목록에 없으면 + 로 더한다). 켠 뒤 그 앱을 다시 열고 \`npx playwright test -c playwright.realkeys.config.ts\`를 다시 돌린다.\n원래 오류: ${String(e)}`, { cause: e });
  }
};
const frontPid = () => Number(osa('tell application "System Events" to get unix id of first process whose frontmost is true'));
const bringAppFront = (pid: number) => osa(`tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`);

const humanTab = async () => waitFor(async () => (await targets(app)).find((t) => t.type === 'page' && t.url.startsWith(server.base)), '사람 탭');
const value = async (targetId: string, sel: string) => evaluate<string>(app, targetId, `document.querySelector(${JSON.stringify(sel)}).value`);
/** 세션의 첫 탭에 붙어 입력칸 페이지로 이동하고 bringToFront로 포커스를 가져간다(에이전트 흉내) */
const agentGrabsFocus = async (s: SessionInfo) => {
  const [first] = (await (await fetch(s.browserUrl + 'json/list')).json()) as { id: string }[];
  const c = await CdpClient.connect(`ws://${new URL(s.browserUrl).host}${new URL(s.browserUrl).pathname}devtools/page/${first.id}`);
  clients.push(c);
  await c.send('Page.enable');
  await c.send('Page.navigate', { url: `${server.base}/input` });
  await new Promise((r) => setTimeout(r, 800));
  await c.send('Runtime.evaluate', { expression: `document.getElementById('i').focus()` });
  await c.send('Page.bringToFront');
  await new Promise((r) => setTimeout(r, 500));
  return first.id;
};

test('K1: 사람이 내 탭 입력칸에 쓰던 중 보이지 않는 세션이 포커스를 가져가도, 실제로 친 글자는 내 탭 입력칸에 들어가고 세션 탭에는 안 들어간다', async () => {
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `window.humanApi.command({ cmd: 'navigate', input: ${JSON.stringify(`${server.base}/widgets`)} })`);
  const mine = await humanTab();
  await waitFor(async () => (await evaluate<boolean>(app, mine.targetId, `!!document.getElementById('name')`)), '내 탭 입력칸');
  bringAppFront(app.browserPid);
  await waitFor(async () => frontPid() === app.browserPid, '앱이 앞에');
  await evaluate(app, mine.targetId, `document.getElementById('name').focus()`);
  const a = await createSession(app);
  const agentTab = await agentGrabsFocus(a);
  typeKeys('abc');
  await new Promise((r) => setTimeout(r, 500));
  expect(await value(mine.targetId, '#name')).toBe('abc');
  const agentValue = await evaluate<string>(app, agentTab, `document.getElementById('i').value`);
  expect(agentValue).toBe('');
});

test('K2: 사람이 주소창에 쓰던 중 보이지 않는 세션이 포커스를 가져가도, 실제로 친 글자는 주소창에 들어가고 세션 탭에는 안 들어간다', async () => {
  const ui = await humanUi(app);
  bringAppFront(app.browserPid);
  await waitFor(async () => frontPid() === app.browserPid, '앱이 앞에');
  await evaluate(app, ui.targetId, `(() => { const a = document.querySelector('#address'); a.focus(); a.value = ''; })()`);
  const a = await createSession(app);
  const agentTab = await agentGrabsFocus(a);
  typeKeys('xyz');
  await new Promise((r) => setTimeout(r, 500));
  expect(await value(ui.targetId, '#address')).toBe('xyz');
  expect(await evaluate<string>(app, agentTab, `document.getElementById('i').value`)).toBe('');
});

test('K3: 다른 앱을 쓰는 중 세션이 생기고 이동해도 앱 창이 OS 앞으로 오지 않는다(bringToFront 없이)', async () => {
  osa('tell application "Finder" to activate');
  await waitFor(async () => frontPid() !== app.browserPid, '다른 앱이 앞에');
  const other = frontPid();
  const a = await createSession(app);
  const [first] = (await (await fetch(a.browserUrl + 'json/list')).json()) as { id: string }[];
  const c = await CdpClient.connect(`ws://${new URL(a.browserUrl).host}${new URL(a.browserUrl).pathname}devtools/page/${first.id}`);
  clients.push(c);
  await c.send('Page.navigate', { url: `${server.base}/input` });
  await new Promise((r) => setTimeout(r, 1_000));
  expect(frontPid()).toBe(other);
});
