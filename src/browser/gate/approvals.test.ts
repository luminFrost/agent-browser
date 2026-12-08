import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalQueue, approvalNotice, approvalOrigin, approvalTimeoutMs, DEFAULT_APPROVAL_TIMEOUT_MS, UNKNOWN_HOST } from './approvals';
import type { ApprovalView } from '../../shared/approval';

const req = { sessionId: 's1', scheme: 'https:', host: 'example.test:443', kind: 'form' as const };

describe('승인 요청 시간 제한·알림 (카드 20261122-approval-attention)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => { vi.useRealTimers(); });

  it('P4: 정한 시간 동안 답이 없으면 거부로 끝나고 줄에서 빠진다. 줄에 끝나는 시각이 있다', async () => {
    const changes: ApprovalView[][] = [];
    const q = new ApprovalQueue((v) => changes.push(v), { timeoutMs: 60_000 });
    const result = q.ask(req, 7);
    expect(q.views()[0].expiresAt).toBe(1_000_000 + 60_000);
    vi.advanceTimersByTime(59_999);
    expect(q.views()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await expect(result).resolves.toBe(false);
    expect(q.views()).toEqual([]);
  });

  it('P4: 먼저 답하면 시간이 지나도 다시 끝나지 않는다', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const result = q.ask(req, 7);
    q.decide(q.views()[0].id, true);
    await expect(result).resolves.toBe(true);
    vi.advanceTimersByTime(120_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('P1: 새 카드마다 한 번 알린다(결정·취소로는 알리지 않는다)', () => {
    const added: ApprovalView[] = [];
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000, onAdded: (v) => added.push(v) });
    void q.ask(req, 7);
    void q.ask({ ...req, kind: 'download', detail: 'a.zip' }, 8);
    q.flush(); // 사람 창 갱신 뒤에 알린다
    q.cancelContents(7);
    q.flush();
    expect(added.map((v) => v.kind)).toEqual(['form', 'download']);
  });

  it('P1: 알림 문구에 세션 이름(없으면 id)·호스트·종류가 들어간다', () => {
    const view: ApprovalView = { id: '1', sessionId: 's1', scheme: 'https:', host: 'shop.test', kind: 'download', detail: '주문.xlsx', expiresAt: 0, ids: ['1'], count: 1, key: 'k' };
    expect(approvalNotice(view, '주문 관리')).toEqual({ title: '승인 요청 · 주문 관리', body: 'shop.test · 다운로드 (주문.xlsx)' });
    expect(approvalNotice({ ...view, kind: 'form', detail: undefined }, undefined)).toEqual({ title: '승인 요청 · s1', body: 'shop.test · 폼 제출' });
  });

  it('P4: 시간은 AGENT_BROWSER_APPROVAL_TIMEOUT_MS로 바꾸고, 없거나 잘못되면 기본 10분', () => {
    expect(DEFAULT_APPROVAL_TIMEOUT_MS).toBe(10 * 60_000);
    expect(approvalTimeoutMs({})).toBe(DEFAULT_APPROVAL_TIMEOUT_MS);
    expect(approvalTimeoutMs({ AGENT_BROWSER_APPROVAL_TIMEOUT_MS: '3000' })).toBe(3000);
    expect(approvalTimeoutMs({ AGENT_BROWSER_APPROVAL_TIMEOUT_MS: '0' })).toBe(DEFAULT_APPROVAL_TIMEOUT_MS);
    expect(approvalTimeoutMs({ AGENT_BROWSER_APPROVAL_TIMEOUT_MS: 'x' })).toBe(DEFAULT_APPROVAL_TIMEOUT_MS);
  });
});

describe('같은 승인 요청 묶기 (작업 20261208-approval-group)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => { vi.useRealTimers(); });

  it('G1: 같은 세션·호스트·종류의 요청 3건은 카드 1장, 개수 3. 그 카드의 id들로 허용하면 3건 모두 허용', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const results = [q.ask(req, 7), q.ask(req, 7), q.ask(req, 8)];
    const views = q.views();
    expect(views).toHaveLength(1);
    expect(views[0].count).toBe(3);
    expect(views[0].ids).toHaveLength(3);
    q.decideAll(views[0].ids, true);
    await expect(Promise.all(results)).resolves.toEqual([true, true, true]);
    expect(q.views()).toEqual([]);
  });

  it('G2: 거부하면 묶인 요청 모두 거부', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const results = [q.ask(req, 7), q.ask(req, 7)];
    q.decideAll(q.views()[0].ids, false);
    await expect(Promise.all(results)).resolves.toEqual([false, false]);
  });

  it('G3: 사람이 본 id들에만 답한다. 그 뒤에 낀 요청은 카드(1건)로 남는다', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const seen = [q.ask(req, 7), q.ask(req, 7), q.ask(req, 7)];
    const shownIds = q.views()[0].ids;
    const late = q.ask(req, 7);
    expect(q.views()[0].count).toBe(4);
    q.decideAll(shownIds, true);
    await expect(Promise.all(seen)).resolves.toEqual([true, true, true]);
    const rest = q.views();
    expect(rest).toHaveLength(1);
    expect(rest[0].count).toBe(1);
    q.decideAll(rest[0].ids, false);
    await expect(late).resolves.toBe(false);
  });

  it('G4: 다른 세션·호스트(포트만 달라도)·종류·파일 이름은 따로 카드', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    void q.ask(req, 7);
    void q.ask({ ...req, sessionId: 's2' }, 9);
    void q.ask({ ...req, host: 'example.test:8443' }, 7);
    void q.ask({ ...req, kind: 'download', detail: 'a.zip' }, 7);
    void q.ask({ ...req, kind: 'download', detail: 'b.zip' }, 7);
    void q.ask({ ...req, kind: 'download', detail: 'a.zip' }, 7);
    expect(q.views().map((v) => v.count)).toEqual([1, 1, 1, 2, 1]);
  });

  it('G5: 알림은 카드가 생길 때 한 번. 같은 묶음에 더 와도 다시 알리지 않는다. 카드가 사라진 뒤 새로 오면 다시 알린다', () => {
    const added: ApprovalView[] = [];
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000, onAdded: (v) => added.push(v) });
    void q.ask(req, 7);
    q.flush();
    void q.ask(req, 7);
    void q.ask(req, 7);
    q.flush();
    expect(added).toHaveLength(1);
    q.decideAll(q.views()[0].ids, false);
    void q.ask(req, 7);
    q.flush();
    expect(added).toHaveLength(2);
  });

  it('G6: 시간 초과는 요청마다. 먼저 온 것이 끝나면 개수가 줄고, 카드의 남은 시간은 가장 이른 것', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const first = q.ask(req, 7);
    vi.advanceTimersByTime(20_000);
    void q.ask(req, 7);
    expect(q.views()[0].expiresAt).toBe(1_000_000 + 60_000);
    vi.advanceTimersByTime(40_000);
    await expect(first).resolves.toBe(false);
    expect(q.views()[0].count).toBe(1);
    expect(q.views()[0].expiresAt).toBe(1_000_000 + 20_000 + 60_000);
  });

  it('G7: 요청을 낸 쪽이 취소하면(signal) 그 요청만 거부로 끝나고 카드 개수가 준다', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const c = new AbortController();
    const gone = q.ask(req, 7, c.signal);
    void q.ask(req, 7);
    c.abort();
    await expect(gone).resolves.toBe(false);
    expect(q.views()[0].count).toBe(1);
  });

  it('5-1: 프로토콜만 다른 요청(같은 호스트의 http와 https)은 따로 카드(자체 검토 지적, 사람 결정 2026-12-08)', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    void q.ask({ ...req, host: 'example.test' }, 7);
    void q.ask({ ...req, host: 'example.test', scheme: 'http:' }, 7);
    expect(q.views().map((v) => [v.scheme, v.count])).toEqual([['https:', 1], ['http:', 1]]);
  });

  it('알림 문구: 암호화하지 않는 http면 호스트 앞에 http://를 붙여 https 카드와 구별한다', () => {
    const view: ApprovalView = { id: '1', sessionId: 's1', scheme: 'http:', host: 'shop.test', kind: 'form', expiresAt: 0, ids: ['1'], count: 1, key: 'k' };
    expect(approvalNotice(view, undefined).body).toBe('http://shop.test · 폼 제출');
    expect(approvalNotice({ ...view, scheme: 'https:' }, undefined).body).toBe('shop.test · 폼 제출');
  });

  it('알림 전에 요청이 끝나면(onChange 안에서 결정) 빈 카드로 알리거나 멈추지 않고 알리지 않는다', () => {
    const added: ApprovalView[] = [];
    const q: ApprovalQueue = new ApprovalQueue((v) => { if (v.length) q.decideAll(v[0].ids, false); }, { timeoutMs: 60_000, onAdded: (v) => added.push(v) });
    void q.ask(req, 7);
    expect(() => q.flush()).not.toThrow();
    expect(added).toEqual([]);
  });

  it('G3: 사람이 답한 뒤(answer) 같은 묶음에 남은 요청이 있으면 그 카드를 다시 알린다. 시간 초과·탭 닫힘으로 줄 때는 알리지 않는다', () => {
    const added: ApprovalView[] = [];
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000, onAdded: (v) => added.push(v) });
    void q.ask(req, 7);
    void q.ask(req, 7);
    q.flush();
    const shown = q.views()[0].ids;
    void q.ask(req, 7);
    void q.ask(req, 8);
    q.flush();
    expect(added).toHaveLength(1);
    q.answer(shown, true);
    q.flush();
    expect(added.map((v) => v.count)).toEqual([2, 2]);
    q.cancelContents(8);
    q.flush();
    expect(added).toHaveLength(2);
    q.answer(q.views()[0].ids, false);
    q.flush();
    expect(added).toHaveLength(2);
  });

  it('탭 닫힘은 그 탭의 요청만 끝내고 개수가 준다', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    void q.ask(req, 7);
    void q.ask(req, 8);
    q.cancelContents(7);
    expect(q.views()[0].count).toBe(1);
  });
});

describe('승인 카드의 출처 (작업 20261208-approval-group, 자체 검토 2회차·검증 1회차 지적)', () => {
  it('보통 주소는 그 주소의 프로토콜·호스트', () => {
    expect(approvalOrigin('https://a.test:8443/x', 'https://page.test')).toEqual({ scheme: 'https:', host: 'a.test:8443' });
  });
  it('blob:·filesystem: 주소는 안에 든 출처(그 파일을 만든 출처)', () => {
    expect(approvalOrigin('blob:https://a.test/0f3c', 'https://other.test')).toEqual({ scheme: 'https:', host: 'a.test' });
    expect(approvalOrigin('blob:http://evil.test:81/9a', 'https://other.test')).toEqual({ scheme: 'http:', host: 'evil.test:81' });
    expect(approvalOrigin('filesystem:https://a.test/temporary/f.txt', 'https://other.test')).toEqual({ scheme: 'https:', host: 'a.test' });
  });
  it('data: 주소처럼 출처가 없으면 다운로드를 시작한 출처(탭의 최상위 페이지가 아니라 시작한 프레임)', () => {
    expect(approvalOrigin('data:text/csv,a', 'https://evil.test')).toEqual({ scheme: 'https:', host: 'evil.test' });
    expect(approvalOrigin('data:text/csv,a', 'http://b.test:82')).toEqual({ scheme: 'http:', host: 'b.test:82' });
  });
  it('시작한 출처도 없거나 불투명(null)하면 호스트를 "알 수 없음"으로 둔다', () => {
    expect(approvalOrigin('data:text/csv,a', 'null')).toEqual({ scheme: 'data:', host: UNKNOWN_HOST });
    expect(approvalOrigin('data:text/csv,a', '')).toEqual({ scheme: 'data:', host: UNKNOWN_HOST });
  });
  it('출처를 모르는 요청끼리는 묶지 않는다(서로 다른 사이트일 수 있다)', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const unknown = { sessionId: 's1', scheme: 'data:', host: UNKNOWN_HOST, kind: 'download' as const, detail: 'report.csv' };
    void q.ask(unknown, 7);
    void q.ask(unknown, 7);
    expect(q.views().map((v) => v.count)).toEqual([1, 1]);
  });
});

describe('카드 열쇠·순서·다시 알림 (작업 20261208-approval-group 검증 2회차 지적)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => { vi.useRealTimers(); });

  it('카드마다 묶는 열쇠(key)를 함께 보낸다. 출처를 모르는 요청 두 건은 열쇠가 다르다(사람 창은 이 열쇠로 카드를 찾는다)', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const unknown = { sessionId: 's1', scheme: 'data:', host: UNKNOWN_HOST, kind: 'download' as const, detail: 'report.csv' };
    void q.ask(unknown, 7);
    void q.ask(unknown, 7);
    void q.ask(req, 7);
    void q.ask(req, 7);
    const keys = q.views().map((v) => v.key);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
  });

  it('누를 때 보인 요청이 클릭 전에 모두 끝나도, 사람이 답한 카드(key)에 남은 요청이 있으면 다시 알린다', () => {
    const added: ApprovalView[] = [];
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000, onAdded: (v) => added.push(v) });
    const c = new AbortController();
    void q.ask(req, 7, c.signal);
    q.flush();
    const [card] = q.views();
    void q.ask(req, 8); // 조용히 낌
    c.abort(); // 누를 때 보인 요청은 끝남
    q.flush();
    expect(added).toHaveLength(1);
    q.answer(card.ids, true, card.key);
    q.flush();
    expect(added.map((v) => v.count)).toEqual([1, 1]);
  });

  it('카드 순서는 카드가 생긴 순서. 묶음의 첫 요청이 끝나도 카드가 자리를 옮기지 않는다(누르던 버튼이 움직이지 않게)', () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    void q.ask(req, 7); // A1 (t0)
    vi.advanceTimersByTime(10_000);
    void q.ask({ ...req, host: 'b.test' }, 7); // B1
    vi.advanceTimersByTime(10_000);
    void q.ask(req, 7); // A2
    vi.advanceTimersByTime(40_000); // A1 시간 초과
    expect(q.views().map((v) => [v.host, v.count])).toEqual([['example.test:443', 1], ['b.test', 1]]);
  });
});

describe('많은 요청 (작업 20261208-approval-group G12, 사람 지시)', () => {
  it('G12: 같은 묶음 요청 5000건을 받고 한 번에 답해도 0.5초 안에 끝난다', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const t0 = process.hrtime.bigint();
    const results = Array.from({ length: 5000 }, () => q.ask(req, 7));
    const [card] = q.views();
    q.answer(card.ids, false, card.key);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(card.count).toBe(5000);
    expect(ms, `걸린 시간 ${ms.toFixed(1)}ms`).toBeLessThan(500);
    await expect(Promise.all(results)).resolves.toHaveLength(5000);
    expect(q.views()).toEqual([]);
  });

  it('G12: 요청 수에 비례해서만 는다 — 서로 다른 사이트 1만 건과 같은 묶음 1만 건이 섞여도 1초 안(요청마다 전체를 훑으면 제곱으로 늘어 걸린다)', async () => {
    const q = new ApprovalQueue(() => undefined, { timeoutMs: 60_000 });
    const t0 = process.hrtime.bigint();
    const results = Array.from({ length: 20000 }, (_, i) => q.ask(i % 2 ? req : { ...req, host: `h${i}.test` }, 7));
    const views = q.views();
    for (const v of views) q.answer(v.ids, false, v.key);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(views).toHaveLength(10001);
    expect(ms, `걸린 시간 ${ms.toFixed(1)}ms`).toBeLessThan(1000);
    await expect(Promise.all(results)).resolves.toHaveLength(20000);
  });

  it('G12: 한꺼번에 몰린 요청 1000건은 사람 창 갱신(onChange)을 한 번으로 모은다', async () => {
    const changes: ApprovalView[][] = [];
    const q = new ApprovalQueue((v) => changes.push(v), { timeoutMs: 60_000 });
    for (let i = 0; i < 1000; i++) void q.ask(req, 7);
    await new Promise((r) => setTimeout(r, 120));
    expect(changes).toHaveLength(1);
    expect(changes[0][0].count).toBe(1000);
    q.answer(q.views()[0].ids, true);
    await new Promise((r) => setTimeout(r, 120));
    expect(changes).toHaveLength(2);
    expect(changes[1]).toEqual([]);
  });
});

describe('많은 요청이 하나씩 따로 들어올 때 (작업 20261208-approval-group 검증 6회차)', () => {
  it('G12: 요청 2000건이 이벤트마다 따로(매번 다른 차례) 들어와도 사람 창 갱신은 짧은 시간 창으로 모여 몇 번뿐이고, 보내는 양도 요청 수에 비례한다', async () => {
    let calls = 0;
    let sentIds = 0;
    const q = new ApprovalQueue((v) => { calls++; sentIds += v.reduce((n, c) => n + c.ids.length, 0); }, { timeoutMs: 60_000, coalesceMs: 50 });
    for (let i = 0; i < 2000; i++) {
      void q.ask(req, 7);
      await new Promise((r) => setImmediate(r)); // webRequest 콜백처럼 요청마다 다른 차례
    }
    await new Promise((r) => setTimeout(r, 120));
    expect(calls, `갱신 ${calls}번`).toBeLessThanOrEqual(20);
    expect(sentIds, `보낸 id ${sentIds}개`).toBeLessThanOrEqual(20 * 2000);
    q.decideAll(q.views()[0].ids, false);
  });

  it('G12·G5: 새 카드 알림(onAdded)은 그 카드가 사람 창에 간 갱신(onChange) 뒤에 간다', async () => {
    const order: string[] = [];
    const q = new ApprovalQueue((v) => order.push(`change:${v.length}`), { timeoutMs: 60_000, coalesceMs: 10, onAdded: () => order.push('added') });
    void q.ask(req, 7);
    await new Promise((r) => setTimeout(r, 40));
    expect(order).toEqual(['change:1', 'added']);
    q.decideAll(q.views()[0].ids, false);
  });
});
