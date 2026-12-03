import { describe, expect, it } from 'vitest';
import { AGENT_BROWSER_GUIDE, LOGIN_GUIDE_LINE, sessionLabel, APP_READY_WAIT_MS, connect, initializeId, mcpArgs, withGuide, type AttachDeps, type HeldSession } from './attach';

const CONTROL = { port: 1234, token: 't' };
const held = (id = 's1'): HeldSession => ({ id, browserUrl: `http://127.0.0.1:9/${id}/`, close: () => undefined, closed: new Promise(() => undefined) });

/** 흉내 낸 앱: 켜져 있는지, 켜라고 하면 언제 준비되는지. sleep만 시간을 흐르게 한다 */
function world(opts: { running?: boolean; staleFile?: boolean; readyAfterMs?: number } = {}) {
  const s = { t: 0, running: opts.running ?? false, started: 0, readyAt: undefined as number | undefined, opened: 0 };
  const tick = () => { if (s.readyAt !== undefined && s.t >= s.readyAt) s.running = true; };
  const deps: AttachDeps = {
    readControl: () => { tick(); return s.running || opts.staleFile ? CONTROL : undefined; },
    openSession: async () => { tick(); if (!s.running) return 'unreachable'; s.opened++; return held(); },
    startApp: () => { s.started++; if (opts.readyAfterMs !== undefined) s.readyAt = s.t + opts.readyAfterMs; },
    sleep: async (ms) => { s.t += ms; },
    now: () => s.t,
  };
  return { s, deps };
}

describe('붙이기: 앱 찾기·켜기 (spec-claude-attach A1·A5)', () => {
  it('앱이 켜져 있으면 켜지 않고 바로 붙잡은 세션을 연다', async () => {
    const w = world({ running: true });
    const h = await connect(w.deps);
    expect(h.id).toBe('s1');
    expect(w.s.started).toBe(0);
    expect(w.s.opened).toBe(1);
  });

  it('앱이 꺼져 있으면(제어 파일 없음) 한 번 켜고 준비되면 붙는다', async () => {
    const w = world({ readyAfterMs: 3_000 });
    await connect(w.deps);
    expect(w.s.started).toBe(1);
    expect(w.s.opened).toBe(1);
    expect(w.s.t).toBeLessThan(APP_READY_WAIT_MS);
  });

  it('제어 파일이 남아 있지만 앱이 죽었으면(연결 거부) 켜고 붙는다', async () => {
    const w = world({ staleFile: true, readyAfterMs: 1_000 });
    await connect(w.deps);
    expect(w.s.started).toBe(1);
    expect(w.s.opened).toBe(1);
  });

  it('15초 안에 준비되지 않으면 이유가 담긴 오류로 끝난다', async () => {
    const w = world({ readyAfterMs: APP_READY_WAIT_MS + 1_000 });
    await expect(connect(w.deps)).rejects.toThrow(/15초/);
    expect(w.s.started).toBe(1);
    expect(w.s.t).toBeGreaterThanOrEqual(APP_READY_WAIT_MS);
  });
});

describe('함께 넣은 chrome-devtools-mcp 인자 (spec-claude-attach A7)', () => {
  it('browserUrl을 주고, Google로 보내는 사용 통계와 CrUX 조회를 끈다', () => {
    const args = mcpArgs('http://127.0.0.1:5/x/');
    expect(args).toEqual(expect.arrayContaining(['--no-usage-statistics', '--no-performance-crux']));
    expect(args[args.indexOf('--browserUrl') + 1]).toBe('http://127.0.0.1:5/x/');
  });
});

describe('쓸 때 알 것을 initialize 응답에 덧붙임 (spec-company-setup B5)', () => {
  const init = (instructions?: string) => JSON.stringify({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' }, ...(instructions ? { instructions } : {}) } });

  it('initialize 응답에 안내를 앞에 붙이고 원래 안내는 남긴다', () => {
    const out = JSON.parse(withGuide(init('원래 안내'), new Set([0]))) as { result: { instructions: string } };
    expect(out.result.instructions.startsWith(AGENT_BROWSER_GUIDE)).toBe(true);
    expect(out.result.instructions).toContain('원래 안내');
  });

  it('원래 안내가 없어도 안내가 들어간다', () => {
    const out = JSON.parse(withGuide(init(), new Set([0]))) as { result: { instructions: string } };
    expect(out.result.instructions).toBe(AGENT_BROWSER_GUIDE);
  });

  it('U4: 안내는 한 번 붙이고 그 id를 잊는다(같은 id가 다시 와도 붙이지 않는다)', () => {
    const ids = new Set<number | string>([0]);
    withGuide(init(), ids);
    expect(ids.has(0)).toBe(false);
    expect(withGuide(init(), ids)).toBe(init());
  });

  it('U3: 서비스 워커를 거친 POST도 묻지 않는다는 한계가 안내에 있다(ADR-0007)', () => {
    expect(AGENT_BROWSER_GUIDE).toMatch(/서비스 워커/);
  });

  it('initialize가 아닌 응답·알림·JSON이 아닌 줄은 그대로 둔다', () => {
    const other = JSON.stringify({ jsonrpc: '2.0', id: 5, result: { content: [] } });
    expect(withGuide(other, new Set([0]))).toBe(other);
    expect(withGuide('not json', new Set([0]))).toBe('not json');
    const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/x' });
    expect(withGuide(note, new Set([0]))).toBe(note);
  });

  it('클라이언트가 보낸 initialize 요청의 id를 알아낸다', () => {
    expect(initializeId(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'initialize', params: {} }))).toBe(7);
    expect(initializeId(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/list' }))).toBeUndefined();
    expect(initializeId('garbage')).toBeUndefined();
  });

  it('C1(20261201-login-guide): 로그인 화면이면 직접 로그인하지 않고 사람에게 사람 창 로그인을 부탁한 뒤 다시 연다는 줄이 안내에 있다', () => {
    const lines = AGENT_BROWSER_GUIDE.split('\n');
    expect(lines).toContain(LOGIN_GUIDE_LINE);
    for (const must of ['로그인 화면', '비밀번호', '인증 코드', '제출하지 않는다', '어느 사이트', '사람 창에서', '로그인해 달라고', '같은 주소를 다시', '공유']) expect(LOGIN_GUIDE_LINE).toContain(must);
  });

  it('S4(20261203-session-sleep): 30분 쉬면 탭이 닫히고 다음 호출에서 빈 탭으로 다시 열리니 list_pages로 다시 보라는 줄이 있다', () => {
    const line = AGENT_BROWSER_GUIDE.split('\n').find((l) => l.includes('30분'));
    expect(line).toBeDefined();
    for (const must of ['탭이 닫', '다시 연결하지 않아도', 'list_pages', '페이지 번호']) expect(line).toContain(must);
  });

  it('안내에 이 브라우저를 쓸 때 알아야 할 것이 있다', () => {
    for (const must of ['agent-browser', '이 세션 전용 탭', '사람 창 안', '패널에서 이 세션을 멈췄거나', 'new_page', 'select_page', '사람', '허용', 'emulate', '/mcp', 'fetch', '스스로 판단']) expect(AGENT_BROWSER_GUIDE).toContain(must);
  });
});

describe('세션 이름 정하기 (카드 20261120-session-labels L1)', () => {
  it('AGENT_BROWSER_LABEL이 있으면 그것', () => {
    expect(sessionLabel({ AGENT_BROWSER_LABEL: ' 주문 관리 ' }, '/Users/me/work/agent-office')).toBe('주문 관리');
  });
  it('없으면 Claude Code가 넘겨준 프로젝트 폴더(CLAUDE_PROJECT_DIR) 이름', () => {
    expect(sessionLabel({ CLAUDE_PROJECT_DIR: '/Users/me/work/agent-office' }, '/')).toBe('agent-office');
    expect(sessionLabel({ AGENT_BROWSER_LABEL: '주문 관리', CLAUDE_PROJECT_DIR: '/Users/me/work/agent-office' }, '/')).toBe('주문 관리');
  });
  it('그것도 없으면 실행 폴더 이름', () => {
    expect(sessionLabel({}, '/Users/me/work/agent-office')).toBe('agent-office');
    expect(sessionLabel({ AGENT_BROWSER_LABEL: '  ' }, '/Users/me/work/agent-office')).toBe('agent-office');
  });
  it('폴더 이름도 없으면(루트) 이름 없음', () => {
    expect(sessionLabel({}, '/')).toBeUndefined();
  });
});
