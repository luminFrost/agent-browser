import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSession, launch, sessionIds, waitFor } from './helpers';
import { McpClient } from './mcpClient';
import { AGENT_BROWSER_GUIDE, LOGIN_GUIDE_LINE } from '../../src/attach/attach';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

// 붙이기 명령(spec-claude-attach)을 개발 빌드(dist/attach/cli.js)로 확인한다. 묶은 앱 확인은 tests/dist
const CLI = join(__dirname, '..', '..', 'dist', 'attach', 'cli.js');
/** 창이 닫히기를 기다리는 최대 시간(A3: 5초 안) */
const CLOSE_WITHIN_MS = 5_000;

let app: RunningApp;
let server: TestServer;
const running: ChildProcess[] = [];
test.beforeEach(async () => { server = await startTestServer(); app = await launch(); });
test.afterEach(async () => {
  for (const p of running.splice(0)) p.kill('SIGKILL');
  await app.stop();
  await server.close();
});

const profileOf = (a: RunningApp) => join(a.controlFile, '..');
const agentWindows = async () => (await sessionIds(app)).length; // 세션 수(E1: 세션마다 창을 띄우지 않는다)

async function attach(opts: { cwd?: string; label?: string } = {}): Promise<McpClient> {
  const env: NodeJS.ProcessEnv = { ...process.env, AGENT_BROWSER_PROFILE: profileOf(app) };
  delete env.AGENT_BROWSER_LABEL;
  delete env.CLAUDE_PROJECT_DIR;
  if (opts.label !== undefined) env.AGENT_BROWSER_LABEL = opts.label;
  const proc = spawn(process.execPath, [CLI], { env, cwd: opts.cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  running.push(proc);
  return McpClient.over(proc);
}

const firstPageId = async (mcp: McpClient) => Number(/(\d+):/.exec(await mcp.tool('list_pages'))?.[1]);

test('A1: 붙이기 명령에 MCP로 navigate·snapshot을 보내면 새 세션에서 페이지가 열린다', async () => {
  expect(await agentWindows()).toBe(0);
  const mcp = await attach();
  const tools = await mcp.rpc('tools/list', {}) as { result?: { tools?: { name: string }[] } };
  expect(tools.result?.tools?.map((t) => t.name)).toEqual(expect.arrayContaining(['navigate_page', 'take_snapshot', 'list_pages']));
  expect(await agentWindows()).toBe(0); // ADR-0015: 도구를 쓰기 전에는 세션을 열지 않는다
  const pageId = await firstPageId(mcp);
  expect(await agentWindows()).toBe(1);
  await mcp.tool('navigate_page', { pageId, type: 'url', url: `${server.base}/a` });
  expect(await mcp.tool('take_snapshot', { pageId })).toMatch(/heading "A"/);
});

test('A2: 붙이기 명령 2개는 세션이 따로 생기고 서로의 탭이 보이지 않는다', async () => {
  const [a, b] = await Promise.all([attach(), attach()]);
  await Promise.all([a.tool('list_pages'), b.tool('list_pages')]);
  expect(await agentWindows()).toBe(2);
  await a.tool('navigate_page', { pageId: await firstPageId(a), type: 'url', url: `${server.base}/a` });
  await b.tool('navigate_page', { pageId: await firstPageId(b), type: 'url', url: `${server.base}/b` });
  const [pagesA, pagesB] = [await a.tool('list_pages'), await b.tool('list_pages')];
  expect(pagesA).toContain(`${server.base}/a`);
  expect(pagesA).not.toContain(`${server.base}/b`);
  expect(pagesB).toContain(`${server.base}/b`);
  expect(pagesB).not.toContain(`${server.base}/a`);
  expect(pagesA).not.toContain('/renderer/'); // 사람 창·머리줄 UI도 안 보인다
});

for (const [name, end] of [
  ['(가) stdin이 닫히면', (p: ChildProcess) => p.stdin!.end()],
  ['(나) SIGTERM이면', (p: ChildProcess) => p.kill('SIGTERM')],
  ['(다) SIGKILL로 강제 종료되면', (p: ChildProcess) => p.kill('SIGKILL')],
] as const) {
  test(`A3 ${name} 그 세션이 5초 안에 끝나고 다른 세션은 그대로다`, async () => {
    const [a, b] = await Promise.all([attach(), attach()]);
    await Promise.all([a.tool('list_pages'), b.tool('list_pages')]);
    expect(await agentWindows()).toBe(2);
    end(a.proc);
    await waitFor(async () => (await agentWindows()) === 1, '끝난 세션이 사라짐', CLOSE_WITHIN_MS);
    const pageId = await firstPageId(b);
    await b.tool('navigate_page', { pageId, type: 'url', url: `${server.base}/a` });
    expect(await b.tool('take_snapshot', { pageId })).toMatch(/heading "A"/);
  });
}

test('A5(개발 실행): 앱이 꺼져 있어도 연결과 도구 목록은 되고, 도구를 쓰면 이유를 답하며 연결은 남는다', async () => {
  const proc = spawn(process.execPath, [CLI], { env: { ...process.env, AGENT_BROWSER_PROFILE: join(profileOf(app), 'nowhere') }, stdio: ['pipe', 'pipe', 'ignore'] });
  running.push(proc);
  const mcp = await McpClient.over(proc);
  const count = async () => ((await mcp.rpc('tools/list', {})) as { result?: { tools?: unknown[] } }).result?.tools?.length ?? 0;
  expect(await count()).toBeGreaterThan(0);
  await expect(mcp.tool('list_pages')).rejects.toThrow(/꺼져 있다/);
  await expect(mcp.tool('list_pages')).rejects.toThrow(/꺼져 있다/); // 다시 불러도 답한다
  expect(await count()).toBeGreaterThan(0);
  expect(proc.exitCode).toBeNull();
});

test('F1(ADR-0015): 첫 도구 여러 개를 한꺼번에 불러도 세션은 하나만 열리고 모두 답한다', async () => {
  const mcp = await attach();
  const pages = await Promise.all([mcp.tool('list_pages'), mcp.tool('list_pages'), mcp.tool('list_pages')]);
  for (const p of pages) expect(p).toContain('about:blank');
  expect(await agentWindows()).toBe(1);
});

test('F2(ADR-0015): 도구를 한 번도 안 쓰고 끝내면 세션 없이 프로세스가 끝난다', async () => {
  const mcp = await attach();
  mcp.proc.stdin!.end();
  await waitFor(async () => mcp.proc.exitCode !== null || mcp.proc.signalCode !== null, '붙이기 명령이 끝남', CLOSE_WITHIN_MS);
  expect(await agentWindows()).toBe(0);
});

test('B5(spec-company-setup): initialize 응답 안내에 agent-browser 사용 안내가 앞에 붙고 원래 안내는 남는다', async () => {
  const direct = await McpClient.start((await createSession(app)).browserUrl);
  const original = direct.initResult.instructions;
  direct.stop();
  const mcp = await attach();
  const instructions = mcp.initResult.instructions ?? '';
  expect(instructions.startsWith(AGENT_BROWSER_GUIDE)).toBe(true);
  if (original) expect(instructions).toContain(original);
  // 안내를 붙여도 도구는 그대로 쓴다
  expect(await mcp.tool('list_pages')).toContain('about:blank');
});

test('C2(20261201-login-guide): 붙이기 명령으로 받은 initialize 안내에 로그인 화면 줄이 그대로 들어 있다', async () => {
  const mcp = await attach();
  const lines = (mcp.initResult.instructions ?? '').split('\n');
  // 전제: 줄 자체가 비어 있지 않고 로그인 안내다(빈 상수로 헛통과하지 않게)
  expect(LOGIN_GUIDE_LINE).toMatch(/로그인 화면.*사람 창에서.*같은 주소를 다시/);
  expect(lines).toContain(LOGIN_GUIDE_LINE);
});

test('L1: 붙이기 명령의 세션 이름은 실행 폴더(Claude Code 프로젝트) 이름, AGENT_BROWSER_LABEL이 있으면 그것', async () => {
  const project = join(mkdtempSync(join(tmpdir(), 'ab-proj-')), 'agent-office');
  mkdirSync(project);
  await (await attach({ cwd: project })).tool('list_pages');
  await (await attach({ cwd: project, label: '주문 관리' })).tool('list_pages');
  const { port, token } = JSON.parse(readFileSync(app.controlFile, 'utf8')) as { port: number; token: string };
  const list = (await (await fetch(`http://127.0.0.1:${port}/sessions`, { headers: { authorization: `Bearer ${token}` } })).json()) as { sessions: { label?: string }[] };
  expect(list.sessions.map((x) => x.label).sort()).toEqual(['agent-office', '주문 관리'].sort());
});
