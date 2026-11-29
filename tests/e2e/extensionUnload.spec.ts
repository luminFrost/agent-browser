// 작업 20261129-ext-unload(정본 docs/spec-ext-unload.md): 에이전트 세션이 붙어 있는 동안 확장을 내린다.
// 확장은 같은 세션의 모든 탭에서 도므로(RK-15), 에이전트 탭에 확장 실행 문맥이 아예 생기지 않게 해서 RK-19를 구조로 없앤다
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { CdpClient, createSession, evaluate, humanUi, launch, targets, tempDir, waitFor, type SessionInfo } from './helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';
import type { CdpMessage } from '../../src/launcher/cdpPipe';

const EXT = resolve(__dirname, '..', 'fixtures', 'extension');
let server: TestServer;
let app: RunningApp | undefined;

test.beforeAll(async () => { server = await startTestServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => {
  delete process.env.AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS;
  delete process.env.AGENT_BROWSER_EXTENSION_REMOVE_FAIL;
  delete process.env.AGENT_BROWSER_TEST_SESSION_THROW;
  delete process.env.AGENT_BROWSER_TEST_GONE_DELAY_MS;
  await app?.stop();
  app = undefined;
});

const rows = async (a: RunningApp) => (await a.request({ type: 'extensions' }, 'extensions')).items;
const ui = async (a: RunningApp, expr: string) => evaluate(a, (await humanUi(a)).targetId, expr);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 켜진 확장 하나를 목록에 두고 앱을 켠다 */
async function launchWithExtension(waitLoaded = true): Promise<{ a: RunningApp; profile: string }> {
  const profile = tempDir();
  writeFileSync(join(profile, 'extensions.json'), JSON.stringify({ extensions: [{ path: EXT, enabled: true }] }));
  app = await launch({ userDataDir: profile, hidden: false });
  if (waitLoaded) await waitFor(async () => (await rows(app!))[0]?.state === 'loaded', '확장 읽음');
  return { a: app, profile };
}

/**
 * 사람 창 알림(#toast)을 띄울 때마다 그 글자를 모은다. 알림은 보이는 채로 글자만 바꿔 다시 띄우기도 하므로
 * hidden 속성뿐 아니라 글자 바뀜(textContent는 늘 자식 노드를 갈아 끼운다)도 센다(검증 1회차: 두 번째 알림을 놓쳤다)
 */
async function recordToasts(a: RunningApp): Promise<void> {
  await ui(a, `(() => { window.__toasts = []; const t = document.querySelector('#toast'); new MutationObserver((records) => { if (!t.hidden && records.some((r) => r.type === 'childList' || r.type === 'characterData' || r.attributeName === 'hidden')) window.__toasts.push(t.textContent); }).observe(t, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true }); })()`);
}
const toasts = (a: RunningApp) => ui(a, 'window.__toasts') as Promise<string[]>;

/** 내 탭으로 주소를 열고 콘텐츠 스크립트 표시를 읽는다 */
async function humanMark(a: RunningApp, path: string): Promise<string | null> {
  await ui(a, `(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(server.base + path)}; i.form.requestSubmit(); })()`);
  const t = await waitFor(async () => (await targets(a)).find((x) => x.type === 'page' && x.url === server.base + path), path);
  await waitFor(async () => (await evaluate<string>(a, t.targetId, 'document.readyState')) === 'complete', 'load');
  return evaluate<string | null>(a, t.targetId, 'document.documentElement.dataset.ext ?? null');
}

/** 원본 CDP로 대상에 따로 붙어 본 실행 문맥 출처들 */
async function rawOrigins(a: RunningApp, targetId: string): Promise<string[]> {
  const { sessionId } = await a.rawCdp.send('Target.attachToTarget', { targetId, flatten: true });
  const seen: string[] = [];
  const on = (m: CdpMessage) => { if (m.sessionId === sessionId && m.method === 'Runtime.executionContextCreated') seen.push(String((m.params?.context as { origin?: string }).origin)); };
  a.rawCdp.on('message', on);
  await a.rawCdp.send('Runtime.enable', {}, sessionId as string);
  await sleep(300);
  a.rawCdp.off('message', on);
  await a.rawCdp.send('Target.detachFromTarget', { sessionId });
  return seen;
}

/** 에이전트로 세션 탭을 /b로 옮기고 그 탭 targetId와 콘텐츠 스크립트 표시를 돌려준다 */
async function agentOn(a: RunningApp, s: SessionInfo): Promise<{ targetId: string; mark: unknown }> {
  const version = await (await fetch(`${s.browserUrl}json/version`)).json() as { webSocketDebuggerUrl: string };
  const c = await CdpClient.connect(version.webSocketDebuggerUrl);
  try {
    const page = ((await c.send('Target.getTargets')).targetInfos as { type: string; targetId: string }[]).find((t) => t.type === 'page')!;
    const sid = (await c.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId as string;
    await c.send('Page.navigate', { url: `${server.base}/b` }, sid);
    const value = async (expression: string) => ((await c.call('Runtime.evaluate', { expression, returnByValue: true }, sid)).result?.result as { value?: unknown } | undefined)?.value;
    await waitFor(async () => (await value('location.pathname + document.readyState')) === '/bcomplete', '/b 읽음');
    await sleep(800); // 콘텐츠 스크립트(document_start)가 돌았다면 표시가 남을 시간
    return { targetId: page.targetId, mark: await value('document.documentElement.dataset.ext ?? null') };
  } finally { c.close(); }
}

test('U1: 에이전트 세션을 만들면 첫 탭 전에 확장을 내려, 에이전트 탭에 콘텐츠 스크립트도 확장 실행 문맥도 없다', async () => {
  const { a } = await launchWithExtension();
  expect(await humanMark(a, '/a')).toBe('cs'); // 시험이 헛돌지 않게: 세션 전에는 확장이 돈다
  const s = await createSession(a);
  expect((await rows(a)).map((r) => r.state)).toEqual(['suspended']);
  const { targetId, mark } = await agentOn(a, s);
  expect(mark).toBeNull();
  expect((await rawOrigins(a, targetId)).filter((o) => o.startsWith('chrome-extension://'))).toEqual([]);
});

test('U2·U3: 내릴 때 알림은 한 번, 카드는 "내려 둠". 세션이 하나라도 남으면 내린 그대로이고, 마지막 세션이 끝나면 다시 읽는다', async () => {
  const { a } = await launchWithExtension();
  await recordToasts(a);
  const s1 = await createSession(a);
  const s2 = await createSession(a);
  await waitFor(async () => (await toasts(a)).length > 0, '알림');
  await sleep(500);
  const shown = await toasts(a);
  expect(shown.filter((t) => t.includes('확장'))).toHaveLength(1);
  await a.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => String(await ui(a, `document.querySelector('#screen .ext-card .state')?.textContent`)).includes('에이전트 세션 중 내려 둠'), '카드 "내려 둠"');
  await ui(a, `window.humanApi.command({ cmd: 'screen', name: null })`);

  await a.stopSession(s1.id);
  await sleep(500);
  expect((await rows(a)).map((r) => r.state)).toEqual(['suspended']);
  await a.stopSession(s2.id);
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '마지막 세션 뒤 다시 읽음');
  // 다시 읽은 뒤 카드 글자는 "켜짐"(후속 T2)
  await a.request({ type: 'clickMenu', id: 'manage-extensions' }, 'done');
  await waitFor(async () => String(await ui(a, `document.querySelector('#screen .ext-card .state')?.textContent`)) === '켜짐', '카드 "켜짐"');
  await ui(a, `window.humanApi.command({ cmd: 'screen', name: null })`);
  expect(await humanMark(a, '/b')).toBe('cs');

  const s3 = await createSession(a); // 또 만들면 또 내린다
  expect((await rows(a)).map((r) => r.state)).toEqual(['suspended']);
  expect((await agentOn(a, s3)).mark).toBeNull();
});

test('U4: 세션 중 켜기·다시 읽기는 목록·파일에만 반영하고 읽지 않는다. 끄기는 그대로 반영되고, 마지막 세션이 끝나면 켜진 것만 읽는다', async () => {
  const { a, profile } = await launchWithExtension();
  const s = await createSession(a);
  await ui(a, `window.humanApi.command({ cmd: 'extensionToggle', path: ${JSON.stringify(EXT)}, on: false })`);
  await waitFor(async () => (await rows(a))[0]?.state === 'disabled', '끔');
  await ui(a, `window.humanApi.command({ cmd: 'extensionToggle', path: ${JSON.stringify(EXT)}, on: true })`);
  await ui(a, `window.humanApi.command({ cmd: 'extensionReload', path: ${JSON.stringify(EXT)} })`);
  await sleep(800);
  expect(await rows(a)).toEqual([expect.objectContaining({ path: EXT, enabled: true, state: 'suspended' })]);
  expect(JSON.parse(readFileSync(join(profile, 'extensions.json'), 'utf8'))).toEqual({ extensions: [{ path: EXT, enabled: true }] });
  expect((await agentOn(a, s)).mark).toBeNull();
  await a.stopSession(s.id);
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '세션 뒤 읽음');
});

test('U5: 켤 때 읽기가 느린 확장이 아직 읽히는 중에 세션을 만들면, 그 읽기가 끝난 뒤 내리고 나서 첫 탭을 만든다', async () => {
  process.env.AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS = '5000';
  const { a } = await launchWithExtension(false); // 앱은 최대 3초만 기다리고 뜬다(F5)
  expect((await rows(a))[0]?.state).not.toBe('loaded');
  const s = await createSession(a);
  expect((await rows(a)).map((r) => r.state)).toEqual(['suspended']);
  expect((await agentOn(a, s)).mark).toBeNull();
});

test('U6: 확장을 내리지 못하면 세션을 만들지 않고 오류로 답한다. 사람 창에 알림이 뜨고 에이전트 탭은 생기지 않는다', async () => {
  process.env.AGENT_BROWSER_EXTENSION_REMOVE_FAIL = '1';
  const { a } = await launchWithExtension();
  await recordToasts(a);
  const pagesBefore = (await targets(a)).filter((t) => t.type === 'page').length;
  await expect(createSession(a)).rejects.toThrow(/세션 생성 실패/);
  await waitFor(async () => (await toasts(a)).some((t) => t.includes('확장')), '실패 알림');
  expect((await targets(a)).filter((t) => t.type === 'page').length).toBe(pagesBefore);
  expect(await humanMark(a, '/a')).toBe('cs'); // 사람 쪽 확장은 그대로 돈다
});

test('U2-취소: 내리기를 기다리는 사이 런처가 그 세션을 거두면(closeSession) 브라우저도 세션을 만들지 않고, 확장은 다시 켜진다(검증 1회차 유령 세션)', async () => {
  process.env.AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS = '5000'; // 켤 때 읽기가 끝나야 내리기가 돈다
  const { a } = await launchWithExtension(false);
  await recordToasts(a);
  const pagesBefore = (await targets(a)).filter((t) => t.type === 'page').length;
  type Req = (m: object, expect: string) => Promise<unknown>;
  const request = a.request.bind(a) as unknown as Req;
  // 런처가 응답 시간을 넘겨 거두는 것과 같은 순서: 만들기를 보낸 뒤 내리기가 끝나기 전에 closeSession
  const creating = request({ type: 'createSession', sessionId: 'ghost-1' }, 'sessionCreated').then(() => 'created', (e: unknown) => `refused: ${String(e)}`);
  await sleep(500);
  await request({ type: 'closeSession', sessionId: 'ghost-1' }, 'done');
  expect(await creating).not.toBe('created');
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '확장이 다시 켜짐(남은 세션 없음)', 20_000);
  expect((await targets(a)).filter((t) => t.type === 'page').length).toBe(pagesBefore);
  // 만들지 않은 세션에는 "내려 둡니다" 알림이 뜨지 않는다(후속 C5)
  expect((await toasts(a)).filter((x) => x.includes('내려 둡니다'))).toEqual([]);
});

test('C1: 내리기 뒤 세션을 만들다 예외가 나면 오류로 답하고, 만드는 중 기록이 남지 않아 확장이 다시 켜진다(후속 m1)', async () => {
  process.env.AGENT_BROWSER_TEST_SESSION_THROW = '1';
  const { a } = await launchWithExtension();
  await expect(createSession(a)).rejects.toThrow(/세션 생성 실패/);
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '확장이 다시 켜짐', 10_000);
  expect(await humanMark(a, '/a')).toBe('cs');
});

test('C6: 마지막 세션이 끝나면 그 세션 탭이 없어진 뒤에 다시 읽는다(후속 m6)', async () => {
  const { a } = await launchWithExtension();
  const s = await createSession(a);
  const { targetId } = await agentOn(a, s);
  const samples: { loaded: boolean; tab: boolean }[] = [];
  const stopping = a.stopSession(s.id);
  for (let i = 0; i < 60; i++) {
    const [r, ts] = await Promise.all([rows(a), targets(a)]);
    samples.push({ loaded: r[0]?.state === 'loaded', tab: ts.some((x) => x.targetId === targetId) });
    if (samples.at(-1)!.loaded) break;
    await sleep(20);
  }
  await stopping;
  test.info().annotations.push({ type: 'samples', description: JSON.stringify(samples) });
  expect(samples.some((x) => x.loaded), '다시 읽음').toBe(true);
  expect(samples.filter((x) => x.loaded && x.tab), '다시 읽었을 때 세션 탭이 남아 있지 않다').toEqual([]);
});

test('T2: 내리기에 실패하면 런처 기록(묶은 앱의 launcher.log로 가는 출력)에 남는다(후속 m9, U6)', async () => {
  const profile = join(tempDir(), 'profile');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'extensions.json'), JSON.stringify({ extensions: [{ path: EXT, enabled: true }] }));
  const proc = spawn(process.execPath, ['dist/launcher/cli.js', '--profile', profile, '--hidden'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AGENT_BROWSER_EXTENSION_REMOVE_FAIL: '1' } });
  let err = '';
  proc.stderr!.on('data', (d) => { err += String(d); });
  proc.stdout!.on('data', (d) => { err += String(d); });
  try {
    const controlFile = join(profile, 'control.json');
    await waitFor(async () => existsSync(controlFile), '제어 파일', 30_000);
    const { port, token } = JSON.parse(readFileSync(controlFile, 'utf8')) as { port: number; token: string };
    const res = await fetch(`http://127.0.0.1:${port}/sessions`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(res.status).not.toBe(201);
    await waitFor(async () => err.includes('[extensions] 확장을 내리지 못해 에이전트 세션을 만들지 않았다'), '기록에 남음', 10_000);
  } finally {
    proc.kill('SIGINT');
    await new Promise((r) => proc.once('exit', r));
  }
});

test('C6-여럿: 먼저 멈춘 세션의 탭이 늦게 없어지면, 뒤 세션이 먼저 끝나도 그 탭이 없어질 때까지 다시 읽지 않는다(후속 검증 1회차)', async () => {
  process.env.AGENT_BROWSER_TEST_GONE_DELAY_MS = '3000'; // 시험용: 이름이 slow-close인 세션의 탭 없어짐을 늦춘다
  const { a } = await launchWithExtension();
  const { port, token } = JSON.parse(readFileSync(a.controlFile, 'utf8')) as { port: number; token: string };
  const slow = await (await fetch(`http://127.0.0.1:${port}/sessions?label=slow-close`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json() as SessionInfo;
  const fast = await createSession(a);
  await a.stopSession(slow.id);
  await a.stopSession(fast.id);
  await sleep(1200);
  expect((await rows(a)).map((r) => r.state), '늦게 닫히는 세션 탭이 남아 있는 동안').toEqual(['suspended']);
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '그 뒤 다시 읽음', 10_000);
});

test('C5-예외: 세션을 만들다 실패하면 "내려 둡니다" 알림이 뜨지 않는다(후속 검증 1회차)', async () => {
  process.env.AGENT_BROWSER_TEST_SESSION_THROW = '1';
  const { a } = await launchWithExtension();
  await recordToasts(a);
  await expect(createSession(a)).rejects.toThrow(/세션 생성 실패/);
  await waitFor(async () => (await rows(a))[0]?.state === 'loaded', '확장이 다시 켜짐', 10_000);
  expect((await toasts(a)).filter((x) => x.includes('내려 둡니다'))).toEqual([]);
});
