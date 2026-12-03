import { test, expect, chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startTestServer } from '../fixtures/server';

// 작업 20261203-site-permissions(docs/spec-site-permissions.md). `npm run test:dist`가 먼저 묶는다. 실제 창을 띄운다.
const APP = join(resolve(__dirname, '..', '..'), 'release', 'mac-arm64', 'Agent Browser.app');
const PLIST = join(APP, 'Contents', 'Info.plist');
const BINARY = join(APP, 'Contents', 'MacOS', 'Agent Browser');
const NO_NODE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const HANGUL = /[가-힣]/;
/** 멈추지 않고 이 안에 끝나야 한다(P1) */
const QUICK_MS = 2_000;

async function waitFor<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, what: string, timeoutMs = 20_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}
const processLines = (profile: string): string[] =>
  execFileSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')
    .filter((l) => l.includes(BINARY) && (l.includes(profile) || new RegExp(`AGENT_BROWSER_PROFILE=${profile}(\\s|$)`).test(l)));

test.describe.configure({ timeout: 120_000 });

test('P6 Info.plist에 마이크·카메라 사용 설명이 한국어로 들어 있다', () => {
  for (const key of ['NSMicrophoneUsageDescription', 'NSCameraUsageDescription']) {
    const text = execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', PLIST], { encoding: 'utf8' }).trim();
    expect(text, key).toMatch(HANGUL);
  }
});

// 자체 검토 1회차: 묶은 앱은 화면 공유에 macOS 고르기 창(useSystemPicker)을 쓴다. 그 길에서도 에이전트 탭의 요청은
// 고르기 창을 띄우지 않고 곧바로 거부돼야 한다(E2E는 시험용 스위치로 고르기 창을 끄므로 여기서 본다)
test('P1·P5 묶은 앱: 에이전트 탭의 화면 공유·마이크는 곧바로 거부, 전체 화면은 곧바로 끝난다', async () => {
  const server = await startTestServer();
  const profile = mkdtempSync(join(tmpdir(), 'ab-perm-'));
  spawn(BINARY, [], { env: { HOME: process.env.HOME, PATH: NO_NODE_PATH, AGENT_BROWSER_PROFILE: profile }, stdio: 'ignore' });
  try {
    await waitFor(() => existsSync(join(profile, 'control.json')), 'control.json', 30_000);
    const { port, token } = JSON.parse(readFileSync(join(profile, 'control.json'), 'utf8')) as { port: number; token: string };
    const res = await fetch(`http://127.0.0.1:${port}/sessions`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(201);
    const cdp = await chromium.connectOverCDP(((await res.json()) as { browserUrl: string }).browserUrl);
    const page = cdp.contexts()[0].pages()[0] ?? await cdp.contexts()[0].newPage();
    await page.goto(`${server.base}/a`);
    const run = (expr: string) => page.evaluate(`(() => { const t0 = performance.now(); return Promise.race([Promise.resolve().then(() => ${expr}).then(() => 'granted@' + Math.round(performance.now() - t0),
      (e) => 'err:' + e.name + '@' + Math.round(performance.now() - t0)), new Promise((r) => setTimeout(() => r('HANG'), 5000))]); })()`) as Promise<string>;
    for (const [name, expr] of [['display', 'navigator.mediaDevices.getDisplayMedia({ video: true })'], ['mic', 'navigator.mediaDevices.getUserMedia({ audio: true })']]) {
      const r = await run(expr);
      expect(r, name).toMatch(/^err:NotAllowedError@/);
      expect(Number(r.split('@')[1]), name).toBeLessThan(QUICK_MS);
    }
    expect(await run('document.documentElement.requestFullscreen()')).toMatch(/^granted@/);
    await cdp.close();
  } finally {
    const launcher = processLines(profile).filter((l) => l.includes('dist/launcher/cli.js')).map((l) => Number(l.trim().split(/\s+/)[0]))[0];
    if (launcher) process.kill(launcher, 'SIGTERM');
    await waitFor(() => processLines(profile).length === 0, '앱 프로세스가 모두 끝남', 30_000);
    await server.close();
  }
});
