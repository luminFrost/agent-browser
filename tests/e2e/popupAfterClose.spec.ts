// 작업 20261208-popup-after-close: 창이 닫혀 사라진 뒤 탭 페이지가 팝업을 열어도 메인 프로세스 예외(오류 창)가 나지 않는다.
// 오류 창이 뜨면 앱이 그 창에 막혀 끝나지 못한다(2026-12-08 사람 화면에 몇 시간 떠 있던 것). 그래서 "제때 끝나는가"로 본다
import { test, expect, chromium } from '@playwright/test';
import { launch, createSession, targets, waitFor } from './helpers';
import { startTestServer } from '../fixtures/server';

test('C1: 에이전트 탭이 팝업을 계속 여는 중에 앱을 끄면(창이 먼저 사라짐) 예외 없이 제때 끝난다', async () => {
  const server = await startTestServer();
  const app = await launch();
  try {
    const a = await createSession(app);
    const browser = await chromium.connectOverCDP(a.browserUrl);
    const page = browser.contexts()[0].pages()[0];
    await page.goto(`${server.base}/a`);
    // 팝업을 쉬지 않고 연다(창이 닫히는 사이에도 열리게)
    await page.evaluate(() => { setInterval(() => { window.open('about:blank'); }, 2); });
    await new Promise((r) => setTimeout(r, 300));
    expect(browser.contexts()[0].pages().length, '전제: 팝업이 실제로 열리고 있다').toBeGreaterThan(1);
    const ended = await Promise.race([app.stop().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 15_000))]);
    await browser.close().catch(() => undefined);
    // 실패해도 오류 창에 막힌 앱을 남기지 않는다
    if (!ended) { try { process.kill(app.browserPid, 'SIGKILL'); } catch { /* 이미 끝남 */ } }
    expect(ended, '앱이 15초 안에 끝난다(오류 창에 막히지 않는다)').toBe(true);
  } finally {
    await server.close();
  }
});

test('C1: 팝업을 계속 여는 세션을 멈추면, 닫힌 그 세션 묶음에 팝업 탭이 남지 않는다', async () => {
  const server = await startTestServer();
  const app = await launch();
  try {
    const a = await createSession(app);
    const browser = await chromium.connectOverCDP(a.browserUrl);
    const page = browser.contexts()[0].pages()[0];
    await page.goto(`${server.base}/a`);
    const popupUrl = `${server.base}/b?popup`;
    await page.evaluate((u) => { setInterval(() => { window.open(u); }, 2); }, popupUrl);
    await waitFor(async () => (await targets(app)).some((t) => t.url === popupUrl), '전제: 팝업이 실제로 열리고 있다');
    await app.stopSession(a.id);
    await browser.close().catch(() => undefined);
    await waitFor(async () => !(await targets(app)).some((t) => t.url === popupUrl), '멈춘 세션의 팝업 탭이 모두 닫힘', 8000);
    await new Promise((r) => setTimeout(r, 1000));
    expect((await targets(app)).filter((t) => t.url === popupUrl), '그 뒤에도 다시 생기지 않는다').toEqual([]);
  } finally {
    await app.stop();
    await server.close();
  }
});
