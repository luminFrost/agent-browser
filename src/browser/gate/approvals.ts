import type { ApprovalView } from '../../shared/approval';

/** 답이 없을 때 거부로 끝내기까지 기본 시간(카드 20261122-approval-attention). 회의 한 번 정도는 기다린다 */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 10 * 60_000;

/** AGENT_BROWSER_APPROVAL_TIMEOUT_MS(밀리초)가 양수면 그것, 아니면 기본값 */
export function approvalTimeoutMs(env: Record<string, string | undefined>): number {
  const n = Number(env.AGENT_BROWSER_APPROVAL_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_APPROVAL_TIMEOUT_MS;
}

const KIND_LABEL = { form: '폼 제출', download: '다운로드' } as const;

/** 출처를 알 수 없을 때 카드에 보이는 호스트. 이런 요청끼리는 묶지 않는다(서로 다른 사이트일 수 있다) */
export const UNKNOWN_HOST = '(알 수 없음)';

/**
 * 승인 카드에 보일 출처(프로토콜·호스트). blob:·filesystem:은 안에 든 출처(그 파일을 만든 출처).
 * data:처럼 주소에 출처가 없으면 그 요청을 시작한 출처(다운로드의 `getInitiatorOrigin()`: 탭의 최상위 페이지가 아니라 시작한 프레임).
 * 그것도 없거나 불투명(null)하면 UNKNOWN_HOST(자체 검토 2회차·검증 1회차 지적)
 */
export function approvalOrigin(url: string, initiatorOrigin: string): { scheme: string; host: string } {
  const parse = (u: string) => { try { return new URL(u); } catch { return undefined; } };
  let p = parse(url);
  if (p && (p.protocol === 'blob:' || p.protocol === 'filesystem:')) p = parse(url.slice(p.protocol.length));
  if (p?.host) return { scheme: p.protocol, host: p.host };
  const initiator = parse(initiatorOrigin);
  if (initiator?.host) return { scheme: initiator.protocol, host: initiator.host };
  return { scheme: p?.protocol ?? parse(url)?.protocol ?? '', host: UNKNOWN_HOST };
}

/** 카드·알림에 보이는 호스트: 암호화하지 않는 http면 http://를 붙여 https 카드와 구별한다(사람 창 렌더러도 같은 규칙) */
export const shownHost = (v: { scheme: string; host: string }) => (v.scheme === 'http:' ? `http://${v.host}` : v.host);

/** 승인 요청 알림 문구: 세션 이름(없으면 id)·호스트·종류 */
export function approvalNotice(view: ApprovalView, label: string | undefined): { title: string; body: string } {
  return {
    title: `승인 요청 · ${label ?? view.sessionId}`,
    body: `${shownHost(view)} · ${KIND_LABEL[view.kind]}${view.detail ? ` (${view.detail})` : ''}`,
  };
}

/** 요청 하나(카드에 묶이기 전) */
type Request = Omit<ApprovalView, 'ids' | 'count' | 'key'>;

/** 같은 카드로 묶는 열쇠: 세션·프로토콜·호스트(포트 포함)·종류·상세(다운로드 파일 이름). 출처를 모르면 요청마다 따로 */
const groupKey = (r: Request) => JSON.stringify([r.sessionId, r.scheme, r.host, r.kind, r.detail ?? null, r.host === UNKNOWN_HOST ? r.id : null]);

interface Pending {
  view: Request;
  /** 묶음 열쇠(요청을 받을 때 한 번만 만든다) */
  key: string;
  /** 요청을 낸 탭(webContents id). 탭이 닫히면 취소한다 */
  contentsId: number;
  settle(allowed: boolean): void;
  /** 답이 없으면 거부로 끝내는 타이머 */
  timer: ReturnType<typeof setTimeout>;
}

export interface ApprovalQueueOptions {
  /** 답이 없을 때 거부로 끝내기까지 시간(기본 DEFAULT_APPROVAL_TIMEOUT_MS) */
  timeoutMs?: number;
  /** 새 카드가 생겼거나, 사람이 답한 뒤 같은 카드에 남은 요청이 있다(알림·따라 보기. 배지는 onChange가 맡는다). 그 카드가 사람 창에 간 갱신 뒤에 부른다 */
  onAdded?(view: ApprovalView): void;
  /** 사람 창 갱신을 모으는 시간 창(밀리초, 기본 APPROVAL_COALESCE_MS). 요청은 이벤트마다 따로 오므로 같은 차례가 아니라 시간으로 모은다 */
  coalesceMs?: number;
}

/** 사람 창 갱신을 모으는 기본 시간 창: 사람이 느끼지 못할 만큼 짧고, 몰린 요청을 한 번에 보낼 만큼 길게(작업 20261208-approval-group 검증 6회차) */
export const APPROVAL_COALESCE_MS = 50;

/**
 * 사람 창에 띄우는 승인 요청 줄. 결정·취소되면 줄에서 빠진다.
 * 취소(세션 멈춤, 탭 닫힘)와 시간 초과는 거부와 같다.
 * 요청이 수천 건 몰려도 느려지지 않게(작업 20261208-approval-group G12) 요청 하나를 받거나 끝낼 때 전체를 훑지 않고,
 * 사람 창 갱신(onChange)은 짧은 시간 창 동안 몰린 변화를 모아 한 번만 보내고, 알림(onAdded)은 그 갱신 뒤에 보낸다
 */
export class ApprovalQueue {
  private nextId = 1;
  private readonly pending = new Map<string, Pending>();
  /** 묶음 열쇠 → 그 묶음의 요청 id들. Map은 넣은 순서를 지키고 빈 묶음은 지우므로 카드가 생긴 순서가 된다(누르던 버튼이 움직이지 않게) */
  private readonly groups = new Map<string, Set<string>>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** 다음 갱신 뒤에 알릴 카드(묶음 열쇠). 그때 카드가 없으면(그새 끝남) 알리지 않는다 */
  private readonly toAnnounce = new Set<string>();

  private readonly timeoutMs: number;
  private readonly coalesceMs: number;

  constructor(private readonly onChange: (views: ApprovalView[]) => void, private readonly options: ApprovalQueueOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
    this.coalesceMs = options.coalesceMs ?? APPROVAL_COALESCE_MS;
  }

  /**
   * 사람에게 묻는다. 같은 세션·프로토콜·호스트·종류·상세의 요청이 이미 기다리면 그 카드에 묶이고 다시 알리지 않는다(출처를 모르면 묶지 않는다).
   * signal이 끝나면(요청을 낸 쪽이 그 요청을 버림) 거부로 끝낸다
   */
  ask(request: Omit<Request, 'id' | 'expiresAt'>, contentsId: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    const id = String(this.nextId++);
    const view: Request = { ...request, id, expiresAt: Date.now() + this.timeoutMs };
    const key = groupKey(view);
    let group = this.groups.get(key);
    const joins = group !== undefined;
    if (!group) this.groups.set(key, (group = new Set()));
    group.add(id);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.decide(id, false), this.timeoutMs);
      this.pending.set(id, { view, key, contentsId, settle: resolve, timer });
      signal?.addEventListener('abort', () => this.decide(id, false), { once: true });
      if (!joins) this.toAnnounce.add(key);
      this.emit();
    });
  }

  decide(id: string, allowed: boolean): void { this.decideAll([id], allowed); }

  /** 주어진 id들만 결정한다(없어진 id는 건너뛴다). 사람 창은 사람에게 보인 id를 보낸다: 마우스는 누르기 시작한 순간, 키보드는 누른 순간 */
  decideAll(ids: readonly string[], allowed: boolean): void {
    let changed = false;
    for (const id of ids) {
      const p = this.pending.get(id);
      if (!p) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      const group = this.groups.get(p.key);
      group?.delete(id);
      if (group?.size === 0) this.groups.delete(p.key);
      p.settle(allowed);
      changed = true;
    }
    if (changed) this.emit();
  }

  /**
   * 사람이 카드에 답했다. 답하지 않은 요청(그린 뒤에 낀 것)이 같은 묶음에 남으면 그 카드를 다시 알린다:
   * 사람은 다 답했다고 여기고 자리를 뜰 수 있다(자체 검토 2회차 지적). 시간 초과·탭 닫힘으로 줄 때는 알리지 않는다
   */
  answer(ids: readonly string[], allowed: boolean, cardKey?: string): void {
    // 누를 때 보인 요청이 그사이 모두 끝났어도 사람이 답한 카드(cardKey)는 안다(검증 2회차)
    const keys = new Set<string>();
    for (const id of ids) { const p = this.pending.get(id); if (p) keys.add(p.key); }
    if (cardKey !== undefined) keys.add(cardKey);
    this.decideAll(ids, allowed);
    for (const key of keys) if (this.groups.has(key)) this.toAnnounce.add(key);
    this.emit();
  }

  /** 탭이 닫혔다: 그 탭의 요청을 거부로 끝낸다 */
  cancelContents(contentsId: number): void {
    this.decideAll([...this.pending].filter(([, p]) => p.contentsId === contentsId).map(([id]) => id), false);
  }

  /** 카드들: 묶음마다 하나, 카드가 생긴 순서. id는 묶음의 첫 요청 id */
  views(): ApprovalView[] {
    return [...this.groups.keys()].map((key) => this.card(key)!);
  }

  /** 묶음 하나의 카드. 요청은 받은 순서로 들어 있고 시간 제한이 같아 첫 요청이 가장 먼저 끝난다 */
  private card(key: string): ApprovalView | undefined {
    const group = this.groups.get(key);
    if (!group || group.size === 0) return undefined;
    const ids = [...group];
    const first = this.pending.get(ids[0])!.view;
    return { ...first, ids, count: ids.length, key };
  }

  /** 모아 둔 갱신을 지금 보낸다: 사람 창에 카드 목록을 보내고, 그 뒤에 새 카드·남은 카드를 알린다 */
  flush(): void {
    if (this.flushTimer !== undefined) { clearTimeout(this.flushTimer); this.flushTimer = undefined; }
    this.onChange(this.views());
    const keys = [...this.toAnnounce];
    this.toAnnounce.clear();
    for (const key of keys) { const card = this.card(key); if (card) this.options.onAdded?.(card); }
  }

  /** 사람 창 갱신은 짧은 시간 창 동안 몰린 변화를 모아 한 번만 보낸다(요청은 이벤트마다 따로 오므로 시간으로 모은다) */
  private emit(): void {
    if (this.flushTimer !== undefined) return;
    this.flushTimer = setTimeout(() => { this.flushTimer = undefined; this.flush(); }, this.coalesceMs);
  }
}
