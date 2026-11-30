import { mkdtempSync, readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type RunningApp, type StartOptions } from '../../src/launcher/app';

export const tempDir = (prefix = 'ab-') => mkdtempSync(join(tmpdir(), prefix));

/** AB_TEST_SHOW=1이면 창을 보이게 띄운다. 숨긴 창을 그리지 않는 환경(Linux Xvfb)에서 화면·스크린샷 확인용 */
/**
 * 앱을 띄운다. "에이전트 따라 보기"(기본 켬)는 세션이 생기면 화면을 그 세션으로 옮기므로, 화면을 다루는 기존 시험이
 * 흔들리지 않게 끈 채로 시작한다. 따라 보기 자체를 보는 시험은 keepFollow로 그대로 둔다(카드 20261120-follow-agents).
 */
export async function launch(options: Partial<StartOptions> & { keepFollow?: boolean } = {}): Promise<RunningApp> {
  const { keepFollow, ...rest } = options;
  const app = await startApp({ userDataDir: tempDir(), hidden: process.env.AB_TEST_SHOW !== '1', keepOutput: true, ...rest });
  if (!keepFollow) await setFollow(app, false);
  return app;
}

/** 패널의 "따라 보기" 스위치를 사람이 바꾼 것처럼 바꾼다 */
export async function setFollow(app: RunningApp, on: boolean): Promise<void> {
  const ui = await humanUi(app);
  await evaluate(app, ui.targetId, `window.humanApi.command({ cmd: 'follow', on: ${on} })`);
  await waitFor(async () => (await evaluate<boolean>(app, ui.targetId, `document.querySelector('#follow').checked === ${on}`)), `따라 보기 ${on ? '켬' : '끔'}`);
}

/** 브라우저 main에 살아 있는 에이전트 세션 id (spec-embedded-sessions E1) */
export async function sessionIds(app: RunningApp): Promise<string[]> {
  return (await app.request({ type: 'listSessions' }, 'sessions')).sessionIds;
}

/** 사람 창 왼쪽 영역에 지금 보이는 탭: 사람 탭이면 view 'human', 세션 탭이면 그 세션 id와 targetId (E2) */
export async function shown(app: RunningApp) {
  return app.request({ type: 'shownTab' }, 'shownTab');
}

export interface TargetInfo { targetId: string; type: string; url: string; title: string }

export async function targets(app: RunningApp): Promise<TargetInfo[]> {
  const r = await app.rawCdp.send('Target.getTargets');
  return r.targetInfos as TargetInfo[];
}

/** 원본 CDP로 대상 페이지에 붙어 식을 평가한다(테스트 전용, ADR-0002). */
export async function evaluate<T = unknown>(app: RunningApp, targetId: string, expression: string): Promise<T> {
  const { sessionId } = await app.rawCdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    const r = await app.rawCdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId as string);
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return (r.result as { value: T }).value;
  } finally {
    await app.rawCdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
  }
}

/** 조건이 참이 될 때까지 기다린다. */
export async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < until) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`기다렸지만 안 됨: ${what}${last ? ` (마지막 오류: ${String(last)})` : ''}`);
}

/** 브라우저 프로세스가 살아 있는지(신호 0으로 본다) */
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/**
 * 사람 창의 UI(주소창·탭 막대) 페이지. 시간을 넘으면 원인을 볼 수 있게 대상 목록·브라우저 프로세스 상태·런처 출력 끝을
 * 실패 글에 붙인다(카드 20261130-flaky-e2e-fix: 전체 실행에서만 드물게 UI가 안 뜬다)
 */
export async function humanUi(app: RunningApp, timeoutMs?: number): Promise<TargetInfo> {
  try {
    return await waitFor(async () => {
      if (!alive(app.browserPid)) return undefined; // 끝난 파이프에 쓰면 처리 안 된 오류가 난다: 기다림만 마저 끝낸다
      const t = (await targets(app)).find((x) => x.url.includes('/renderer/human/index.html'));
      return t && (await evaluate<boolean>(app, t.targetId, `!!document.querySelector('#address') && document.readyState === 'complete'`)) ? t : undefined;
    }, '사람 창 UI', timeoutMs);
  } catch (e) {
    const list = alive(app.browserPid)
      ? await Promise.race([targets(app).then((ts) => ts.map((x) => `${x.type} ${x.url}`).join(', ') || '(없음)', (err: unknown) => `(읽지 못함: ${String(err)})`),
        new Promise<string>((ok) => setTimeout(() => ok('(답 없음)'), 2_000))])
      : '(브라우저 없음)';
    throw new Error([String(e instanceof Error ? e.message : e), `대상: ${list}`,
      `브라우저 프로세스: ${alive(app.browserPid) ? '살아 있음' : '끝남'} (pid ${app.browserPid})`,
      `런처 출력 끝:\n${app.recentOutput().slice(-1_500) || '(없음)'}`].join('\n'), { cause: e });
  }
}

export interface SessionInfo { id: string; browserUrl: string }

/** 제어 파일의 토큰으로 세션을 만든다 */
export async function createSession(app: RunningApp): Promise<SessionInfo> {
  const { port, token } = JSON.parse(readFileSync(app.controlFile, 'utf8')) as { port: number; token: string };
  const res = await fetch(`http://127.0.0.1:${port}/sessions`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  if (res.status !== 201) throw new Error(`세션 생성 실패: ${res.status}`);
  return (await res.json()) as SessionInfo;
}

/** 아주 작은 CDP WebSocket 클라이언트(테스트용) */
export class CdpClient {
  private nextId = 1;
  private readonly waiters = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  readonly events: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString());
      if (m.id !== undefined) this.waiters.get(m.id)?.(m);
      else this.events.push(m);
    });
  }

  static connect(url: string): Promise<CdpClient> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url);
      ws.once('open', () => ok(new CdpClient(ws)));
      ws.once('error', fail);
      ws.once('unexpected-response', (_req, res) => fail(new Error(`HTTP ${res.statusCode}`)));
    });
  }

  /** 응답 전체(result 또는 error)를 돌려준다 */
  call(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
    const id = this.nextId++;
    return new Promise<{ result?: Record<string, unknown>; error?: { message: string } }>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error(`${method} 응답 없음`)), 10_000);
      this.waiters.set(id, (m) => { clearTimeout(timer); ok(m); });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** 성공을 기대하는 호출 */
  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const r = await this.call(method, params, sessionId);
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result ?? {};
  }

  close() { this.ws.close(); }
}

export interface ApprovalView { id: string; sessionId: string; host: string; kind: string; text: string }

/** 사람 창 패널의 승인 요청 목록(R12·R13) */
export async function approvals(app: RunningApp): Promise<ApprovalView[]> {
  return evaluate<ApprovalView[]>(app, (await humanUi(app)).targetId, `[...document.querySelectorAll('#approvals .approval')].map(a => ({ id: a.dataset.id, sessionId: a.dataset.sessionId, host: a.dataset.host, kind: a.dataset.kind, text: a.textContent }))`);
}

/** 승인 요청에 허용/거부를 누른다 */
export async function decide(app: RunningApp, id: string, choice: 'allow' | 'deny'): Promise<void> {
  await evaluate(app, (await humanUi(app)).targetId, `document.querySelector('#approvals .approval[data-id="${id}"] .${choice}').click()`);
}
