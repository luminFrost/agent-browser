// 카드 20261128-ext-hiding E1~E3: 직접 만든 확장 연결(F-BR-12, DOC-03-UI SCR-18).
// 시험은 폴더 고르기 창 대신 AGENT_BROWSER_EXTENSION_DIR을 쓴다(북마크 파일과 같은 방식)
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createSession, evaluate, humanUi, launch, setFollow, shown, targets, tempDir, waitFor } from './helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

const EXT = resolve(__dirname, '..', 'fixtures', 'extension');
let server: TestServer;
let app: RunningApp | undefined;

test.beforeAll(async () => { server = await startTestServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => {
  delete process.env.AGENT_BROWSER_EXTENSION_DIR;
  delete process.env.AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS;
  await app?.stop();
  app = undefined;
});

const ui = async (a: RunningApp, expr: string) => evaluate(a, (await humanUi(a)).targetId, expr);
const command = (a: RunningApp, c: object) => ui(a, `window.humanApi.command(${JSON.stringify(c)})`);
const rows = async (a: RunningApp) => (await a.request({ type: 'extensions' }, 'extensions')).items;
const saved = (profile: string) => JSON.parse(readFileSync(join(profile, 'extensions.json'), 'utf8')) as { extensions: { path: string; enabled: boolean }[] };
/** 내 탭으로 주소를 열고 그 탭의 확장 표시(콘텐츠 스크립트가 남김)를 읽는다 */
async function markOn(a: RunningApp, path: string): Promise<string | null> {
  await ui(a, `(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(server.base + path)}; i.form.requestSubmit(); })()`);
  const t = await waitFor(async () => (await targets(a)).find((x) => x.type === 'page' && x.url === server.base + path), path);
  await waitFor(async () => (await evaluate<string>(a, t.targetId, 'document.readyState')) === 'complete', 'load');
  return evaluate<string | null>(a, t.targetId, 'document.documentElement.dataset.ext ?? null');
}

test('E1: 창 > 확장 프로그램… 화면은 내 탭 자리에 열리고 닫으면 내 탭이 다시 보인다. 세션 보는 중이면 내 탭으로 돌아와 연다', async () => {
  app = await launch({ hidden: false });
  await waitFor(async () => (await shown(app!)).humanTabShown === true, '첫 내 탭');
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await ui(app!, `!document.querySelector('#screen').hidden && document.querySelector('#screen').dataset.name === 'extensions'`)) === true, '확장 화면');
  expect((await shown(app)).humanTabShown).toBe(false); // 내 탭 view를 숨김
  expect(await ui(app, `[document.querySelector('#address').value, document.querySelector('#address').readOnly]`)).toEqual(['확장 프로그램', true]);
  await command(app, { cmd: 'screen', name: null });
  await waitFor(async () => (await shown(app!)).humanTabShown === true, '내 탭 다시 보임');
  expect(await ui(app, `document.querySelector('#screen').hidden`)).toBe(true);

  const s = await createSession(app);
  await command(app, { cmd: 'view', sessionId: s.id });
  await waitFor(async () => (await shown(app!)).view === 'session', '세션 보기');
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await shown(app!)).view === 'human', '내 탭으로 돌아옴');
  expect(await ui(app, `document.querySelector('#screen').dataset.name`)).toBe('extensions');
  // 탭을 누르면 화면이 닫힌다
  const id = await ui(app, `Number(document.querySelector('.tab').dataset.id)`);
  await command(app, { cmd: 'activate', id });
  await waitFor(async () => (await ui(app!, `document.querySelector('#screen').hidden`)) === true, '탭 누름으로 닫힘');
});

test('E2: 폴더에서 추가하면 바로 읽고 저장하며, 다시 켜면 사람 탭보다 먼저 읽는다. 사람 창 UI에는 들어가지 않는다', async () => {
  const profile = tempDir();
  process.env.AGENT_BROWSER_EXTENSION_DIR = EXT;
  app = await launch({ userDataDir: profile, hidden: false });
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await command(app, { cmd: 'extensionAdd' });
  await waitFor(async () => (await rows(app!)).some((r) => r.state === 'loaded'), '읽음');
  expect(await rows(app)).toEqual([expect.objectContaining({ path: EXT, enabled: true, state: 'loaded', name: 'ab-test-ext', version: '1.2.0' })]);
  expect(saved(profile)).toEqual({ extensions: [{ path: EXT, enabled: true }] });
  await waitFor(async () => (await ui(app!, `document.querySelectorAll('#screen .ext-card').length`)) === 1, '카드');
  expect(await ui(app, `document.querySelector('#screen .ext-card').textContent.includes('ab-test-ext')`)).toBe(true);
  await command(app, { cmd: 'screen', name: null });
  expect(await markOn(app, '/a')).toBe('cs');
  expect(await ui(app, `document.documentElement.dataset.ext ?? null`)).toBeNull(); // 사람 창 UI(file://)에는 없다
  await app.stop();

  delete process.env.AGENT_BROWSER_EXTENSION_DIR;
  app = await launch({ userDataDir: profile, hidden: false });
  expect((await rows(app)).map((r) => r.state)).toEqual(['loaded']); // ready 전에 읽었다
  expect(await markOn(app, '/b')).toBe('cs');
});

test('E3: 끄기·다시 읽기·지우기, manifest 없는 폴더는 오류 카드, 같은 폴더는 하나만', async () => {
  const profile = tempDir();
  const empty = join(tempDir(), 'no-manifest');
  mkdirSync(empty);
  // 켤 때 읽기: 하나는 읽히고 하나는 manifest가 없다
  writeFileSync(join(profile, 'extensions.json'), JSON.stringify({ extensions: [{ path: EXT, enabled: true }, { path: empty, enabled: true }] }));
  process.env.AGENT_BROWSER_EXTENSION_DIR = EXT; // 같은 폴더를 다시 고른다
  app = await launch({ userDataDir: profile, hidden: false });
  expect(await rows(app)).toEqual([
    expect.objectContaining({ path: EXT, state: 'loaded' }),
    expect.objectContaining({ path: empty, state: 'error', enabled: false, error: 'manifest.json이 없습니다' }),
  ]);
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await ui(app!, `document.querySelectorAll('#screen .ext-card.error').length`)) === 1, '오류 카드 보임');
  await command(app, { cmd: 'extensionAdd' });
  await new Promise((r) => setTimeout(r, 500));
  expect(await rows(app)).toHaveLength(2);

  await command(app, { cmd: 'extensionToggle', path: EXT, on: false });
  await waitFor(async () => (await rows(app!))[0].state === 'disabled', '꺼짐');
  await command(app, { cmd: 'screen', name: null });
  expect(await markOn(app, '/a')).toBeNull(); // 끈 뒤 새로 연 문서에는 들어가지 않는다
  expect(saved(profile).extensions[0].enabled).toBe(false);

  await command(app, { cmd: 'extensionToggle', path: EXT, on: true });
  await waitFor(async () => (await rows(app!))[0].state === 'loaded', '다시 켜짐');
  await command(app, { cmd: 'extensionReload', path: EXT });
  await waitFor(async () => (await rows(app!))[0].state === 'loaded', '다시 읽음');
  expect(await markOn(app, '/b')).toBe('cs');

  await command(app, { cmd: 'extensionRemove', path: EXT });
  await command(app, { cmd: 'extensionRemove', path: empty });
  await waitFor(async () => (await rows(app!)).length === 0, '지움');
  expect(saved(profile)).toEqual({ extensions: [] });
});

const screenOpen = (a: RunningApp) => ui(a, `!document.querySelector('#screen').hidden`);

test('F1: 확장 화면을 열면 사람 창 UI가 키보드를 받아 Esc로 닫히고, ✕로도 닫힌다(검증 1회차 F1)', async () => {
  app = await launch({ hidden: false });
  await waitFor(async () => (await shown(app!)).humanTabShown === true, '첫 내 탭');
  await markOn(app, '/a'); // 포커스가 내 탭(웹 페이지)에 있는 채로
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await screenOpen(app!)) === true, '확장 화면');
  // 숨긴 내 탭이 키보드를 쥐고 있으면 Esc가 UI에 오지 않는다
  await waitFor(async () => (await ui(app!, 'document.hasFocus()')) === true, 'UI가 포커스를 받음');
  const target = (await humanUi(app)).targetId;
  const { sessionId } = await app.rawCdp.send('Target.attachToTarget', { targetId: target, flatten: true });
  for (const type of ['keyDown', 'keyUp']) await app.rawCdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sessionId as string);
  await app.rawCdp.send('Target.detachFromTarget', { sessionId });
  await waitFor(async () => (await screenOpen(app!)) === false && (await shown(app!)).humanTabShown === true, 'Esc로 닫힘');
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await screenOpen(app!)) === true, '다시 엶');
  await ui(app, `document.querySelector('#screen .screen-close').click()`);
  await waitFor(async () => (await screenOpen(app!)) === false && (await shown(app!)).humanTabShown === true, '✕로 닫힘');
});

test('F4: 따라 보기가 켜져 있어도 에이전트가 움직였다고 확장 화면이 저절로 닫히지 않는다(검증 1회차 F4)', async () => {
  app = await launch({ hidden: false, keepFollow: true });
  await waitFor(async () => (await shown(app!)).humanTabShown === true, '첫 내 탭');
  await setFollow(app, true);
  await app.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => (await screenOpen(app!)) === true, '확장 화면');
  await createSession(app); // 따라 보기는 새 세션으로 옮겨 간다
  await new Promise((r) => setTimeout(r, 1000));
  expect(await screenOpen(app)).toBe(true);
  expect((await shown(app)).view).toBe('human');
});

/** 시험 확장을 복사하고 manifest에 key를 넣는다: 같은 key면 다른 폴더라도 같은 확장 id가 된다 */
function keyedCopy(key: string): string {
  const dir = join(tempDir(), 'ext');
  cpSync(EXT, dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...m, key }));
  return dir;
}

test('F2: 꺼 둔 확장과 같은 확장(id)을 다른 폴더로 더해도 하나만 남고 꺼진 그대로이며, 이어 누른 조작은 차례대로 끝난다(검증 1회차 F2)', async () => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const a = keyedCopy(key);
  const b = keyedCopy(key);
  const profile = tempDir();
  writeFileSync(join(profile, 'extensions.json'), JSON.stringify({ extensions: [{ path: a, enabled: true }] }));
  process.env.AGENT_BROWSER_EXTENSION_DIR = b;
  app = await launch({ userDataDir: profile, hidden: false });
  expect((await rows(app)).map((r) => r.state)).toEqual(['loaded']);
  await command(app, { cmd: 'extensionToggle', path: a, on: false });
  await waitFor(async () => (await rows(app!))[0].state === 'disabled', '꺼짐');
  await command(app, { cmd: 'extensionAdd' }); // 같은 id, 다른 폴더
  await new Promise((r) => setTimeout(r, 1000));
  expect(await rows(app)).toEqual([expect.objectContaining({ path: a, enabled: false, state: 'disabled' })]);
  expect(await markOn(app, '/a')).toBeNull(); // 화면은 꺼짐인데 실제로 돌면 안 된다
  // 이어 누르기: 켜기·끄기·켜기·다시 읽기를 기다리지 않고 보낸다
  for (const c of [{ cmd: 'extensionToggle', path: a, on: true }, { cmd: 'extensionToggle', path: a, on: false }, { cmd: 'extensionToggle', path: a, on: true }, { cmd: 'extensionReload', path: a }]) await command(app, c);
  await waitFor(async () => (await rows(app!))[0].state === 'loaded', '마지막은 켜짐');
  await new Promise((r) => setTimeout(r, 500));
  expect(await rows(app)).toEqual([expect.objectContaining({ path: a, enabled: true, state: 'loaded' })]);
  expect(saved(profile)).toEqual({ extensions: [{ path: a, enabled: true }] });
  expect(await markOn(app, '/b')).toBe('cs');
});

test('F5: 읽기가 느린 확장이 있어도 앱은 최대 3초만 기다리고 뜬다. 그 확장은 읽기가 끝난 뒤 연 페이지부터 돈다(검증 1회차 F5, 사람 결정 11-29)', async () => {
  const profile = tempDir();
  writeFileSync(join(profile, 'extensions.json'), JSON.stringify({ extensions: [{ path: EXT, enabled: true }] }));
  process.env.AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS = '8000';
  const started = Date.now();
  app = await launch({ userDataDir: profile, hidden: false });
  const took = Date.now() - started;
  test.info().annotations.push({ type: 'launch-ms', description: String(took) });
  expect(took, '8초 읽기를 다 기다리지 않는다').toBeLessThan(7000);
  expect((await rows(app)).map((r) => r.state)).not.toEqual(['loaded']);
  await waitFor(async () => (await rows(app!))[0]?.state === 'loaded', '느린 확장이 마저 읽힘', 15_000);
  expect(await markOn(app, '/b')).toBe('cs');
});
