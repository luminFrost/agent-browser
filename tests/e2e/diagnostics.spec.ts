// 카드 20261130-flaky-e2e-fix: "사람 창 UI" 기다림이 시간을 넘으면 원인을 실패 글에 남긴다
import { test, expect } from '@playwright/test';
import { launch, humanUi, evaluate, waitFor } from './helpers';
import type { RunningApp } from '../../src/launcher/app';

let app: RunningApp | undefined;
// 브라우저가 실제로 출력을 내게 한다(Chromium 기록을 stderr로). 실패 글에 그 끝이 들어가는지 본다(검증 1회차: 이름표만 보던 빈틈)
test.beforeEach(() => { process.env.ELECTRON_ENABLE_LOGGING = '1'; });
test.afterEach(async () => { delete process.env.ELECTRON_ENABLE_LOGGING; await app?.stop().catch(() => undefined); app = undefined; });
/** "런처 출력 끝:" 뒤의 글이 비어 있지 않다 */
const outputTail = (msg: string) => msg.split('런처 출력 끝:\n')[1] ?? '';

const failure = async (a: RunningApp) => humanUi(a, 1_000).then(() => 'no error', (e: unknown) => String(e));

test('D1: 브라우저가 살아 있는데 UI가 준비되지 않으면, 대상 목록과 "살아 있음"과 런처 출력 끝이 실패 글에 들어간다', async () => {
  app = await launch();
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `document.querySelector('#address').remove(); console.error('diag-marker')`);
  const msg = await failure(app);
  expect(msg).toContain('기다렸지만 안 됨: 사람 창 UI');
  expect(msg).toContain('/renderer/human/index.html');
  expect(msg).toContain('브라우저 프로세스: 살아 있음');
  expect(msg).toContain('런처 출력 끝:');
  expect(outputTail(msg)).not.toBe('(없음)');
  expect(outputTail(msg)).toContain('diag-marker'); // 사람 창 UI의 console.error가 Chromium 기록으로 나온다
});

test('D1: 브라우저 프로세스가 죽었으면 "끝남"과 런처 출력 끝이 실패 글에 들어간다', async () => {
  app = await launch();
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `console.error('before-death-marker')`);
  const a = app;
  await waitFor(async () => a.recentOutput().includes('before-death-marker'), '죽기 전 출력');
  process.kill(app.browserPid, 'SIGKILL');
  await app.exited;
  const msg = await failure(app);
  expect(msg).toContain('기다렸지만 안 됨: 사람 창 UI');
  expect(msg).toContain('브라우저 프로세스: 끝남');
  expect(msg).toContain('런처 출력 끝:');
  expect(outputTail(msg)).toContain('before-death-marker'); // 죽기 전에 낸 출력이 남는다
});
