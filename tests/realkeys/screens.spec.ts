// 작업 20261130-embedded-reverify V3: 상태별 화면(내 탭 / 세션 보기 / 세션에 탭 없음 / 세션 없음)을 찍는다.
// OS 화면 캡처는 "화면 기록" 권한이 있어야 해서, 앱이 그린 화면을 CDP로 찍는다: 창 UI(패널·주소창) 한 장 + 왼쪽에 보이는 탭 한 장
import { test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, createSession, humanUi, evaluate, shown, targets, waitFor, CdpClient } from '../e2e/helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

// 기본은 test-results 아래에 찍는다(커밋된 증거를 덮어쓰지 않게). 증거를 다시 찍을 때만 `npm run screens:embedded`가 AB_SCREENS_OUT으로 증거 폴더를 준다
const OUT = process.env.AB_SCREENS_OUT ?? join(__dirname, '..', '..', 'test-results', 'screens-embedded');
let server: TestServer;
let app: RunningApp;
test.beforeEach(async () => { server = await startTestServer(); app = await launch({ hidden: false }); mkdirSync(OUT, { recursive: true }); });
test.afterEach(async () => { await app?.stop(); await server.close(); });

const shot = async (targetId: string, file: string) => {
  const { sessionId } = await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    const r = await app.rawCdp.send('Page.captureScreenshot', { format: 'png' }, sessionId as string);
    writeFileSync(join(OUT, file), Buffer.from(r.data as string, 'base64'));
  } finally { await app.rawCdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined); }
};
const ui = async <T>(expr: string) => evaluate<T>(app, (await humanUi(app)).targetId, expr);
const settle = () => new Promise((r) => setTimeout(r, 600));

test('S1: 상태별 화면 4가지', async () => {
  const uiId = (await humanUi(app)).targetId;
  // 1) 세션 없음 + 내 탭
  await ui(`window.humanApi.command({ cmd: 'navigate', input: ${JSON.stringify(`${server.base}/a`)} })`);
  await waitFor(async () => (await ui<string>(`document.querySelector('#address').value`)) === `${server.base}/a`, '내 탭 이동');
  await settle();
  await shot(uiId, '1-세션-없음-창UI.png');
  const mineA = await waitFor(async () => (await targets(app)).find((t) => t.type === 'page' && t.url === `${server.base}/a`), '내 탭');
  await shot(mineA.targetId, '1-세션-없음-왼쪽탭(내 탭).png');
  // 2) 세션 A를 보는 중
  const a = await createSession(app);
  const [first] = (await (await fetch(a.browserUrl + 'json/list')).json()) as { id: string }[];
  const c = await CdpClient.connect(`ws://${new URL(a.browserUrl).host}${new URL(a.browserUrl).pathname}devtools/page/${first.id}`);
  try {
    await c.send('Page.navigate', { url: `${server.base}/b` });
    await waitFor(async () => ui<boolean>(`!!document.querySelector('#sessions .session[data-session-id="${a.id}"] .view')`), '패널에 A');
    await ui(`document.querySelector('#sessions .session[data-session-id="${a.id}"] .view').click()`);
    await waitFor(async () => (await shown(app)).sessionId === a.id, 'A를 보임');
    await settle();
    await shot(uiId, '2-세션-보기-창UI.png');
    await shot(first.id, '2-세션-보기-왼쪽탭.png');
    // 3) 보는 세션의 탭이 모두 닫힘
    const browser = await CdpClient.connect(((await (await fetch(a.browserUrl + 'json/version')).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl);
    try { await browser.send('Target.closeTarget', { targetId: first.id }); } finally { browser.close(); }
    await waitFor(async () => !!(await ui<string | null>(`document.querySelector('#view-empty:not([hidden])')?.textContent ?? null`)), '탭 없음 문구');
    await settle();
    await shot(uiId, '3-세션에-탭-없음-창UI.png');
  } finally { c.close(); }
  // 4) 내 탭으로 돌아옴(세션은 그대로)
  await ui(`document.querySelector('#viewing .back-to-own').click()`);
  await waitFor(async () => (await shown(app)).view === 'human', '내 탭으로');
  await settle();
  await shot(uiId, '4-내-탭-창UI.png');
  await shot(mineA.targetId, '4-내-탭-왼쪽탭.png');
});
