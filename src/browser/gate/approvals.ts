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
  /** 요청을 낸 탭(webContents id). 탭이 닫히면 취소한다 */
  contentsId: number;
  settle(allowed: boolean): void;
  /** 답이 없으면 거부로 끝내는 타이머 */
  timer: ReturnType<typeof setTimeout>;
}

export interface ApprovalQueueOptions {
  /** 답이 없을 때 거부로 끝내기까지 시간(기본 DEFAULT_APPROVAL_TIMEOUT_MS) */
  timeoutMs?: number;
  /** 새 카드가 생겼거나, 사람이 답한 뒤 같은 카드에 남은 요청이 있다(알림·따라 보기. 배지는 onChange가 맡는다) */
  onAdded?(view: ApprovalView): void;
}

/**
 * 사람 창에 띄우는 승인 요청 줄. 결정·취소되면 줄에서 빠진다.
 * 취소(세션 멈춤, 탭 닫힘)와 시간 초과는 거부와 같다.
 */
export class ApprovalQueue {
  private nextId = 1;
  private readonly pending = new Map<string, Pending>();
  /** 카드(묶음 열쇠)가 생긴 순서. 첫 요청이 끝나도 카드가 자리를 옮기지 않게(누르던 버튼이 움직이지 않게) */
  private nextOrder = 1;
  private readonly order = new Map<string, number>();

  private readonly timeoutMs: number;

  constructor(private readonly onChange: (views: ApprovalView[]) => void, private readonly options: ApprovalQueueOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  }

  /**
   * 사람에게 묻는다. 같은 세션·프로토콜·호스트·종류·상세의 요청이 이미 기다리면 그 카드에 묶이고 다시 알리지 않는다(출처를 모르면 묶지 않는다).
   * signal이 끝나면(요청을 낸 쪽이 그 요청을 버림) 거부로 끝낸다
   */
  ask(request: Omit<Request, 'id' | 'expiresAt'>, contentsId: number, signal?: AbortSignal): Promise<boolean> {
    const id = String(this.nextId++);
    const view: Request = { ...request, id, expiresAt: Date.now() + this.timeoutMs };
    const joins = [...this.pending.values()].some((p) => groupKey(p.view) === groupKey(view));
    if (!joins) this.order.set(groupKey(view), this.nextOrder++);
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve(false);
      const timer = setTimeout(() => this.decide(id, false), this.timeoutMs);
      this.pending.set(id, { view, contentsId, settle: resolve, timer });
      signal?.addEventListener('abort', () => this.decide(id, false), { once: true });
      // 알림에 넘길 카드는 emit 전에 만든다(onChange 안에서 이 요청이 곧바로 끝나도 비지 않게)
      const card = joins ? undefined : this.views().find((v) => v.ids.includes(id));
      this.emit();
      if (card) this.options.onAdded?.(card);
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
      p.settle(allowed);
      changed = true;
    }
    if (!changed) return;
    const live = new Set([...this.pending.values()].map((p) => groupKey(p.view)));
    for (const key of this.order.keys()) if (!live.has(key)) this.order.delete(key);
    this.emit();
  }

  /**
   * 사람이 카드에 답했다. 답하지 않은 요청(그린 뒤에 낀 것)이 같은 묶음에 남으면 그 카드를 다시 알린다:
   * 사람은 다 답했다고 여기고 자리를 뜰 수 있다(자체 검토 2회차 지적). 시간 초과·탭 닫힘으로 줄 때는 알리지 않는다
   */
  answer(ids: readonly string[], allowed: boolean, cardKey?: string): void {
    // 누를 때 보인 요청이 그사이 모두 끝났어도 사람이 답한 카드(cardKey)는 안다(검증 2회차)
    const keys = new Set(ids.map((id) => this.pending.get(id)).filter((p) => p !== undefined).map((p) => groupKey(p.view)));
    if (cardKey !== undefined) keys.add(cardKey);
    this.decideAll(ids, allowed);
    for (const card of this.views()) if (keys.has(card.key)) this.options.onAdded?.(card);
  }

  /** 탭이 닫혔다: 그 탭의 요청을 거부로 끝낸다 */
  cancelContents(contentsId: number): void {
    this.decideAll([...this.pending].filter(([, p]) => p.contentsId === contentsId).map(([id]) => id), false);
  }

  /** 카드들: 묶음마다 하나, 먼저 온 묶음부터. id는 묶음의 첫 요청 id */
  views(): ApprovalView[] {
    const groups = new Map<string, ApprovalView>();
    for (const { view } of this.pending.values()) {
      const g = groups.get(groupKey(view));
      if (!g) groups.set(groupKey(view), { ...view, ids: [view.id], count: 1, key: groupKey(view) });
      else { g.ids.push(view.id); g.count++; g.expiresAt = Math.min(g.expiresAt, view.expiresAt); }
    }
    return [...groups.values()].sort((a, b) => (this.order.get(a.key) ?? 0) - (this.order.get(b.key) ?? 0));
  }

  private emit(): void { this.onChange(this.views()); }
}
