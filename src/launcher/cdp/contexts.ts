import type { CdpMessage } from '../cdpPipe';

/**
 * 확장 숨김(F-CP-10, ADR-0012, docs/spec-ext-hiding.md). 확장 콘텐츠 스크립트의 실행 문맥은 에이전트 탭에서도 돈다(RK-15).
 * 에이전트가 그 문맥 id나 그 문맥의 객체 id를 쓰면 확장 권한(chrome.tabs 등)으로 사람 탭을 읽을 수 있다(RK-19).
 *
 * 대상(page·웹 OOPIF·worker)마다 기록 하나를 두고, **런처 감시 세션만** 그 기록을 채운다(Runtime.enable).
 * 허용 기준은 "감시 세션이 지금 보는 문맥 가운데 확장 출처가 아닌 것"이다. 에이전트 세션의 이벤트는 거르기만 하고 기록하지 않는다
 * (연결이 끊겨도 남는 기록이 없다: 검증 2회차 C). 숫자 문맥 id는 렌더러 프로세스마다 새로 매겨지므로(다른 사이트로 옮기면 겹친다)
 * 감시 세션의 executionContextsCleared로 지금 보는 문맥을 비운다.
 *
 * 거부는 둘로 나눈다(2026-11-29 사람 결정): 감시 세션이 확장 문맥으로 아는 것은 확장 문구, 그 밖에 지금 보이지 않는 것은
 * Chromium과 같은 문구(puppeteer가 이 문구로 이동 중 재시도를 판단한다, 검증 2회차 D).
 */

export const HIDDEN_CONTEXT_REASON = '확장 프로그램의 실행 문맥은 쓸 수 없다';

/** Chromium(V8)이 없는 문맥에 답하는 문구. 원본 Chromium의 답과 같은지 E2E가 대조한다(extensionHiding.spec H2b) */
export const NO_CONTEXT_MESSAGE = 'Cannot find context with specified id';
/** Chromium이 형식이 틀린 객체 id에 답하는 문구 */
export const INVALID_OBJECT_MESSAGE = 'Invalid remote object id';
/** 없는 문맥 id에 Chromium이 V8 문구와 다르게 답하는 명령(원본 Chromium에서 확인, extensionHiding.spec H2b) */
const NO_CONTEXT_BY_METHOD: Record<string, string> = {
  'DOM.resolveNode': 'Node with given id does not belong to the document',
  'Runtime.addBinding': 'Cannot find execution context with given executionContextId',
};

const EXTENSION_SCHEME = 'chrome-extension://';
export const isExtensionUrl = (v: unknown): boolean => typeof v === 'string' && v.startsWith(EXTENSION_SCHEME);

/** 객체 id 형식: `<isolate>.<문맥 id>.<번호>` (DOC-04-API 5장 확장 숨김, 실험으로 확인) */
const OBJECT_ID = /^-?\d+\.(-?\d+)\.\d+$/;

export interface ExecutionContext { id: number; origin?: string; name?: string; uniqueId?: string }

/** 명령을 넘기지 않는 이유: 확장 문맥(확장 문구) 또는 지금 보이지 않는 문맥(Chromium 문구) */
export type ContextRefusal = { kind: 'extension' } | { kind: 'unknown'; message: string };

type Verdict = 'visible' | 'extension' | 'unknown';

interface Seen { hidden: boolean; uniqueId?: string }

/** 대상 하나의 실행 문맥. 런처 감시 세션의 이벤트(observe)로만 채운다 */
export class ContextRegistry {
  /** 감시 세션이 지금 보는 문맥 */
  private readonly current = new Map<number, Seen>();
  /** 이 문서에서 본 확장 문맥 id(사라진 뒤에도 Cleared까지): 다른 세션으로 늦게 오는 그 문맥 이벤트를 거른다 */
  private readonly hiddenIds = new Set<number>();
  /** uniqueId는 프로세스를 넘어 유일하다: 대상이 있는 동안 남긴다 */
  private readonly hiddenUnique = new Set<string>();
  private readonly hiddenNames = new Set<string>();
  private readonly hiddenScripts = new Set<string>();
  /** 에이전트가 Page.createIsolatedWorld로 만든 문맥(감시 세션의 생김 이벤트보다 응답이 먼저 와도 쓰게) */
  private readonly agentWorlds = new Set<number>();

  /** 런처 감시 세션의 Runtime 이벤트를 기록한다 */
  observe(m: CdpMessage): void {
    const p = (m.params ?? {}) as Record<string, unknown>;
    switch (m.method) {
      case 'Runtime.executionContextCreated': {
        const ctx = p.context as ExecutionContext | undefined;
        if (!ctx || typeof ctx.id !== 'number') return;
        const hidden = isExtensionUrl(ctx.origin);
        this.current.set(ctx.id, { hidden, uniqueId: ctx.uniqueId });
        if (hidden) {
          this.hiddenIds.add(ctx.id);
          this.agentWorlds.delete(ctx.id);
          if (ctx.uniqueId) this.hiddenUnique.add(ctx.uniqueId);
          if (ctx.name) this.hiddenNames.add(ctx.name);
        }
        return;
      }
      case 'Runtime.executionContextDestroyed':
        if (typeof p.executionContextId === 'number') {
          this.current.delete(p.executionContextId);
          this.agentWorlds.delete(p.executionContextId);
        }
        return;
      case 'Runtime.executionContextsCleared':
        this.current.clear();
        this.hiddenIds.clear();
        this.agentWorlds.clear();
        this.hiddenScripts.clear(); // scriptId는 프로세스마다 다시 매겨진다(검증 4회차 CR-7)
        return;
      default:
    }
  }

  /** 에이전트가 직접 만든 문맥(Page.createIsolatedWorld 응답). 감시 세션이 확장 문맥으로 본 id는 열지 않는다 */
  allowAgentWorld(id: number): void { if (!this.current.get(id)?.hidden) this.agentWorlds.add(id); }

  /** 숫자 문맥 id 판정 */
  contextVerdict(id: unknown): Verdict {
    if (typeof id !== 'number') return 'unknown';
    const seen = this.current.get(id);
    if (seen) return seen.hidden ? 'extension' : 'visible';
    return this.agentWorlds.has(id) ? 'visible' : 'unknown';
  }

  uniqueVerdict(u: unknown): Verdict {
    if (typeof u !== 'string') return 'unknown';
    if (this.hiddenUnique.has(u)) return 'extension';
    for (const s of this.current.values()) if (s.uniqueId === u) return 'visible';
    return 'unknown';
  }

  /** 이벤트 거르기용: 이 문서에서 확장 문맥이었던 id */
  isHidden(id: unknown): boolean { return typeof id === 'number' && this.hiddenIds.has(id); }
  uniqueHidden(u: unknown): boolean { return typeof u === 'string' && this.hiddenUnique.has(u); }
  nameHidden(name: unknown): boolean { return typeof name === 'string' && this.hiddenNames.has(name); }
  objectHidden(objectId: unknown): boolean { return this.isHidden(contextOfObject(objectId)); }

  /** 감시 세션이 본 그 문맥의 uniqueId(숫자 id를 프로세스에 묶는 데 쓴다) */
  uniqueOf(id: unknown): string | undefined {
    if (typeof id !== 'number') return undefined;
    const s = this.current.get(id);
    return s && !s.hidden ? s.uniqueId : undefined;
  }

  /** 숨긴 스크립트는 어느 세션의 scriptParsed로 알아도 기록한다(더 숨기기만 한다) */
  hideScript(scriptId: unknown): void { if (typeof scriptId === 'string') this.hiddenScripts.add(scriptId); }
  scriptHidden(scriptId: unknown): boolean { return typeof scriptId === 'string' && this.hiddenScripts.has(scriptId); }
}

function contextOfObject(objectId: unknown): number | undefined {
  if (typeof objectId !== 'string') return undefined;
  const m = OBJECT_ID.exec(objectId);
  return m ? Number(m[1]) : undefined;
}

const CONTEXT_ID_KEYS = ['contextId', 'executionContextId'] as const;
const OBJECT_ID_KEYS = ['objectId', 'promiseObjectId'] as const;

const refusalOf = (v: Verdict, message = NO_CONTEXT_MESSAGE): ContextRefusal | undefined =>
  v === 'extension' ? { kind: 'extension' } : v === 'unknown' ? { kind: 'unknown', message } : undefined;

function objectRefusal(objectId: unknown, reg: ContextRegistry): ContextRefusal | undefined {
  const ctx = contextOfObject(objectId);
  return ctx === undefined ? { kind: 'unknown', message: INVALID_OBJECT_MESSAGE } : refusalOf(reg.contextVerdict(ctx));
}

/** 명령이 확장 문맥이나 지금 보이지 않는 문맥을 가리키면 거부 이유, 넘겨도 되면 undefined. 확장 문맥을 하나라도 가리키면 확장 문구가 먼저다 */
export function checkContextUse(method: string, params: Record<string, unknown>, reg: ContextRegistry): ContextRefusal | undefined {
  const found: (ContextRefusal | undefined)[] = [];
  const noContext = Object.hasOwn(NO_CONTEXT_BY_METHOD, method) ? NO_CONTEXT_BY_METHOD[method] : NO_CONTEXT_MESSAGE;
  for (const key of CONTEXT_ID_KEYS) if (params[key] !== undefined) found.push(refusalOf(reg.contextVerdict(params[key]), noContext));
  if (params.uniqueContextId !== undefined) found.push(refusalOf(reg.uniqueVerdict(params.uniqueContextId)));
  for (const key of OBJECT_ID_KEYS) if (params[key] !== undefined) found.push(objectRefusal(params[key], reg));
  if (Array.isArray(params.arguments)) {
    for (const arg of params.arguments as { objectId?: unknown }[]) if (arg?.objectId !== undefined) found.push(objectRefusal(arg.objectId, reg));
  }
  if (method === 'Runtime.addBinding' && reg.nameHidden(params.executionContextName)) found.push({ kind: 'extension' });
  const refusals = found.filter((r): r is ContextRefusal => r !== undefined);
  const extension = refusals.find((r) => r.kind === 'extension');
  // 놓기는 코드를 돌리지도 값을 읽지도 않는다: 지금 보이지 않는 문맥의 객체는 Chromium이 직접 답하게 넘긴다(Playwright가 이동 뒤 지난 객체를 놓는다)
  if (!extension && HARMLESS_ON_UNKNOWN.has(method)) return undefined;
  return extension ?? refusals[0];
}

/** 모르는 문맥을 가리켜도 넘기는 명령(확장 문맥이면 거부) */
const HARMLESS_ON_UNKNOWN = new Set(['Runtime.releaseObject']);

/** 숫자 문맥 id를 받는 명령 중 uniqueContextId로 바꿀 수 있는 것: 명령 → 숫자 id 매개변수 */
const PINNABLE: Record<string, 'contextId' | 'executionContextId'> = {
  'Runtime.evaluate': 'contextId',
  'Runtime.callFunctionOn': 'executionContextId',
};

/** 허용된 명령의 숫자 문맥 id를 감시 세션이 본 uniqueId로 바꾼다. 바꿀 수 없으면 그대로 */
export function pinContext(method: string, params: Record<string, unknown>, reg: ContextRegistry): Record<string, unknown> {
  const key = Object.hasOwn(PINNABLE, method) ? PINNABLE[method] : undefined;
  if (!key || params[key] === undefined || params.uniqueContextId !== undefined) return params;
  const unique = reg.uniqueOf(params[key]);
  if (!unique) return params;
  const { [key]: _numeric, ...rest } = params;
  return { ...rest, uniqueContextId: unique };
}

interface StackTrace { callFrames?: { scriptId?: string; url?: string }[]; parent?: StackTrace }

const stackTouchesHidden = (st: StackTrace | undefined, reg: ContextRegistry): boolean => {
  for (let s = st; s; s = s.parent) if (s.callFrames?.some((f) => reg.scriptHidden(f.scriptId) || isExtensionUrl(f.url))) return true;
  return false;
};

const argsTouchHidden = (args: unknown, reg: ContextRegistry): boolean =>
  Array.isArray(args) && (args as { objectId?: unknown }[]).some((a) => reg.objectHidden(a?.objectId));

const isHiddenFrame = (f: unknown, reg: ContextRegistry): boolean => {
  const frame = (f ?? {}) as { url?: unknown; scriptId?: unknown; location?: { scriptId?: unknown } };
  return isExtensionUrl(frame.url) || reg.scriptHidden(frame.scriptId) || reg.scriptHidden(frame.location?.scriptId);
};

/**
 * 이벤트 안의 확장 프레임(스택의 callFrames)과 확장 주소 initiator를 뺀 사본. 바뀐 것이 없으면 같은 값.
 * 페이지 문맥의 이벤트를 통째로 버리면 도구가 짝 맞춘 이벤트(요청·가로채기, 오류)를 잃는다(검증 4회차 CR-8)
 */
function withoutExtensionFrames(v: unknown, reg: ContextRegistry, depth = 0): unknown {
  if (depth > 12 || typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => { const y = withoutExtensionFrames(x, reg, depth + 1); if (y !== x) changed = true; return y; });
    return changed ? out : v;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'callFrames' && Array.isArray(x)) {
      const kept = x.filter((f) => !isHiddenFrame(f, reg));
      if (kept.length !== x.length) changed = true;
      out[k] = kept.map((f) => withoutExtensionFrames(f, reg, depth + 1));
      continue;
    }
    if (k === 'initiator' && typeof x === 'object' && x !== null && isExtensionUrl((x as { url?: unknown }).url)) {
      const { url: _ext, ...rest } = x as Record<string, unknown>;
      changed = true;
      out[k] = withoutExtensionFrames(rest, reg, depth + 1);
      continue;
    }
    const y = withoutExtensionFrames(x, reg, depth + 1);
    if (y !== x) changed = true;
    out[k] = y;
  }
  return changed ? out : v;
}

/** 확장 프레임을 뺀 메시지(바뀐 것이 없으면 그대로) */
const stripped = (m: CdpMessage, reg: ContextRegistry): CdpMessage => {
  const params = withoutExtensionFrames(m.params, reg) as Record<string, unknown> | undefined;
  return params === m.params ? m : { ...m, params };
};

/**
 * 에이전트 세션에 온 이벤트를 거른다(문맥은 기록하지 않는다. 숨긴 스크립트 id만 더한다).
 * 확장 문맥의 것이면 undefined(주지 않는다), 아니면 그대로(또는 고친) 메시지.
 */
export function filterContextEvent(m: CdpMessage, reg: ContextRegistry): CdpMessage | undefined {
  const p = (m.params ?? {}) as Record<string, unknown>;
  switch (m.method) {
    case 'Runtime.executionContextCreated': {
      const ctx = (p.context ?? {}) as ExecutionContext;
      return isExtensionUrl(ctx.origin) || reg.uniqueHidden(ctx.uniqueId) ? undefined : m;
    }
    case 'Runtime.executionContextDestroyed':
      return reg.isHidden(p.executionContextId) || reg.uniqueHidden(p.executionContextUniqueId) ? undefined : m;
    case 'Runtime.consoleAPICalled':
      // 확장 문맥 자기의 콘솔은 주지 않는다. 페이지 문맥의 콘솔은 스택의 확장 프레임만 뺀다(검증 4회차 CR-8)
      return reg.isHidden(p.executionContextId) || argsTouchHidden(p.args, reg) ? undefined : stripped(m, reg);
    case 'Runtime.exceptionThrown': {
      const d = (p.exceptionDetails ?? {}) as Record<string, unknown>;
      return reg.isHidden(d.executionContextId) || reg.objectHidden((d.exception as { objectId?: unknown } | undefined)?.objectId)
        || isExtensionUrl(d.url) ? undefined : stripped(m, reg);
    }
    case 'Runtime.bindingCalled':
      return reg.isHidden(p.executionContextId) ? undefined : m;
    case 'Runtime.inspectRequested':
      return reg.isHidden(p.executionContextId) || reg.objectHidden((p.object as { objectId?: unknown } | undefined)?.objectId) ? undefined : m;
    case 'Debugger.scriptParsed':
    case 'Debugger.scriptFailedToParse':
      if (reg.isHidden(p.executionContextId) || isExtensionUrl(p.url)) { reg.hideScript(p.scriptId); return undefined; }
      return m;
    case 'Debugger.paused': {
      const frames = (p.callFrames ?? []) as { location?: { scriptId?: string }; url?: string }[];
      const kept = frames.filter((f) => !reg.scriptHidden(f.location?.scriptId) && !isExtensionUrl(f.url));
      if (!kept.length && frames.length) return undefined;
      const dataHidden = reg.objectHidden((p.data as { objectId?: unknown } | undefined)?.objectId);
      if (kept.length === frames.length && !dataHidden && !stackTouchesHidden(p.asyncStackTrace as StackTrace, reg)) return m;
      const params: Record<string, unknown> = { ...p, callFrames: kept };
      if (dataHidden) delete params.data;
      delete params.asyncStackTrace;
      return { ...m, params };
    }
    case 'Log.entryAdded': {
      const e = (p.entry ?? {}) as Record<string, unknown>;
      return isExtensionUrl(e.url) || argsTouchHidden(e.args, reg) ? undefined : stripped(m, reg);
    }
    default: {
      // 그 밖의 이벤트(Network·Page frame*·Fetch 등): 스택의 확장 프레임·확장 initiator는 빼고(CR-8), 그래도 주소 칸이 확장 주소면 주지 않는다(F3).
      // 글자 전체를 찾지 않는다: 쿼리·대화상자 문구·헤더에 그 글자가 든 웹 이벤트는 그대로 준다(검증 3회차 Major-1)
      const out = stripped(m, reg);
      return hasExtensionAddress(out.params) ? undefined : out;
    }
  }
}

/** 주소를 담는 칸 이름(Network request·response·initiator, Page frame, 스택 프레임 등) */
const ADDRESS_KEYS = new Set(['url', 'documentURL', 'securityOrigin', 'origin', 'frameURL', 'scriptURL']);

/** 이벤트 매개변수의 주소 칸 가운데 확장 주소로 시작하는 것이 있는가 */
export function hasExtensionAddress(v: unknown, depth = 0): boolean {
  if (depth > 12 || typeof v !== 'object' || v === null) return false;
  if (Array.isArray(v)) return v.some((x) => hasExtensionAddress(x, depth + 1));
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') { if (ADDRESS_KEYS.has(k) && isExtensionUrl(x)) return true; }
    else if (hasExtensionAddress(x, depth + 1)) return true;
  }
  return false;
}
