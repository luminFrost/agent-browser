import { test, expect, chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// 작업 20261202-hardening(docs/spec-hardening.md H1·H4): 묶은 앱의 퓨즈와 디버거 막기. 쿠키 암호화(H2·H3)는 개선 과제 K6로 옮김.
// `npm run test:dist`가 먼저 묶는다. 실제 창을 띄운다.
const ROOT = resolve(__dirname, '..', '..');
const APP = join(ROOT, 'release', 'mac-arm64', 'Agent Browser.app');
const BINARY = join(APP, 'Contents', 'MacOS', 'Agent Browser');
const NO_NODE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const INSPECT_PORT = 39_229;
const NODE_OPTIONS_PORT = 39_230;
/** Node 디버거의 기본 포트(SIGUSR1로 켜질 때) */
const DEFAULT_INSPECT_PORT = 9229;
/** SIGUSR1을 받은 Node가 디버거를 켤 만한 시간(켜지면 수십 ms 안에 듣는다) */
const INSPECTOR_START_GRACE_MS = 1000;

async function waitFor<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, what: string, timeoutMs = 20_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}

const listening = (port: number): boolean => {
  try { return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim() !== ''; } catch { return false; }
};

/** 이 프로필 환경으로 도는 앱 실행 파일의 프로세스 줄(시작 프로세스·런처는 명령줄에 프로필이 없어 환경 변수로 찾는다) */
const processLines = (profile: string): string[] =>
  execFileSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')
    .filter((l) => l.includes(BINARY) && (l.includes(profile) || new RegExp(`AGENT_BROWSER_PROFILE=${profile}(\\s|$)`).test(l)));
const launcherOf = (profile: string): number | undefined =>
  processLines(profile).filter((l) => l.includes('dist/launcher/cli.js')).map((l) => Number(l.trim().split(/\s+/)[0]))[0];

/** 앱 실행 파일을 띄운다(더블클릭과 같다). 시작 프로세스는 런처를 띄우고 끝난다 */
function openApp(profile: string, args: string[] = [], env: Record<string, string> = {}) {
  const starter = spawn(BINARY, args, { env: { HOME: process.env.HOME, PATH: NO_NODE_PATH, AGENT_BROWSER_PROFILE: profile, ...env }, stdio: 'ignore' });
  return { starter, exited: new Promise<number | null>((ok) => starter.on('exit', (code) => ok(code))) };
}

/** 정상 종료(런처 SIGTERM → 브라우저 quit, 쿠키를 디스크에 쓴다)하고 프로세스가 다 사라질 때까지 기다린다 */
async function quitApp(profile: string): Promise<void> {
  const launcher = launcherOf(profile);
  if (launcher) process.kill(launcher, 'SIGTERM');
  await waitFor(() => processLines(profile).length === 0, '앱 프로세스가 모두 끝남', 30_000);
}

async function agentPage(profile: string) {
  const { port, token } = JSON.parse(readFileSync(join(profile, 'control.json'), 'utf8')) as { port: number; token: string };
  const res = await fetch(`http://127.0.0.1:${port}/sessions`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(201);
  const cdp = await chromium.connectOverCDP(((await res.json()) as { browserUrl: string }).browserUrl);
  const page = cdp.contexts()[0].pages()[0] ?? await cdp.contexts()[0].newPage();
  return { cdp, page };
}

test.describe.configure({ timeout: 120_000 });

test('H1 퓨즈: --inspect·NODE_OPTIONS 끔, RunAsNode 켬(런처가 쓴다), 쿠키 암호화는 아직 끔', async () => {
  // 시험 실행기가 FORCE_COLOR를 켜 두면 색 코드가 섞인다. 색 없이 읽는다
  const out = execFileSync(join(ROOT, 'node_modules', '.bin', 'electron-fuses'), ['read', '--app', APP], { encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
  await test.info().attach('fuses', { body: out });
  const fuse = (name: string) => out.match(new RegExp(`${name} is (Enabled|Disabled)`))?.[1];
  expect(fuse('RunAsNode')).toBe('Enabled'); // 전제: 출력 형식을 읽을 수 있다
  // 쿠키 암호화는 한 번 켜면 되돌릴 수 없고, 임시 서명이면 업데이트마다 키체인 암호 창이 뜬다(확인함). 개선 과제 K6 전까지 끔
  expect(fuse('EnableCookieEncryption')).toBe('Disabled');
  expect(fuse('EnableNodeCliInspectArguments')).toBe('Disabled');
  expect(fuse('EnableNodeOptionsEnvironmentVariable')).toBe('Disabled');
});

for (const way of ['--inspect-brk 인자', 'NODE_OPTIONS=--inspect-brk'] as const) {
  test(`H4 디버거 막기(${way}): 디버그 포트가 열리지 않고 앱은 정상으로 뜬다`, async () => {
    const port = way === 'NODE_OPTIONS=--inspect-brk' ? NODE_OPTIONS_PORT : INSPECT_PORT;
    expect(listening(port)).toBe(false); // 전제: 시험 전에는 아무도 듣지 않는다
    expect(listening(DEFAULT_INSPECT_PORT)).toBe(false);
    const profile = mkdtempSync(join(tmpdir(), 'ab-hard-insp-'));
    const app = way === 'NODE_OPTIONS=--inspect-brk'
      ? openApp(profile, [], { NODE_OPTIONS: `--inspect-brk=127.0.0.1:${port}` })
      : openApp(profile, [`--inspect-brk=127.0.0.1:${port}`]);
    try {
      // 디버거가 켜지면 --inspect-brk에서 멈춰 앱이 뜨지 않는다. 막히면 정상으로 뜬다
      await waitFor(() => existsSync(join(profile, 'control.json')) || listening(port), '앱이 뜨거나 디버그 포트가 열림', 30_000);
      expect(listening(port)).toBe(false);
      expect(existsSync(join(profile, 'control.json'))).toBe(true);
      const { cdp, page } = await agentPage(profile);
      await page.goto('data:text/html,<h1 id="t">ok</h1>');
      expect(await page.textContent('#t')).toBe('ok');
      await cdp.close();
      // SIGUSR1도 런처의 디버거를 켜지 못한다. Node 모드에서는 퓨즈가 아니라 src/launcher/blockInspectSignal.ts의 처리기가 막는다(ADR-0013)
      const launcher = launcherOf(profile);
      expect(launcher).toBeDefined();
      process.kill(launcher!, 'SIGUSR1');
      await new Promise((r) => setTimeout(r, INSPECTOR_START_GRACE_MS));
      expect(listening(DEFAULT_INSPECT_PORT)).toBe(false);
    } finally {
      app.starter.kill('SIGKILL');
      await quitApp(profile).catch(() => undefined);
    }
  });
}
