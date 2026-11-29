import type { CdpMessage } from '../cdpPipe';

/**
 * 확장 숨김(F-CP-10, ADR-0012). 확장 콘텐츠 스크립트의 실행 문맥은 에이전트 탭에서도 돈다(RK-15).
 * 에이전트가 그 문맥 id나 그 문맥의 객체 id를 쓰면 확장 권한(chrome.tabs 등)으로 사람 탭을 읽을 수 있다(RK-19).
 * 대상(탭)마다 문맥을 기록해, 숨길 문맥의 이벤트는 거르고 숨길 문맥·모르는 문맥을 쓰는 명령은 거부한다.
 */

export const HIDDEN_CONTEXT_REASON = '확장 프로그램의 실행 문맥은 쓸 수 없다';

const EXTENSION_SCHEME = 'chrome-extension://';
const isExtensionUrl = (v: unknown): boolean => typeof v === 'string' && v.startsWith(EXTENSION_SCHEME);

/** 객체 id 형식: `<isolate>.<문맥 id>.<번호>` (DOC-04-API 5장 확장 숨김, 실험으로 확인) */
const OBJECT_ID = /^-?\d+\.(-?\d+)\.\d+$/;

export interface ExecutionContext { id: number; origin?: string; name?: string; uniqueId?: string }

export class ContextRegistry {
  private readonly visible = new Set<number>();
  private readonly hidden = new Set<number>();
  private readonly visibleUnique = new Set<string>();
  private readonly hiddenUnique = new Set<string>();
  private readonly hiddenNames = new Set<string>();
  private readonly hiddenScripts = new Set<string>();

  /** 문맥 생성을 기록한다. 숨길 문맥이면 true */
  record(ctx: ExecutionContext): boolean {
    const hide = isExtensionUrl(ctx.origin) || this.hidden.has(ctx.id);
    if (hide) {
      this.hidden.add(ctx.id);
      this.visible.delete(ctx.id);
      if (ctx.uniqueId) this.hiddenUnique.add(ctx.uniqueId);
      if (ctx.name) this.hiddenNames.add(ctx.name);
    } else {
      this.visible.add(ctx.id);
      if (ctx.uniqueId) this.visibleUnique.add(ctx.uniqueId);
    }
    return hide;
  }

  /** 에이전트가 직접 만든 문맥(Page.createIsolatedWorld 응답) */
  allow(id: number): void { if (!this.hidden.has(id)) this.visible.add(id); }

  isHidden(id: unknown): boolean { return typeof id === 'number' && this.hidden.has(id); }
  contextAllowed(id: unknown): boolean { return typeof id === 'number' && this.visible.has(id); }
  uniqueAllowed(id: unknown): boolean { return typeof id === 'string' && this.visibleUnique.has(id); }
  nameHidden(name: unknown): boolean { return typeof name === 'string' && this.hiddenNames.has(name); }
  objectAllowed(objectId: unknown): boolean { return this.contextAllowed(contextOfObject(objectId)); }
  objectHidden(objectId: unknown): boolean { return this.isHidden(contextOfObject(objectId)); }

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

interface StackTrace { callFrames?: { scriptId?: string; url?: string }[]; parent?: StackTrace }

const stackTouchesHidden = (st: StackTrace | undefined, reg: ContextRegistry): boolean => {
  for (let s = st; s; s = s.parent) if (s.callFrames?.some((f) => reg.scriptHidden(f.scriptId) || isExtensionUrl(f.url))) return true;
  return false;
};

const argsTouchHidden = (args: unknown, reg: ContextRegistry): boolean =>
  Array.isArray(args) && (args as { objectId?: unknown }[]).some((a) => reg.objectHidden(a?.objectId));

/**
 * 에이전트 세션으로 가는 이벤트를 거른다. 숨길 문맥의 것이면 undefined(주지 않는다), 아니면 그대로(또는 고친) 메시지.
 * 에이전트 쪽 문맥 생성도 여기서 기록한다(에이전트가 아는 문맥 = 쓸 수 있는 문맥).
 */
export function filterContextEvent(m: CdpMessage, reg: ContextRegistry): CdpMessage | undefined {
  const p = (m.params ?? {}) as Record<string, unknown>;
  switch (m.method) {
    case 'Runtime.executionContextCreated':
      return reg.record(p.context as ExecutionContext) ? undefined : m;
    case 'Runtime.executionContextDestroyed':
      return reg.isHidden(p.executionContextId) ? undefined : m;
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
      return isExtensionUrl(e.url) || argsTouchHidden(e.args, reg) || stackTouchesHidden(e.stackTrace as StackTrace, reg) ? undefined : m;
    }
    default:
      return m;
  }
}
