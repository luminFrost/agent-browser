// 사이트 권한(작업 20261203-site-permissions, docs/spec-site-permissions.md "권한 허용 목록").
// 보안 경계라 허용 목록으로 시작한다: 아래에 적지 않은 권한(새로 생긴 이름 포함)은 사람 탭·에이전트 탭 모두 거부한다.

/** 사람 탭에서 띠로 묻는 권한 */
export type AskKind = 'microphone' | 'camera' | 'display';
export type Decision = { kind: 'allow' } | { kind: 'deny' } | { kind: 'ask'; asks: AskKind[] };

/** 사람 탭에서 묻지 않고 허용(크롬과 같게, 사람 결정 2026-12-03) */
const HUMAN_ALLOWED = new Set(['clipboard-sanitized-write', 'fullscreen']);
/**
 * 에이전트 탭에서 허용하는 것: 전체 화면만, 그 탭 안에서(창·사람 화면은 바뀌지 않는다).
 * 거부하면 Electron이 페이지에 알리지 않아 requestFullscreen()이 끝나지 않는다(수행 중 정한 것, 사람 결정 2026-12-03)
 */
const AGENT_ALLOWED = new Set(['fullscreen']);

const LABEL: Record<AskKind, string> = { microphone: '마이크', camera: '카메라', display: '화면 공유' };
const MEDIA_KIND: Record<string, AskKind> = { audio: 'microphone', video: 'camera' };

/** 이 요청이 무엇을 묻는가. 묻는 권한이 아니거나 무엇인지 모르면 undefined(거부) */
export function asksOf(permission: string, mediaTypes: readonly string[] | undefined): AskKind[] | undefined {
  if (permission === 'display-capture') return ['display'];
  if (permission !== 'media' || !mediaTypes?.length) return undefined;
  const kinds = mediaTypes.map((t) => MEDIA_KIND[t]);
  return kinds.every((k): k is AskKind => k !== undefined) ? [...new Set(kinds)] : undefined;
}

/**
 * 사람이 고른 답을 사이트(origin)·권한마다 앱을 끌 때까지 기억한다. 디스크에 쓰지 않는다(사람 결정 2026-12-03).
 * 화면 공유는 기억하지 않고 매번 묻는다: 고르기 창이 없는 OS에서는 허용이 곧 화면 전체라, 한 번 허용한 사이트가 다시 묻지 않고 화면을 가져가지 않게
 * (크롬도 기억하지 않는다. 자체 검토 1회차)
 */
const NOT_REMEMBERED: ReadonlySet<AskKind> = new Set(['display']);
export class PermissionMemory {
  private readonly answers = new Map<string, boolean>();
  answer(origin: string, asks: readonly AskKind[], allow: boolean): void {
    for (const k of asks) if (!NOT_REMEMBERED.has(k)) this.answers.set(`${origin}|${k}`, allow);
  }
  get(origin: string, kind: AskKind): boolean | undefined { return this.answers.get(`${origin}|${kind}`); }
}

export interface RequestInfo { permission: string; isHuman: boolean; mediaTypes?: readonly string[] }

/** 권한 요청 처리기의 판단. 사람 탭의 기억은 사람 탭에만 쓴다(P3·P5) */
export function decideRequest(r: RequestInfo, origin: string | undefined, memory: PermissionMemory): Decision {
  if (!r.isHuman) return AGENT_ALLOWED.has(r.permission) ? { kind: 'allow' } : { kind: 'deny' };
  if (HUMAN_ALLOWED.has(r.permission)) return { kind: 'allow' };
  const asks = asksOf(r.permission, r.mediaTypes);
  if (!asks || !origin) return { kind: 'deny' };
  const known = remembered(origin, asks, memory);
  return known === undefined ? { kind: 'ask', asks } : { kind: known ? 'allow' : 'deny' };
}

/** 기억으로 정해지는가: 하나라도 거부했으면 false, 모두 허용했으면 true, 모르는 것이 있으면 undefined */
function remembered(origin: string, asks: readonly AskKind[], memory: PermissionMemory): boolean | undefined {
  const known = asks.map((k) => memory.get(origin, k));
  if (known.includes(false)) return false;
  return known.every((v) => v === true) ? true : undefined;
}

export interface CheckInfo { permission: string; isHuman: boolean; mediaType?: string }

/**
 * 권한 조회(점검 처리기)의 판단. Electron은 참·거짓만 돌려줘 "물을 수 있음(prompt)"을 만들 수 없다.
 * 사람 탭의 마이크·카메라는 띠에서 허용한 사이트만 참이다. 묻기 전에 참이면 아무 사이트나 장치 이름을 읽는다(사람 결정 2026-12-03, 자체 검토 2회차)
 */
export function decideCheck(c: CheckInfo, origin: string | undefined, memory: PermissionMemory): boolean {
  if (!c.isHuman) return false;
  if (HUMAN_ALLOWED.has(c.permission)) return true;
  const kind = c.permission === 'media' && c.mediaType ? MEDIA_KIND[c.mediaType] : undefined;
  if (!kind || !origin) return false;
  return memory.get(origin, kind) === true;
}

/** 화면 공유 처리기의 마지막 확인: 요청한 프레임이 사람 탭에 있어야 준다. 권한 처리기가 먼저 거르지만 한 번 더 본다(자체 검토 2회차) */
export function displayShareAllowed(contentsId: number | undefined, isHuman: (id: number) => boolean): boolean {
  return contentsId !== undefined && isHuman(contentsId);
}

/** 주소의 origin(끝 / 없이). 주소가 아니면 undefined */
export function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const o = new URL(url).origin;
    return o === 'null' ? undefined : o;
  } catch { return undefined; }
}

/** 띠 문구 */
export function promptText(host: string, asks: readonly AskKind[]): string {
  return `${host}에서 ${asks.map((k) => LABEL[k]).join('·')}를 쓰려고 합니다`;
}

/** 띠에 보일 것: 탭마다 맨 앞 요청 하나 */
export interface PromptView { id: number; host: string; text: string }

interface Pending { id: number; contentsId: number; origin: string; host: string; asks: AskKind[]; resolve(allow: boolean): void }

/**
 * 사람 탭에서 묻는 중인 요청(P2). 탭마다 차례로 하나씩 보이고, 답하면 기억한 뒤 기억으로 정해지는 다른 요청(같은 사이트, 다른 탭 포함)도 함께 푼다(P3).
 * 탭이 이동하거나 닫히면(cancel) 그 탭의 요청은 모두 거부로 끝나고 기억하지 않는다
 */
export class PermissionPrompts {
  private ownId = 0;
  private pending: Pending[] = [];
  /** nextId: 인증 띠와 순서를 견주게 번호를 함께 쓴다(작업 20261204-http-auth A6) */
  constructor(private readonly memory: PermissionMemory, private readonly onChange: () => void, private readonly nextId: () => number = () => ++this.ownId) {}

  add(contentsId: number, origin: string, host: string, asks: AskKind[], resolve: (allow: boolean) => void): number {
    const id = this.nextId();
    this.pending.push({ id, contentsId, origin, host, asks, resolve });
    this.onChange();
    return id;
  }

  current(contentsId: number | undefined): PromptView | undefined {
    const p = this.pending.find((x) => x.contentsId === contentsId);
    return p && { id: p.id, host: p.host, text: promptText(p.host, p.asks) };
  }

  answer(id: number, allow: boolean): void {
    const p = this.pending.find((x) => x.id === id);
    if (!p) return;
    this.memory.answer(p.origin, p.asks, allow);
    this.settle((x) => (x === p ? allow : remembered(x.origin, x.asks, this.memory)));
  }

  cancel(contentsId: number): void {
    this.settle((x) => (x.contentsId === contentsId ? false : undefined));
  }


  private settle(outcome: (p: Pending) => boolean | undefined): void {
    const done: [Pending, boolean][] = [];
    this.pending = this.pending.filter((p) => {
      const r = outcome(p);
      if (r === undefined) return true;
      done.push([p, r]);
      return false;
    });
    if (!done.length) return;
    for (const [p, r] of done) p.resolve(r);
    this.onChange();
  }
}
