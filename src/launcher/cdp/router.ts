import type { CdpMessage, CdpPipe } from '../cdpPipe';
import type { Connection } from './connection';
import { ContextRegistry, filterContextEvent, isExtensionUrl } from './contexts';
import { SessionScope, type TabActions } from './scope';
import { blockedError, type TargetInfo } from './types';

/** 감시 세션의 콘솔 객체를 놓기까지 모으는 시간 */
const CONSOLE_RELEASE_DELAY_MS = 1_000;

interface Pending {
  conn: Connection;
  /** 클라이언트 요청이면 원래 id. 내부 요청이면 undefined */
  clientId?: number;
  /** 응답을 클라이언트에 주기 전에 볼 함수(예: attach 응답에서 sessionId 등록) */
  onResponse?(message: CdpMessage): void;
  /** 내부 요청이면 결과를 받는 곳 */
  internal?: { resolve(r: Record<string, unknown>): void; reject(e: Error): void };
  /** attachToTarget 요청이면 붙으려는 targetId */
  attachTarget?: string;
}

/**
 * 원본 파이프 하나를 여러 세션·연결이 나눠 쓰게 한다.
 * - 클라이언트 id → 전역 id(양수) 바꾸기와 되돌리기
 * - CDP sessionId의 주인 연결 기록과 이벤트 경로
 * - 모든 대상의 정보(targetInfo)를 들고 있는다(launcher가 브라우저 수준 discover를 한 번 켠다)
 */
export class Router {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly sessionOwners = new Map<string, Connection>();
  /** CDP sessionId → 그 세션이 붙은 대상(targetId). Page.bringToFront를 활성 탭 바꾸기로 잇는 데 쓴다(카드 20261123-qa-followups Q3) */
  private readonly sessionTargets = new Map<string, string>();
  /** attach 응답·이벤트보다 먼저 온 attach 요청들(targetId별, 먼저 온 순서) */
  private readonly pendingAttach = new Map<string, Connection[]>();
  readonly targetInfos = new Map<string, TargetInfo>();
  /** 범위에 더하는 중에 닫힌 탭(scopeId/pageId). 더하기가 끝나도 넣지 않는다 */
  private readonly removedWhileAdding = new Set<string>();
  /** 지금 범위에 더하는 중인 탭(scopeId/pageId) */
  private readonly adding = new Set<string>();
  private readonly scopes = new Map<string, SessionScope>();
  /** 런처 자신이 잠깐 붙은 세션의 이벤트를 받는 곳(어떤 연결에도 주지 않는다) */
  private readonly internalSessions = new Map<string, (m: CdpMessage) => void>();
  /** tab 대상 → 그 안의 page 대상. puppeteer는 tab에 붙어 page를 받는다(design.md) */
  private readonly pageOfTab = new Map<string, Promise<string | undefined>>();
  /** 대상별 실행 문맥 기록. 런처 감시 세션만 채운다. 확장 문맥을 숨긴다(F-CP-10, ADR-0012, spec-ext-hiding) */
  private readonly contexts = new Map<string, ContextRegistry>();
  /**
   * 대상 → 런처 감시 세션(Runtime을 켠 세션: 에이전트가 Runtime을 켜지 않아도 모든 문맥을 안다).
   * 세션 탭(page)은 addTarget에서 붙고, 그 자식(웹 OOPIF·worker)은 감시 세션의 autoAttach로 붙는다(검증 2회차 B)
   */
  private readonly watchers = new Map<string, Promise<string | undefined>>();
  /** 런처 감시 세션 → 그 대상 */
  private readonly watchTargets = new Map<string, string>();
  /** 런처 감시 세션 → autoAttach로 받은 자식 감시 세션 */
  private readonly watchChildren = new Map<string, Set<string>>();
  /** 에이전트에게 주지 않고 런처가 뗀 확장 출처 세션: 그 detachedFromTarget도 주지 않는다 */
  private readonly withheld = new Set<string>();
  /** 위 가운데 attach 응답이 아직 안 온 것: 응답이 와도 주인으로 삼지 않고 오류로 답한다(검증 3회차 Major-3) */
  private readonly withheldAttach = new Set<string>();
  /** 자식 세션 → 부모 세션(빼앗을 때 detachedFromTarget을 부모 세션으로 알린다) */
  private readonly parentSession = new Map<string, string>();
  /** 감시 세션 → console 객체 그룹을 놓을 타이머(감시 세션은 콘솔 객체를 쓰지 않는다, 검증 4회차 CR-11) */
  private readonly consoleRelease = new Map<string, NodeJS.Timeout>();

  constructor(readonly pipe: CdpPipe) {
    pipe.on('message', (m: CdpMessage) => this.onMessage(m));
  }

  async start(): Promise<void> {
    await this.pipe.send('Target.setDiscoverTargets', { discover: true });
    const { targetInfos } = await this.pipe.send('Target.getTargets');
    for (const t of targetInfos as TargetInfo[]) this.targetInfos.set(t.targetId, t);
  }

  addScope(id: string, actions: TabActions, onBlocked?: (method: string, reason: string) => void): SessionScope {
    const scope = new SessionScope(id, actions, onBlocked);
    this.scopes.set(id, scope);
    return scope;
  }

  scope(id: string): SessionScope | undefined { return this.scopes.get(id); }

  /** 주소가 chrome-extension://인 대상: 세션의 탭이어도 에이전트에게 보이지 않고 붙을 수 없다(검증 2회차 A, spec-ext-hiding H4) */
  isExtensionTarget(targetId: unknown): boolean {
    return typeof targetId === 'string' && isExtensionUrl(this.targetInfos.get(targetId)?.url);
  }

  /** 범위가 이 대상을 에이전트에게 보여 주는가: 자기 탭이고 확장 주소가 아니다 */
  visibleTo(scope: SessionScope, targetId: unknown): boolean { return scope.owns(targetId) && !this.isExtensionTarget(targetId); }

  removeScope(id: string): void {
    const scope = this.scopes.get(id);
    this.scopes.delete(id);
    // 세션을 끝내면 tabRemoved보다 먼저 범위가 없어진다: 그 탭의 감시 세션을 여기서 거둔다
    for (const targetId of scope?.targets ?? []) this.unwatchIfUnowned(targetId);
  }

  /**
   * 소유권 알림(page targetId)을 받아 범위에 더한다. 짝이 되는 tab 대상을 먼저 더한다:
   * tab을 쓰는 클라이언트(puppeteer)는 tab에 붙은 뒤 page를 받는다.
   */
  async addTarget(scopeId: string, pageId: string): Promise<void> {
    const scope = this.scopes.get(scopeId);
    if (!scope) return;
    const key = `${scopeId}/${pageId}`;
    this.removedWhileAdding.delete(key);
    this.adding.add(key);
    try {
      await this.ensureInfo(pageId);
      const tabId = await this.tabOf(pageId);
      if (this.removedWhileAdding.has(key)) return; // 찾는 동안 닫혔다
      if (tabId) {
        scope.pairTab(pageId, tabId);
        await scope.addTarget(tabId);
        if (this.removedWhileAdding.has(key)) return; // tab을 더하는 동안 닫혔다(짝 tab은 removeTarget이 이미 뺐다)
      }
      // 에이전트가 page에 붙기 전에 문맥을 다 알아 둔다(범위에 들기 전이라 이 attach를 기다리는 에이전트 연결은 없다)
      await this.watchContexts(pageId);
      if (this.removedWhileAdding.has(key)) return this.unwatchIfUnowned(pageId);
      await scope.addTarget(pageId);
    } finally {
      this.adding.delete(key);
      this.removedWhileAdding.delete(key);
    }
  }

  removeTarget(scopeId: string, pageId: string): void {
    const scope = this.scopes.get(scopeId);
    if (!scope) return;
    const key = `${scopeId}/${pageId}`;
    if (this.adding.has(key)) this.removedWhileAdding.add(key);
    const tabId = scope.tabOfPage(pageId);
    scope.removeTarget(pageId);
    if (tabId) {
      scope.removeTarget(tabId);
      this.pageOfTab.delete(tabId);
    }
    this.unwatchIfUnowned(pageId);
  }

  /** 세션 sessionId가 쓰는 문맥 기록(그 세션이 붙은 대상의 것). 대상을 모르면 빈 기록: 문맥을 가리키는 명령은 모두 거부된다 */
  contextsForSession(sessionId: string): ContextRegistry {
    const target = this.sessionTargets.get(sessionId);
    return target ? this.registry(target) : new ContextRegistry();
  }

  private registry(key: string): ContextRegistry {
    let r = this.contexts.get(key);
    if (!r) { r = new ContextRegistry(); this.contexts.set(key, r); }
    return r;
  }

  private watchContexts(targetId: string): Promise<string | undefined> {
    let w = this.watchers.get(targetId);
    if (!w) { w = this.startWatch(targetId); this.watchers.set(targetId, w); }
    return w;
  }

  private async startWatch(targetId: string): Promise<string | undefined> {
    const attached = await this.pipe.send('Target.attachToTarget', { targetId, flatten: true }).catch(() => undefined);
    const sessionId = attached?.sessionId as string | undefined;
    if (!sessionId) return undefined;
    await this.watchSession(sessionId, targetId);
    return sessionId;
  }

  /** 런처 감시 세션을 켠다: Runtime으로 문맥을 보고, 자식 대상에도 감시 세션을 붙인다(멈추지 않게 waitForDebuggerOnStart는 끈다) */
  private async watchSession(sessionId: string, targetId: string): Promise<void> {
    const reg = this.registry(targetId);
    this.watchTargets.set(sessionId, targetId);
    this.internalSessions.set(sessionId, (m) => this.onWatchEvent(sessionId, reg, m));
    // 이미 있는 문맥은 응답 전에 executionContextCreated로 온다
    await this.pipe.send('Runtime.enable', {}, sessionId).catch(() => undefined);
    await this.pipe.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId).catch(() => undefined);
  }

  private onWatchEvent(sessionId: string, reg: ContextRegistry, m: CdpMessage): void {
    if (m.method === 'Runtime.consoleAPICalled' || m.method === 'Runtime.exceptionThrown') this.releaseConsoleSoon(sessionId);
    if (m.method?.startsWith('Runtime.')) return reg.observe(m);
    const child = m.params?.sessionId;
    if (typeof child !== 'string') return;
    if (m.method === 'Target.attachedToTarget') {
      const info = m.params?.targetInfo as TargetInfo | undefined;
      // 확장 출처 자식은 에이전트에게도 주지 않는다(감시할 것이 없다). 이미 감시하는 대상이면 겹쳐 붙지 않는다
      if (!info?.targetId || isExtensionUrl(info.url) || this.watchers.has(info.targetId)) {
        this.pipe.send('Target.detachFromTarget', { sessionId: child }).catch(() => undefined);
        return;
      }
      let kids = this.watchChildren.get(sessionId);
      if (!kids) { kids = new Set(); this.watchChildren.set(sessionId, kids); }
      kids.add(child);
      this.watchers.set(info.targetId, this.watchSession(child, info.targetId).then(() => child));
    } else if (m.method === 'Target.detachedFromTarget') {
      this.dropWatch(child);
    }
  }

  /** V8은 Runtime을 켠 세션마다 콘솔·예외의 객체를 console 그룹에 묶어 둔다: 감시 세션 몫은 모아서 놓는다 */
  private releaseConsoleSoon(sessionId: string): void {
    if (this.consoleRelease.has(sessionId)) return;
    this.consoleRelease.set(sessionId, setTimeout(() => {
      this.consoleRelease.delete(sessionId);
      if (!this.watchTargets.has(sessionId)) return;
      this.pipe.send('Runtime.releaseObjectGroup', { objectGroup: 'console' }, sessionId).catch(() => undefined);
    }, CONSOLE_RELEASE_DELAY_MS));
  }

  /** 감시 세션과 그 자식 감시 세션의 기록을 지운다 */
  private dropWatch(sessionId: string): void {
    clearTimeout(this.consoleRelease.get(sessionId));
    this.consoleRelease.delete(sessionId);
    for (const child of this.watchChildren.get(sessionId) ?? []) this.dropWatch(child);
    this.watchChildren.delete(sessionId);
    this.internalSessions.delete(sessionId);
    const targetId = this.watchTargets.get(sessionId);
    this.watchTargets.delete(sessionId);
    if (targetId === undefined) return;
    this.watchers.delete(targetId);
    this.contexts.delete(targetId);
  }

  /** 어느 범위에도 없는 대상이면 문맥 감시를 그만둔다 */
  private unwatchIfUnowned(targetId: string): void {
    if ([...this.scopes.values()].some((s) => s.owns(targetId))) return;
    const w = this.watchers.get(targetId);
    if (!w) return;
    this.watchers.delete(targetId);
    this.contexts.delete(targetId);
    void w.then((sessionId) => {
      if (!sessionId) return;
      this.dropWatch(sessionId);
      this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    });
  }

  private async ensureInfo(targetId: string): Promise<void> {
    if (this.targetInfos.has(targetId)) return;
    const r = await this.pipe.send('Target.getTargetInfo', { targetId }).catch(() => undefined);
    if (r) this.targetInfos.set(targetId, r.targetInfo as TargetInfo);
  }

  /** page를 담은 tab 대상을 찾는다. 아직 모르는 tab마다 한 번씩 잠깐 붙어 자식 page를 확인하고 기억한다 */
  private async tabOf(pageId: string): Promise<string | undefined> {
    const { targetInfos } = await this.pipe.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    for (const t of targetInfos as TargetInfo[]) {
      this.targetInfos.set(t.targetId, t);
      if (!this.pageOfTab.has(t.targetId)) this.pageOfTab.set(t.targetId, this.probeTab(t.targetId));
    }
    for (const [tabId, page] of this.pageOfTab) if ((await page) === pageId) return tabId;
    return undefined;
  }

  private async probeTab(tabId: string): Promise<string | undefined> {
    const attached = await this.pipe.send('Target.attachToTarget', { targetId: tabId, flatten: true }).catch(() => undefined);
    const sessionId = attached?.sessionId as string | undefined;
    if (!sessionId) return undefined;
    let pageId: string | undefined;
    this.internalSessions.set(sessionId, (m) => {
      const info = m.params?.targetInfo as TargetInfo | undefined;
      if (m.method === 'Target.attachedToTarget' && info?.type === 'page') pageId = info.targetId;
    });
    try {
      // 이미 있는 자식은 응답 전에 attachedToTarget으로 온다
      await this.pipe.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
    } finally {
      this.internalSessions.delete(sessionId);
      await this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    }
    return pageId;
  }

  /** 클라이언트 요청을 전역 id로 넘긴다 */
  forward(conn: Connection, request: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }, onResponse?: (m: CdpMessage) => void): void {
    const id = this.nextId++;
    const attachTarget = request.method === 'Target.attachToTarget' ? String(request.params?.targetId) : undefined;
    this.pending.set(id, { conn, clientId: request.id, onResponse, attachTarget });
    if (attachTarget) this.expectAttach(conn, attachTarget);
    this.pipe.sendRaw({ ...request, id });
  }

  /** 연결을 대신해 보내는 내부 요청. 응답은 클라이언트에 가지 않는다 */
  call(conn: Connection, method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const attachTarget = method === 'Target.attachToTarget' ? String(params.targetId) : undefined;
      this.pending.set(id, { conn, internal: { resolve, reject }, attachTarget });
      if (attachTarget) this.expectAttach(conn, attachTarget);
      this.pipe.sendRaw({ id, method, params, ...(sessionId ? { sessionId } : {}) });
    });
  }

  /** CDP 세션의 주인을 정한다. 이미 끊긴 연결이면 주인으로 삼지 않고 바로 뗀다(세션이 새지 않게) */
  own(sessionId: string, conn: Connection): void {
    if (conn.closed) {
      this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
      return;
    }
    this.sessionOwners.set(sessionId, conn);
    conn.sessions.add(sessionId);
  }

  ownerOf(sessionId: string): Connection | undefined { return this.sessionOwners.get(sessionId); }

  /** CDP 세션이 붙은 대상의 targetId */
  targetOfSession(sessionId: string): string | undefined { return this.sessionTargets.get(sessionId); }

  /** 연결이 끊겼다: 그 연결의 세션을 떼고 기록을 지운다 */
  release(conn: Connection): void {
    for (const sessionId of conn.sessions) {
      this.sessionOwners.delete(sessionId);
      this.sessionTargets.delete(sessionId);
      this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    }
    conn.sessions.clear();
    // 응답이 아직 안 온 요청은 남겨 둔다: attach 응답이 오면 own()이 닫힌 연결을 보고 세션을 뗀다
    // 대기 중인 attach 항목도 남겨 둔다: 브라우저는 요청 순서대로 attachedToTarget을 보내므로,
    // 이 연결 몫의 이벤트가 같은 탭을 기다리는 다른 연결로 넘어가지 않게 순서를 지킨다(own()이 바로 뗀다)
  }

  private expectAttach(conn: Connection, targetId: string): void {
    const list = this.pendingAttach.get(targetId) ?? [];
    list.push(conn);
    this.pendingAttach.set(targetId, list);
  }

  private takeAttach(targetId: string, conn?: Connection): Connection | undefined {
    const list = this.pendingAttach.get(targetId);
    if (!list?.length) return undefined;
    const index = conn ? list.indexOf(conn) : 0;
    if (index < 0) return undefined;
    const [taken] = list.splice(index, 1);
    if (!list.length) this.pendingAttach.delete(targetId);
    return taken;
  }

  private onMessage(m: CdpMessage): void {
    if (m.id !== undefined) return this.onResponse(m);
    if (m.sessionId) return this.onSessionEvent(m);
    this.onBrowserEvent(m);
  }

  private onResponse(m: CdpMessage): void {
    const p = this.pending.get(m.id as number);
    if (!p) return;
    this.pending.delete(m.id as number);
    // attach 응답: 이벤트가 먼저 와서 주인이 정해지지 않았다면 여기서 정한다
    const attached = m.result?.sessionId;
    if (typeof attached === 'string' && this.withheldAttach.delete(attached)) {
      // 붙는 사이에 확장 주소가 돼 런처가 뗐다: 성공으로 주지 않는다. 대기 항목은 이벤트 때 이미 꺼냈다(두 번 꺼내면 다음 attach가 막기를 건너뛴다, 검증 4회차 CR-1)
      const error = blockedError('확장 프로그램 페이지인 탭에는 붙을 수 없다');
      if (p.internal) return p.internal.reject(new Error(error.message));
      if (!p.conn.closed) p.conn.sendToClient({ id: p.clientId, error, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
      return;
    }
    if (typeof attached === 'string' && p.attachTarget) this.sessionTargets.set(attached, p.attachTarget);
    if (typeof attached === 'string' && !this.sessionOwners.has(attached)) {
      if (p.attachTarget) this.takeAttach(p.attachTarget, p.conn); // 이 요청의 대기 항목만 지운다
      this.own(attached, p.conn);
    } else if (p.attachTarget && m.error) {
      this.takeAttach(p.attachTarget, p.conn); // 실패한 attach의 대기 항목이 남지 않게
    }
    if (p.internal) {
      if (m.error) p.internal.reject(new Error(m.error.message));
      else p.internal.resolve(m.result ?? {});
      return;
    }
    p.onResponse?.(m);
    if (p.conn.closed) return;
    p.conn.sendToClient({ ...m, id: p.clientId });
  }

  private onSessionEvent(m: CdpMessage): void {
    const internal = this.internalSessions.get(m.sessionId as string);
    if (internal) return internal(m);
    const owner = this.sessionOwners.get(m.sessionId as string);
    if (!owner) return;
    // 자식 세션(iframe·worker)은 부모 세션의 주인 것이다. 확장 출처 자식(확장 페이지 iframe)은 주지 않고 뗀다(F-CP-10)
    if (m.method === 'Target.attachedToTarget' && typeof m.params?.sessionId === 'string') {
      const info = m.params.targetInfo as TargetInfo | undefined;
      if (isExtensionUrl(info?.url)) {
        this.withheld.add(m.params.sessionId);
        this.pipe.send('Target.detachFromTarget', { sessionId: m.params.sessionId }).catch(() => undefined);
        return;
      }
      this.own(m.params.sessionId, owner);
      this.parentSession.set(m.params.sessionId, m.sessionId as string);
      if (info?.targetId) this.sessionTargets.set(m.params.sessionId, info.targetId);
    }
    if (m.method === 'Target.detachedFromTarget' && typeof m.params?.sessionId === 'string') {
      if (this.withheld.delete(m.params.sessionId)) return; // 런처가 뗀 확장 출처 자식: 붙은 것도 알리지 않았다
      this.sessionOwners.delete(m.params.sessionId);
      this.sessionTargets.delete(m.params.sessionId);
      this.parentSession.delete(m.params.sessionId);
      owner.sessions.delete(m.params.sessionId);
    }
    const sessionId = m.sessionId as string;
    // 자기 탭(주 프레임)이 확장 주소로 커밋됐다: targetInfoChanged를 기다리지 않고 세션을 빼앗는다(H4).
    // 가기 시작(frameStartedNavigating)만으로는 빼앗지 않는다: 막힌 이동일 수 있다(검증 3회차 Major-2). 그 이벤트는 주소 칸 때문에 주지 않는다
    const target = this.sessionTargets.get(sessionId);
    if (m.method === 'Page.frameNavigated' && target) {
      const frame = m.params?.frame as { id?: string; url?: string; parentId?: string } | undefined;
      if (frame?.id === target && !frame.parentId && isExtensionUrl(frame.url)) return this.revokeSessions(target);
    }
    const shown = filterContextEvent(m, this.contextsForSession(sessionId));
    if (shown) return owner.deliverEvent(shown);
    // 주지 않은 가로챈 요청은 런처가 이어 보낸다(에이전트가 모르는 요청이 멈춘 채 남지 않게)
    const requestId = m.params?.requestId;
    if (m.method === 'Fetch.requestPaused' && typeof requestId === 'string') this.pipe.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => undefined);
    if (m.method === 'Fetch.authRequired' && typeof requestId === 'string') this.pipe.send('Fetch.continueWithAuth', { requestId, authChallengeResponse: { response: 'Default' } }, sessionId).catch(() => undefined);
    // 확장 프레임에서만 멈췄다: 에이전트는 멈춘 줄 모르니(그리고 resume은 허용 밖) 런처가 이어 간다(검증 1회차 F6)
    if (m.method === 'Debugger.paused') this.pipe.send('Debugger.resume', {}, sessionId).catch(() => undefined);
  }

  /**
   * 대상이 확장 출처가 됐다: 에이전트에게 준 그 대상의 세션을 빼앗아 뗀다(이후 이벤트는 주인이 없어 버려진다).
   * 에이전트에게는 detachedFromTarget을 알린다(자식이면 부모 세션으로). 알리지 않으면 도구가 세션이 살아 있다고 믿는다(검증 3회차 Major-2)
   */
  private revokeSessions(targetId: string): void {
    for (const [sessionId, target] of [...this.sessionTargets]) {
      if (target !== targetId) continue;
      const owner = this.sessionOwners.get(sessionId);
      if (!owner) continue; // 런처 자신의 세션은 그대로
      this.sessionOwners.delete(sessionId);
      this.sessionTargets.delete(sessionId);
      owner.sessions.delete(sessionId);
      this.withheld.add(sessionId); // 브라우저의 detachedFromTarget은 이미 알렸으니 주지 않는다
      const parent = this.parentSession.get(sessionId);
      this.parentSession.delete(sessionId);
      owner.deliverEvent({ method: 'Target.detachedFromTarget', params: { sessionId, targetId }, ...(parent ? { sessionId: parent } : {}) });
      this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    }
  }

  private onBrowserEvent(m: CdpMessage): void {
    const params = (m.params ?? {}) as Record<string, unknown>;
    switch (m.method) {
      case 'Target.targetCreated':
      case 'Target.targetInfoChanged': {
        const info = params.targetInfo as TargetInfo;
        this.targetInfos.set(info.targetId, info);
        if (isExtensionUrl(info.url)) this.revokeSessions(info.targetId);
        for (const s of this.scopes.values()) if (s.owns(info.targetId)) for (const c of s.connections) c.onTargetEvent(m);
        return;
      }
      case 'Target.targetDestroyed': {
        const targetId = params.targetId as string;
        for (const s of this.scopes.values()) if (s.owns(targetId)) for (const c of s.connections) c.onTargetEvent(m);
        this.targetInfos.delete(targetId);
        this.unwatchIfUnowned(targetId);
        this.contexts.delete(targetId);
        return;
      }
      case 'Target.attachedToTarget': {
        const sessionId = params.sessionId as string;
        const info = params.targetInfo as TargetInfo;
        const targetId = info.targetId;
        // 붙는 사이에 확장 주소가 됐다: 에이전트 몫이면 주지 않고 뗀다(런처 자신의 세션은 internalSessions로 이미 갔다)
        if (isExtensionUrl(info.url) && (this.sessionOwners.has(sessionId) || this.pendingAttach.has(targetId))) {
          const given = this.sessionOwners.get(sessionId); // 응답이 먼저 와 에이전트가 이미 성공을 받았다
          const owner = given ?? this.takeAttach(targetId);
          this.sessionOwners.delete(sessionId);
          this.sessionTargets.delete(sessionId);
          owner?.sessions.delete(sessionId);
          this.withheld.add(sessionId);
          if (given) given.deliverEvent({ method: 'Target.detachedFromTarget', params: { sessionId, targetId } });
          else this.withheldAttach.add(sessionId);
          this.pipe.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
          return;
        }
        this.sessionTargets.set(sessionId, targetId);
        let owner = this.sessionOwners.get(sessionId);
        if (!owner) {
          owner = this.takeAttach(targetId);
          if (owner) this.own(sessionId, owner);
        }
        owner?.deliverEvent(m);
        return;
      }
      case 'Target.detachedFromTarget': {
        const sessionId = params.sessionId as string;
        if (this.withheld.delete(sessionId)) return; // 런처가 뗀 확장 주소 대상: 붙은 것도 알리지 않았다
        const owner = this.sessionOwners.get(sessionId);
        this.sessionOwners.delete(sessionId);
        this.sessionTargets.delete(sessionId);
        owner?.sessions.delete(sessionId);
        owner?.deliverEvent(m);
        return;
      }
      default:
        return; // 그 밖의 브라우저 수준 이벤트는 어떤 연결에도 주지 않는다
    }
  }
}
