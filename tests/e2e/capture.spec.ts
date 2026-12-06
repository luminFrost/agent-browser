// 작업 20261201-capture (docs/spec-capture.md): 사람의 화면 캡처(보이는 부분 → 다운로드 폴더 PNG + 클립보드)와 에이전트의 take_screenshot
import { chmodSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, chromium, type Browser } from '@playwright/test';
import { launch, createSession, humanUi, evaluate, shown, targets, waitFor, tempDir, type SessionInfo } from './helpers';
import { McpClient } from './mcpClient';
import { readPng, type Png } from './png';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

let server: TestServer;
let app: RunningApp;
let downloads: string;
const browsers: Browser[] = [];
test.beforeEach(async () => {
  server = await startTestServer();
  downloads = tempDir('cap-dl-');
  seen = new Set();
  app = await launch({ hidden: false, downloadsDir: downloads });
});
test.afterEach(async () => {
  chmodSync(downloads, 0o755);
  for (const b of browsers.splice(0)) await b.close().catch(() => undefined);
  await app.stop();
  await server.close();
});

const RED: [number, number, number] = [255, 0, 0];
const BLUE: [number, number, number] = [0, 0, 255];
const GREEN: [number, number, number] = [0, 255, 0];
/**
 * 캡처는 화면 색 공간으로 바뀌어 나온다(sRGB #00ff00 → Display P3에서 117,251,76 등). 값이 아니라
 * "기대한 채널이 가장 크고 다른 채널보다 확실히 크다"로 본다
 */
const DOMINANCE = 100;
const near = (a: number[], b: number[]) => {
  const want = b.indexOf(255);
  return a.every((v, i) => i === want || a[want] - v >= DOMINANCE);
};
const CAPTURE_NAME = /^Agent Browser 캡처 \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \(\d+\))?\.png$/;

const ui = async <T>(expr: string) => evaluate<T>(app, (await humanUi(app)).targetId, expr);
const menu = (id: string) => app.request({ type: 'clickMenu', id }, 'done');
const toast = () => ui<string>(`document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent`);
const captures = () => readdirSync(downloads).filter((f) => CAPTURE_NAME.test(f)).sort();
const center = (p: Png) => p.pixel(Math.floor(p.width / 2), Math.floor(p.height / 2));
async function go(path: string) {
  await ui(`(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(`${server.base}${path}`)}; i.form.requestSubmit(); })()`);
  await waitFor(async () => ui<boolean>(`document.querySelector('#address').value === ${JSON.stringify(`${server.base}${path}`)}`), `주소 ${path}`);
  await waitFor(async () => (await targets(app)).some((t) => t.type === 'page' && t.url === `${server.base}${path}`), `${path} 대상`);
}
/** 이미 본 캡처 파일(이름 정렬은 같은 초의 " (2)"가 앞에 와서 순서로 고르지 않는다) */
let seen = new Set<string>();
/** 아직 보지 않은 새 캡처 파일이 생길 때까지 기다려 읽는다 */
async function nextCapture(): Promise<{ name: string; png: Png }> {
  const name = await waitFor(async () => captures().find((f) => !seen.has(f)), '새 캡처 파일');
  seen.add(name);
  const png = await waitFor(async () => { try { return readPng(readFileSync(join(downloads, name))); } catch { return undefined; } }, `${name} 다 써짐`);
  return { name, png };
}
/** 그 페이지의 보이는 영역을 기기 픽셀로 */
const viewportPx = async (path: string) => {
  const page = (await targets(app)).find((t) => t.type === 'page' && t.url === `${server.base}${path}`)!;
  return evaluate<[number, number]>(app, page.targetId, '[Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)]');
};
const openInSession = async (s: SessionInfo, path: string) => {
  const browser = await chromium.connectOverCDP(s.browserUrl); browsers.push(browser);
  await browser.contexts()[0].pages()[0].goto(`${server.base}${path}`);
};
const view = async (id: string) => {
  await ui(`document.querySelector('#sessions .session[data-session-id="${id}"] .view').click()`);
  await waitFor(async () => (await shown(app)).sessionId === id, '세션을 보는 중');
};
const clipboardImage = (clear = false) => app.request({ type: 'clipboardImage', clear }, 'clipboardImage');

test('C1: 메뉴 "화면 캡처"는 내 탭의 보이는 부분을 다운로드 폴더 PNG와 클립보드에 넣고 파일 이름을 알린다', async () => {
  await go('/color?c=ff0000');
  await clipboardImage(true);
  expect((await clipboardImage()).width, '전제: 클립보드에 그림 없음').toBe(0);
  await menu('capture');
  const { name, png } = await nextCapture();
  expect([png.width, png.height], '탭의 보이는 영역 크기').toEqual(await viewportPx('/color?c=ff0000'));
  expect(near(center(png), RED), `가운데 색 ${center(png)}`).toBe(true);
  expect(near(png.pixel(0, 0), RED) && near(png.pixel(png.width - 1, png.height - 1), RED), '모서리까지 페이지(창 UI 아님)').toBe(true);
  const clip = await clipboardImage();
  expect([clip.width, clip.height], '클립보드 그림도 같은 크기').toEqual([png.width, png.height]);
  await waitFor(async () => (await toast()).includes(name), '저장한 파일 이름 알림');
});

test('C2: 패널에서 지켜보는 세션 탭을 찍으면 그 세션 탭의 내용이 찍힌다', async () => {
  await go('/color?c=ff0000');
  const a = await createSession(app);
  await openInSession(a, '/color?c=0000ff');
  await view(a.id);
  await menu('capture');
  const { png } = await nextCapture();
  expect(near(center(png), BLUE), `세션 탭 색이어야 한다: ${center(png)}`).toBe(true);
  // 내 탭으로 돌아와 찍으면 다시 내 탭
  await ui(`document.querySelector('.back-to-own').click()`);
  await waitFor(async () => (await shown(app)).view === 'human', '내 탭으로');
  await menu('capture');
  expect(near(center((await nextCapture()).png), RED)).toBe(true);
});

test('C3: 오른쪽 클릭 메뉴 "화면 캡처"(내 탭 빈 곳·보는 세션 탭)도 같은 결과', async () => {
  await go('/color?c=ff0000');
  const own = (await app.request({ type: 'contextMenu', x: 50, y: 50 }, 'popup')).items.map((i) => i.label);
  expect(own).toContain('화면 캡처');
  await app.request({ type: 'clickPopup', path: ['화면 캡처'] }, 'done');
  expect(near(center((await nextCapture()).png), RED)).toBe(true);
  const a = await createSession(app);
  await openInSession(a, '/color?c=0000ff');
  await view(a.id);
  const watching = (await app.request({ type: 'contextMenu', x: 50, y: 50 }, 'popup')).items.map((i) => i.label);
  expect(watching).toEqual(['화면 캡처', '-', '검사']);
  await app.request({ type: 'clickPopup', path: ['화면 캡처'] }, 'done');
  expect(near(center((await nextCapture()).png), BLUE)).toBe(true);
});

test('C4: 잇달아 두 번 찍으면 파일 두 개가 다른 이름으로 남는다(같은 초 이름 겹침은 단위 시험)', async () => {
  await go('/color?c=ff0000');
  await Promise.all([menu('capture'), menu('capture')]);
  await waitFor(async () => captures().length === 2 || undefined, '파일 두 개');
  const [first, second] = captures();
  expect(first).not.toBe(second);
  for (const f of [first, second]) expect(near(center(readPng(readFileSync(join(downloads, f)))), RED)).toBe(true);
});

test('C5: 다운로드 폴더에 쓸 수 없으면 앱이 멈추지 않고 이유를 알리며, 클립보드 복사는 된다', async () => {
  await go('/color?c=ff0000');
  chmodSync(downloads, 0o555);
  await clipboardImage(true);
  await menu('capture');
  const msg = await waitFor(async () => { const t = await toast(); return t.startsWith('캡처를 저장하지 못했습니다') ? t : undefined; }, '저장 실패 알림');
  expect(msg).toMatch(/EACCES|EPERM/);
  expect(captures()).toEqual([]);
  expect((await clipboardImage()).width).toBeGreaterThan(0);
  // 멈추지 않았다: 폴더를 되돌리면 다음 캡처는 저장된다
  chmodSync(downloads, 0o755);
  await menu('capture');
  await nextCapture();
});

test('C5: 다운로드 폴더가 아직 없으면 만들고 저장한다(파일 다운로드와 같이)', async () => {
  await app.stop();
  const missing = join(tempDir('cap-dl-'), 'not-yet', 'Downloads');
  app = await launch({ hidden: false, downloadsDir: missing });
  await go('/color?c=ff0000');
  await menu('capture');
  // 파일이 생기지 않으면 기다리는 동안 본 마지막 화면 알림을 오류에 남긴다(알림은 몇 초 뒤 사라진다.
  // 작업 20261206-test-stabilize: 부하 중 70번에 1번, 원인 확정 못 함)
  // 알림 읽기는 부하 중 느릴 수 있어 폴더 확인을 늦추지 않게 따로 돈다(자체 검토 지적)
  let seenToast = '';
  let watching = true;
  const watcher = (async () => {
    while (watching) {
      seenToast = (await toast().catch(() => '')) || seenToast;
      await new Promise((r) => setTimeout(r, 200));
    }
  })();
  const name = await waitFor(async () => { try { return readdirSync(missing).find((f) => CAPTURE_NAME.test(f)); } catch { return undefined; } }, '없던 폴더에 저장')
    .catch((e: Error) => { throw new Error(`${e.message} (본 알림: "${seenToast}")`); })
    .finally(() => { watching = false; });
  await watcher;
  // 이름은 쓰기 전에 보인다. 다 써질 때까지 읽어 본다(nextCapture와 같이)
  const png = await waitFor(async () => { try { return readPng(readFileSync(join(missing, name))); } catch { return undefined; } }, `${name} 다 써짐`);
  expect(near(center(png), RED)).toBe(true);
  await waitFor(async () => (await toast()).includes(name), '저장 알림');
});

test('C6: 에이전트는 기존 take_screenshot으로 자기 세션 탭을 찍는다(화면에 보이지 않는 세션이어도 멈추지 않는다)', async () => {
  await go('/color?c=ff0000');
  const a = await createSession(app);
  const mcp = await McpClient.start(a.browserUrl);
  try {
    const pageId = Number(/(\d+):/.exec(await mcp.tool('list_pages'))?.[1]);
    await mcp.tool('navigate_page', { pageId, type: 'url', url: `${server.base}/color?c=00ff00` });
    expect((await shown(app)).view, '전제: 사람은 내 탭을 보고 있다(세션 탭은 화면에 없음)').toBe('human');
    const file = join(tempDir('cap-agent-'), 'shot.png');
    await mcp.tool('take_screenshot', { pageId, filePath: file });
    const png = readPng(readFileSync(file));
    expect(png.width).toBeGreaterThan(0);
    expect(near(center(png), GREEN), `세션 탭 색: ${center(png)}`).toBe(true);
  } finally {
    mcp.stop();
  }
});
