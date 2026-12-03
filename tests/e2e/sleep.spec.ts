import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, humanUi, evaluate, sessionIds, waitFor, CdpClient, approvals, type SessionInfo } from './helpers';
import { McpClient } from './mcpClient';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

// 쉬는 에이전트 세션 자동 정리(docs/spec-session-sleep.md, 작업 20261203-session-sleep)
const CLI = join(__dirname, '..', '..', 'dist', 'attach', 'cli.js');
/** 시험용 쉬는 기준(실제는 30분) */
const SHORT_IDLE_MS = 1_500;
/** 잠들지 않아야 할 때 지켜보는 시간: 기준의 세 배 */
const WATCH_MS = SHORT_IDLE_MS * 3;
/** 잠들기를 기다리는 최대 시간 */
const SLEEP_WITHIN_MS = SHORT_IDLE_MS * 4;

let app: RunningApp | undefined;
let server: TestServer;
const cleanups: (() => void)[] = [];
test.beforeEach(async () => { server = await startTestServer(); });
test.afterEach(async () => {
  for (const c of cleanups.splice(0)) c();
  await app?.stop();
  app = undefined;
  await server.close();
});

const control = () => JSON.parse(readFileSync(app!.controlFile, 'utf8')) as { port: number; token: string };

/** 붙잡은 세션(POST /sessions?hold=1): 붙이기 명령이 쓰는 길 */
async function hold(): Promise<{ info: SessionInfo; drop: () => void }> {
  const { port, token } = control();
  const held = await new Promise<{ info: SessionInfo; drop: () => void }>((ok, fail) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/sessions?hold=1', method: 'POST', headers: { authorization: `Bearer ${token}` } }, (res) => {
      let buf = '';
      res.on('data', (d: Buffer) => { buf += d.toString(); const i = buf.indexOf('\n'); if (i >= 0) ok({ info: JSON.parse(buf.slice(0, i)) as SessionInfo, drop: () => req.destroy() }); });
      res.on('error', () => undefined);
    });
    req.on('error', fail);
    req.end();
  });
  cleanups.push(held.drop);
  return held;
}

const listed = async () => {
  const { port, token } = control();
  const r = await fetch(`http://127.0.0.1:${port}/sessions`, { headers: { authorization: `Bearer ${token}` } });
  return ((await r.json()) as { sessions: { id: string }[] }).sessions.map((s) => s.id);
};

interface Row { asleep: boolean; state: string; activity: string; tabs: number; view: boolean }
/** 사람 창 패널의 세션 줄 */
async function row(id: string): Promise<Row | undefined> {
  return evaluate<Row | undefined>(app!, (await humanUi(app!)).targetId, `(() => {
    const li = document.querySelector('#sessions li.session[data-session-id="${id}"]');
    if (!li) return undefined;
    return { asleep: li.dataset.asleep === '1', state: li.querySelector('.state')?.textContent ?? '',
      activity: li.querySelector('.last-activity')?.textContent ?? '', tabs: li.querySelectorAll('.tab-url').length,
      view: !li.querySelector('button.view')?.disabled };
  })()`);
}
const waitAsleep = (id: string, asleep: boolean, within = SLEEP_WITHIN_MS) =>
  waitFor(async () => { const r = await row(id); return r?.asleep === asleep && (asleep ? r.tabs === 0 : r.tabs > 0) ? r : undefined; }, `${id} ${asleep ? '잠듦' : '깨어남'}`, within);

/** 세션의 브라우저 웹소켓에 붙는다(깨운다) */
async function connect(info: SessionInfo): Promise<CdpClient> {
  const v = (await (await fetch(`${info.browserUrl}json/version`)).json()) as { webSocketDebuggerUrl: string };
  const c = await CdpClient.connect(v.webSocketDebuggerUrl);
  cleanups.push(() => c.close());
  return c;
}
const pages = async (c: CdpClient) => ((await c.send('Target.getTargets')).targetInfos as { type: string; url: string; targetId: string }[]).filter((t) => t.type === 'page');
const view = async (sessionId: string | null) =>
  evaluate(app!, (await humanUi(app!)).targetId, `window.humanApi.command({ cmd: 'view', sessionId: ${sessionId === null ? 'null' : `'${sessionId}'`} })`);

test('S1: 붙잡은 세션은 잠든 채 시작한다 — browserUrl이 오고, 탭이 없고, 패널에 잠듦, 목록에는 있다', async () => {
  app = await launch({ idleSleepMs: 60_000 });
  const before = (await app.rawCdp.send('Target.getTargets')).targetInfos as { type: string }[];
  const { info } = await hold();
  expect(info.browserUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
  const r = await waitFor(() => row(info.id), '패널의 세션 줄');
  expect(r).toMatchObject({ asleep: true, state: '잠듦', tabs: 0 });
  expect(await listed()).toContain(info.id);
  expect(await sessionIds(app)).toContain(info.id);
  const after = (await app.rawCdp.send('Target.getTargets')).targetInfos as { type: string }[];
  expect(after.filter((t) => t.type === 'page').length, '탭이 새로 생기지 않음').toBe(before.filter((t) => t.type === 'page').length);
});

test('S2: 처음 접속하면 깨어나 탭 1개가 생기고 명령이 된다. 동시에 두 번 접속해도 탭 묶음은 하나다', async () => {
  app = await launch({ idleSleepMs: 60_000 });
  const { info } = await hold();
  await waitAsleep(info.id, true);
  // /json/version만 물어도 깨어난다(웹소켓에 붙기 전)
  const other = await hold();
  await waitAsleep(other.info.id, true);
  expect((await fetch(`${other.info.browserUrl}json/version`)).status).toBe(200);
  expect((await row(other.info.id))?.tabs, '/json/version 응답 뒤 탭 1개').toBe(1);
  // 동시에 두 연결
  const [c1, c2] = await Promise.all([connect(info), connect(info)]);
  const r = await waitAsleep(info.id, false);
  expect(r.state).toBe('깨어 있음');
  expect(r.tabs).toBe(1);
  expect((await pages(c1)).length).toBe(1);
  expect((await pages(c2)).length).toBe(1);
  const { targetId } = (await pages(c1))[0];
  const { sessionId } = await c1.send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string };
  await c1.send('Page.navigate', { url: `${server.base}/a` }, sessionId);
  await waitFor(async () => (await pages(c1))[0]?.url === `${server.base}/a`, '이동');
});

test('S2: 깨우기를 다시 보내도(앞 깨우기가 시간 초과로 실패한 뒤 등) 탭 묶음이 하나뿐이고 같은 첫 탭으로 답한다', async () => {
  app = await launch({ idleSleepMs: 60_000 });
  const { info } = await hold();
  await waitAsleep(info.id, true);
  const first = await app.request({ type: 'createSession', sessionId: info.id }, 'sessionCreated');
  const again = await app.request({ type: 'createSession', sessionId: info.id }, 'sessionCreated');
  expect(again.targetId).toBe(first.targetId);
  expect((await waitAsleep(info.id, false)).tabs).toBe(1);
});

test('S3: 명령이 계속 오면 잠들지 않고, 기준 시간 동안 없으면 탭이 닫히고 연결이 끊기며 잠든다', async () => {
  app = await launch({ idleSleepMs: SHORT_IDLE_MS });
  const { info } = await hold();
  const c = await connect(info);
  await waitAsleep(info.id, false);
  // 기준의 세 배 동안 명령을 보낸다 → 깨어 있다
  const until = Date.now() + WATCH_MS;
  while (Date.now() < until) {
    await c.send('Target.getTargets');
    await new Promise((r) => setTimeout(r, SHORT_IDLE_MS / 5));
  }
  expect((await row(info.id))?.asleep, '명령이 오는 동안은 깨어 있음').toBe(false);
  const closed = new Promise<void>((r) => c.ws.once('close', () => r()));
  await waitAsleep(info.id, true);
  await Promise.race([closed, new Promise((_, fail) => setTimeout(() => fail(new Error('에이전트 연결이 끊기지 않음')), 2_000))]);
  expect(await listed()).toContain(info.id);
});

test('S4: 잠든 뒤 붙이기 명령의 MCP 도구를 다시 부르면 /mcp 다시 연결 없이 깨어나 이어 쓴다', async () => {
  app = await launch({ idleSleepMs: SHORT_IDLE_MS });
  const env: NodeJS.ProcessEnv = { ...process.env, AGENT_BROWSER_PROFILE: join(app.controlFile, '..') };
  delete env.AGENT_BROWSER_LABEL;
  const proc: ChildProcess = spawn(process.execPath, [CLI], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  cleanups.push(() => proc.kill('SIGKILL'));
  const mcp = await McpClient.over(proc);
  const id = await waitFor(async () => (await listed())[0], '붙이기 세션');
  expect((await row(id))?.asleep, 'MCP를 켜기만 하면 잠든 채').toBe(true);
  expect(await mcp.tool('list_pages')).toContain('about:blank');
  await waitAsleep(id, false);
  await waitAsleep(id, true); // 기준 시간 동안 도구를 부르지 않음
  const pageId = Number(/(\d+):/.exec(await mcp.tool('list_pages'))?.[1]);
  await mcp.tool('navigate_page', { pageId, type: 'url', url: `${server.base}/a` });
  expect(await mcp.tool('take_snapshot', { pageId })).toMatch(/heading "A"/);
  expect((await row(id))?.asleep).toBe(false);
  expect(await listed()).toEqual([id]);
});

test('S5: 사람이 보고 있는 세션은 기준 시간이 지나도 잠들지 않고, 보기를 끝내면 그때부터 세어 잠든다', async () => {
  app = await launch({ idleSleepMs: SHORT_IDLE_MS });
  const { info } = await hold();
  await connect(info);
  await waitAsleep(info.id, false);
  await view(info.id);
  await waitFor(async () => (await evaluate<boolean>(app!, (await humanUi(app!)).targetId, `document.querySelector('#sessions li.session[data-session-id="${info.id}"]').classList.contains('viewing')`)), '보는 중');
  await new Promise((r) => setTimeout(r, WATCH_MS));
  expect((await row(info.id))?.asleep, '보는 동안은 깨어 있음').toBe(false);
  await view(null);
  const left = Date.now();
  await waitAsleep(info.id, true);
  expect(Date.now() - left, `보기를 끝낸 뒤 다시 센다(바로 잠들지 않음): ${Date.now() - left}ms`).toBeGreaterThanOrEqual(SHORT_IDLE_MS / 2);
});

test('S5: 허용을 기다리는 폼 제출이 있으면 잠들지 않는다', async () => {
  app = await launch({ idleSleepMs: SHORT_IDLE_MS });
  const { info } = await hold();
  const c = await connect(info);
  const { targetId } = (await pages(c))[0];
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string };
  await c.send('Page.navigate', { url: `${server.base}/form` }, sessionId);
  await waitFor(async () => (await pages(c))[0]?.url === `${server.base}/form`, '폼 페이지');
  await c.send('Runtime.evaluate', { expression: `setTimeout(() => document.querySelector('#submit').click(), 0)` }, sessionId);
  await waitFor(async () => (await approvals(app!)).some((x) => x.sessionId === info.id) || undefined, '승인 요청');
  await new Promise((r) => setTimeout(r, WATCH_MS));
  expect((await row(info.id))?.asleep, '허용을 기다리는 동안은 깨어 있음').toBe(false);
});

test('S6: 패널에 깨어 있음·잠듦과 마지막 활동 시각이 보이고, "쉬는 세션 모두 잠재우기"는 보는 세션을 건너뛴다. 잠든 세션의 멈추기는 세션을 끝낸다', async () => {
  app = await launch({ idleSleepMs: 60_000 });
  const a = await hold();
  const b = await hold();
  await connect(a.info);
  await connect(b.info);
  const ra = await waitAsleep(a.info.id, false);
  await waitAsleep(b.info.id, false);
  expect(ra.activity).toMatch(/^마지막 활동 \d{2}:\d{2}$/);
  await view(b.info.id);
  const ui = (await humanUi(app)).targetId;
  await evaluate(app, ui, `document.querySelector('#sleep-idle').click()`);
  await waitAsleep(a.info.id, true, 5_000);
  expect((await row(b.info.id))?.asleep, '보는 세션은 건너뜀').toBe(false);
  const ra2 = await row(a.info.id);
  expect(ra2).toMatchObject({ state: '잠듦', view: false });
  expect(ra2!.activity).toMatch(/^마지막 활동 \d{2}:\d{2}$/);
  await evaluate(app, ui, `document.querySelector('#sessions li.session[data-session-id="${a.info.id}"] button.stop').click()`);
  await waitFor(async () => !(await listed()).includes(a.info.id), '잠든 세션 멈추기 → 끝남');
  expect(await row(a.info.id)).toBeUndefined();
});

test('S7: 잠든 세션도 붙잡은 연결이 끊기면 끝나고, 잠든 세션만 있으면 사람이 끌 때 묻지 않는다', async () => {
  process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'cancel'; // 물으면 취소되어 꺼지지 않는다
  app = await launch({ idleSleepMs: 60_000 });
  const a = await hold();
  await waitAsleep(a.info.id, true);
  a.drop();
  await waitFor(async () => !(await listed()).includes(a.info.id), '끊긴 잠든 세션이 끝남');
  await waitFor(async () => (await row(a.info.id)) === undefined || undefined, '패널에서 사라짐');
  await hold();
  await waitFor(async () => (await listed()).length === 1 || undefined, '잠든 세션 하나');
  const exited = app.exited;
  const before = (await app.request({ type: 'quitPrompts' }, 'quitPrompts')).count;
  await app.request({ type: 'humanQuit', via: 'menu' }, 'done').catch(() => undefined);
  await Promise.race([exited, new Promise((_, fail) => setTimeout(() => fail(new Error('잠든 세션만 있는데 꺼지지 않음(물었음)')), 10_000))]);
  expect(before).toBe(0);
  app = undefined;
});
