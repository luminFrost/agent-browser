// 카드 20261130-flaky-e2e-fix: "사람 창 UI" 기다림이 시간을 넘으면 원인을 실패 글에 남긴다
import { test, expect } from '@playwright/test';
import { launch, humanUi, evaluate } from './helpers';
import type { RunningApp } from '../../src/launcher/app';

let app: RunningApp | undefined;
test.afterEach(async () => { await app?.stop().catch(() => undefined); app = undefined; });

const failure = async (a: RunningApp) => humanUi(a, 1_000).then(() => 'no error', (e: unknown) => String(e));

test('D1: 브라우저가 살아 있는데 UI가 준비되지 않으면, 대상 목록과 "살아 있음"과 런처 출력 끝이 실패 글에 들어간다', async () => {
  app = await launch();
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `document.querySelector('#address').remove(); console.error('diag-marker')`);
  process.stderr.write(''); // 출력이 들어올 틈
  const msg = await failure(app);
  expect(msg).toContain('기다렸지만 안 됨: 사람 창 UI');
  expect(msg).toContain('/renderer/human/index.html');
  expect(msg).toContain('브라우저 프로세스: 살아 있음');
  expect(msg).toContain('런처 출력 끝:');
});

test('D1: 브라우저 프로세스가 죽었으면 "끝남"과 런처 출력 끝이 실패 글에 들어간다', async () => {
  app = await launch();
  process.kill(app.browserPid, 'SIGKILL');
  await app.exited;
  const msg = await failure(app);
  expect(msg).toContain('기다렸지만 안 됨: 사람 창 UI');
  expect(msg).toContain('브라우저 프로세스: 끝남');
  expect(msg).toContain('런처 출력 끝:');
});
