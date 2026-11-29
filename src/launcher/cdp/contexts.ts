import type { CdpMessage } from '../cdpPipe';

/**
 * 확장 숨김(F-CP-10, ADR-0012). 확장 콘텐츠 스크립트의 실행 문맥은 에이전트 탭에서도 돈다(RK-15).
 * 에이전트가 그 문맥 id나 그 문맥의 객체 id를 쓰면 확장 권한(chrome.tabs 등)으로 사람 탭을 읽을 수 있다(RK-19).
 * 대상(탭)마다 문맥을 기록해, 숨길 문맥의 이벤트는 거르고 숨길 문맥·모르는 문맥을 쓰는 명령은 거부한다.
 *
 * 숫자 문맥 id는 렌더러 프로세스마다 새로 매겨진다(다른 사이트로 옮기면 겹친다). 그래서
 * - 기록은 출처(런처 감시 세션, 에이전트 세션)마다 따로 두고, 그 출처의 Destroyed·Cleared로 지운다(이벤트 순서는 출처 안에서만 보장된다)
 * - 런처가 감시하는 대상은 감시 세션이 지금 보고 있는 문맥만 허용한다
 * - Runtime.evaluate·callFunctionOn의 숫자 id는 감시 세션이 본 uniqueId로 바꿔 넘긴다(지난 프로세스의 id가 새 프로세스 문맥에 닿지 않게)
 */

export const HIDDEN_CONTEXT_REASON = '확장 프로그램의 실행 문맥은 쓸 수 없다';

/** 런처 감시 세션의 출처 이름 */
export const WATCH_SOURCE = 'launcher';

const EXTENSION_SCHEME = 'chrome-extension://';
export const isExtensionUrl = (v: unknown): boolean => typeof v === 'string' && v.startsWith(EXTENSION_SCHEME);

/** 객체 id 형식: `<isolate>.<문맥 id>.<번호>` (DOC-04-API 5장 확장 숨김, 실험으로 확인) */
const OBJECT_ID = /^-?\d+\.(-?\d+)\.\d+$/;

export interface ExecutionContext { id: number; origin?: string; name?: string; uniqueId?: string }

/** 한 출처가 지금 보고 있는 문맥 */
class Source {
  /** 보인 문맥 id → uniqueId */
  readonly visible = new Map<number, string | undefined>();
  readonly hidden = new Set<number>();
  readonly hiddenNames = new Map<number, string>();
  readonly hiddenUnique = new Set<string>();
  readonly hiddenScripts = new Set<string>();

  record(ctx: ExecutionContext): boolean {
    const hide = isExtensionUrl(ctx.origin);
    this.forget(ctx.id);
    if (hide) {
      this.hidden.add(ctx.id);
      if (ctx.name) this.hiddenNames.set(ctx.id, ctx.name);
      if (ctx.uniqueId) this.hiddenUnique.add(ctx.uniqueId);
    } else {
      this.visible.set(ctx.id, ctx.uniqueId);
    }
    return hide;
  }

  forget(id: unknown): void {
    if (typeof id !== 'number') return;
    this.visible.delete(id);
    this.hidden.delete(id);
    this.hiddenNames.delete(id);
  }

  clear(): void {
    this.visible.clear();
    this.hidden.clear();
    this.hiddenNames.clear();
    this.hiddenScripts.clear();
  }

  hasUnique(u: string): boolean { for (const v of this.visible.values()) if (v === u) return true; return false; }
}

export class ContextRegistry {
  private readonly sources = new Map<string, Source>();

  private source(key: string): Source {
    let s = this.sources.get(key);
    if (!s) { s = new Source(); this.sources.set(key, s); }
    return s;
  }

  /** 런처 감시 세션이 붙어 있으면 그 기록만 허용 기준이 된다 */
  private get watch(): Source | undefined { return this.sources.get(WATCH_SOURCE); }
  private get all(): Source[] { return [...this.sources.values()]; }

  /** 문맥 생성을 기록한다. 숨길 문맥이면 true */
  record(key: string, ctx: ExecutionContext): boolean { return this.source(key).record(ctx); }
  /** 숨긴 id는 Cleared까지 남긴다(같은 프로세스에서는 id를 다시 쓰지 않고, 다른 세션으로 늦게 오는 그 문맥 이벤트도 거른다) */
  destroyed(key: string, id: unknown): void { if (typeof id === 'number') this.sources.get(key)?.visible.delete(id); }
  cleared(key: string): void { this.sources.get(key)?.clear(); }
  /** 출처가 없어졌다(에이전트 세션이 떨어짐) */
  drop(key: string): void { this.sources.delete(key); }

  /** 에이전트가 직접 만든 문맥(Page.createIsolatedWorld 응답) */
  allow(key: string, id: number): void {
    const s = this.source(key);
    if (!s.hidden.has(id) && !s.visible.has(id)) s.visible.set(id, this.watch?.visible.get(id));
  }

  isHidden(id: unknown): boolean { return typeof id === 'number' && this.all.some((s) => s.hidden.has(id)); }

  contextAllowed(id: unknown): boolean {
    if (typeof id !== 'number' || this.isHidden(id)) return false;
    const w = this.watch;
    return w ? w.visible.has(id) : this.all.some((s) => s.visible.has(id));
  }

  uniqueAllowed(u: unknown): boolean {
    if (typeof u !== 'string' || this.all.some((s) => s.hiddenUnique.has(u))) return false;
    const w = this.watch;
    return w ? w.hasUnique(u) : this.all.some((s) => s.hasUnique(u));
  }

  /** 감시 세션이 본 그 문맥의 uniqueId(숫자 id를 프로세스에 묶는 데 쓴다) */
  uniqueOf(id: unknown): string | undefined { return typeof id === 'number' ? this.watch?.visible.get(id) : undefined; }

  nameHidden(name: unknown): boolean {
    return typeof name === 'string' && this.all.some((s) => [...s.hiddenNames.values()].includes(name));
  }
  objectAllowed(objectId: unknown): boolean { return this.contextAllowed(contextOfObject(objectId)); }
  objectHidden(objectId: unknown): boolean { return this.isHidden(contextOfObject(objectId)); }

  hideScript(key: string, scriptId: unknown): void { if (typeof scriptId === 'string') this.source(key).hiddenScripts.add(scriptId); }
  scriptHidden(scriptId: unknown): boolean { return typeof scriptId === 'string' && this.all.some((s) => s.hiddenScripts.has(scriptId)); }
}

function contextOfObject(objectId: unknown): number | undefined {
  if (typeof objectId !== 'string') return undefined;
  const m = OBJECT_ID.exec(objectId);
  return m ? Number(m[1]) : undefined;
}

const CONTEXT_ID_KEYS = ['contextId', 'executionContextId'] as const;
const OBJECT_ID_KEYS = ['objectId', 'promiseObjectId'] as const;

/** 명령이 숨길 문맥이나 모르는 문맥을 가리키면 true(거부) */
export function refersToHiddenContext(method: string, params: Record<string, unknown>, reg: ContextRegistry): boolean {
  for (const key of CONTEXT_ID_KEYS) if (params[key] !== undefined && !reg.contextAllowed(params[key])) return true;
  if (params.uniqueContextId !== undefined && !reg.uniqueAllowed(params.uniqueContextId)) return true;
  for (const key of OBJECT_ID_KEYS) if (params[key] !== undefined && !reg.objectAllowed(params[key])) return true;
  if (Array.isArray(params.arguments)) {
    for (const arg of params.arguments as { objectId?: unknown }[]) if (arg?.objectId !== undefined && !reg.objectAllowed(arg.objectId)) return true;
  }
  if (method === 'Runtime.addBinding' && reg.nameHidden(params.executionContextName)) return true;
  return false;
}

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

/**
 * 출처 key의 세션에서 온 이벤트를 기록하고 거른다. 숨길 문맥의 것이면 undefined(주지 않는다), 아니면 그대로(또는 고친) 메시지.
 */
export function filterContextEvent(m: CdpMessage, reg: ContextRegistry, key: string): CdpMessage | undefined {
  const p = (m.params ?? {}) as Record<string, unknown>;
  switch (m.method) {
    case 'Runtime.executionContextCreated':
      return reg.record(key, p.context as ExecutionContext) ? undefined : m;
    case 'Runtime.executionContextDestroyed': {
      const hidden = reg.isHidden(p.executionContextId);
      reg.destroyed(key, p.executionContextId);
      return hidden ? undefined : m;
    }
    case 'Runtime.executionContextsCleared':
      reg.cleared(key);
      return m;
    case 'Runtime.consoleAPICalled':
      return reg.isHidden(p.executionContextId) || argsTouchHidden(p.args, reg) || stackTouchesHidden(p.stackTrace as StackTrace, reg) ? undefined : m;
    case 'Runtime.exceptionThrown': {
      const d = (p.exceptionDetails ?? {}) as Record<string, unknown>;
      return reg.isHidden(d.executionContextId) || reg.objectHidden((d.exception as { objectId?: unknown } | undefined)?.objectId)
        || isExtensionUrl(d.url) || stackTouchesHidden(d.stackTrace as StackTrace, reg) ? undefined : m;
    }
    case 'Runtime.bindingCalled':
      return reg.isHidden(p.executionContextId) ? undefined : m;
    case 'Runtime.inspectRequested':
      return reg.isHidden(p.executionContextId) || reg.objectHidden((p.object as { objectId?: unknown } | undefined)?.objectId) ? undefined : m;
    case 'Debugger.scriptParsed':
    case 'Debugger.scriptFailedToParse':
      if (reg.isHidden(p.executionContextId) || isExtensionUrl(p.url)) { reg.hideScript(key, p.scriptId); return undefined; }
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
      return isExtensionUrl(e.url) || argsTouchHidden(e.args, reg) || stackTouchesHidden(e.stackTrace as StackTrace, reg) ? undefined : m;
    }
    default:
      return m;
  }
}
