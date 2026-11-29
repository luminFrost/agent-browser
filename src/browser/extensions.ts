import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ExtensionView } from '../shared/tabState';

/**
 * 직접 만든 확장(F-BR-12, 카드 20261128-ext-hiding, DOC-02-FS 16장 3절). 사람이 고른 압축 푼 폴더를 persist:shared에
 * 읽는다. Electron은 읽은 확장을 기억하지 않아 켤 때마다 다시 읽는다. 경로만 extensions.json에 남기고 폴더는 복사하지 않는다.
 * 확장은 같은 세션의 모든 탭에서 돈다(RK-15). 그래서 에이전트 세션이 붙어 있는 동안은 suspend로 내려 둔다(spec-ext-unload, ADR-0012 "바꿈")
 */

export const EXTENSIONS_FILE_NAME = 'extensions.json';
/**
 * 앱을 켤 때 확장 읽기를 기다리는 최대 시간. 보통 확장은 이 안에 읽혀 첫 내 탭에서 콘텐츠 스크립트가 돈다(E2).
 * 넘으면 기다리지 않고 사람 창을 띄운다: 읽기는 계속되고, 끝난 뒤 연 페이지부터 돈다(검증 1회차 F5: 런처 ready를 막지 않게)
 */
export const EXTENSION_START_WAIT_MS = 3_000;
const MANIFEST = 'manifest.json';

export interface ExtensionEntry { path: string; enabled: boolean }
/** 화면·진단에 보이는 항목(DOC-04-API 7장 extensions) */
export type ExtensionRow = ExtensionView;

/** Electron session.extensions 중 쓰는 것 */
export interface ExtensionLoader {
  loadExtension(path: string, options: { allowFileAccess: boolean }): Promise<{ id: string; name: string; version: string }>;
  removeExtension(id: string): void;
  /** 세션에 지금 읽혀 있는 확장(내리기는 목록이 아니라 이것을 기준으로 한다, 검증 2회차) */
  getAllExtensions(): { id: string }[];
}

/** 경로 비교용(끝의 / 등) */
const norm = (p: string) => resolve(p);

/** extensions.json `{"extensions":[{"path","enabled"}]}`. 없거나 틀리면 빈 목록, 형식이 틀린 항목·같은 경로는 버린다 */
export function readExtensionList(profileDir: string): ExtensionEntry[] {
  try {
    const raw = JSON.parse(readFileSync(join(profileDir, EXTENSIONS_FILE_NAME), 'utf8')) as { extensions?: unknown };
    if (!Array.isArray(raw.extensions)) return [];
    const out: ExtensionEntry[] = [];
    for (const e of raw.extensions as unknown[]) {
      if (typeof e !== 'object' || e === null) continue;
      const { path, enabled } = e as Record<string, unknown>;
      if (typeof path !== 'string' || path === '' || typeof enabled !== 'boolean') continue;
      if (out.some((x) => norm(x.path) === norm(path))) continue;
      out.push({ path, enabled });
    }
    return out;
  } catch {
    return [];
  }
}

/** 쓰기에 실패해도 이번 실행 동안은 유지한다 */
export function writeExtensionList(profileDir: string, list: readonly ExtensionEntry[]): void {
  try {
    writeFileSync(join(profileDir, EXTENSIONS_FILE_NAME), JSON.stringify({ extensions: list.map(({ path, enabled }) => ({ path, enabled })) }, null, 2));
  } catch {
    // 프로필 폴더에 쓸 수 없으면 이번 실행만
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class ExtensionManager {
  private list: ExtensionRow[] = [];
  /** 조작을 하나씩 차례로 한다(이어 누른 켜기·끄기·다시 읽기·지우기가 엇갈리지 않게, 검증 1회차 F2) */
  private queue: Promise<unknown> = Promise.resolve();
  /**
   * 에이전트 세션이 붙어 있어 확장을 내려 둔 동안(spec-ext-unload). 이때는 읽지 않고 목록·파일에만 반영하며,
   * 켜진 항목의 상태는 'suspended'다. resume이 켜진 것만 다시 읽는다
   */
  private suspended = false;

  constructor(
    private readonly loader: ExtensionLoader,
    private readonly profileDir: string,
    private readonly onChange: (rows: ExtensionRow[]) => void,
  ) {}

  rows(): ExtensionRow[] { return this.list.map((r) => ({ ...r })); }

  /**
   * 에이전트 세션이 생기기 전에 부른다: 읽혀 있는 확장을 모두 내린다(그 전에 진행 중인 읽기는 줄을 서서 끝난 뒤).
   * 내린 수를 돌려준다(이미 내렸으면 0). 하나라도 내리지 못하면 그 오류로 거부하고 내려 둔 상태로 바꾸지 않는다
   * (부른 쪽이 세션을 만들지 않는다, U6). 그때 이미 내린 것도 다시 읽는다
   */
  suspend(): Promise<number> {
    return this.run(async () => {
      if (this.suspended) return 0;
      // 목록이 아니라 Electron에 실제로 읽힌 것을 내린다: 끄기 때 removeExtension 실패가 삼켜져 목록과 어긋날 수 있다(검증 2회차)
      const present = this.loader.getAllExtensions().map((x) => x.id);
      const removed: string[] = [];
      let error: unknown;
      for (const id of present) {
        try { this.loader.removeExtension(id); removed.push(id); } catch (e) { error ??= e; }
      }
      const left = this.loader.getAllExtensions().length;
      if (error !== undefined || left > 0) {
        // 반쯤 내린 채 남기지 않는다: 목록에서 켜져 있던 것 가운데 지금 Electron에 없는 것은 모두 다시 읽는다
        // (removeExtension이 실제로 뺀 뒤 예외를 내도 removed에 들지 않으므로, 실제 상태와 비교한다 — 후속 C3)
        const now = new Set(this.loader.getAllExtensions().map((x) => x.id));
        for (const row of this.list) if (row.state === 'loaded' && row.id && !now.has(row.id)) await this.loadKeepingEnabled(row);
        this.changed(false);
        throw error instanceof Error ? error : new Error(`확장 프로그램 ${left}개를 내리지 못했다`);
      }
      this.suspended = true;
      // 켜진 것은 오류였던 것도 내려 둠으로 둔다: 다시 읽을 때 다시 시도한다(후속 C2)
      for (const row of this.list) if (row.enabled) row.state = 'suspended';
      this.changed(false);
      return present.length;
    });
  }

  /** 마지막 에이전트 세션이 끝난 뒤: 켜진 확장을 다시 읽는다 */
  resume(): Promise<void> {
    return this.run(async () => {
      if (!this.suspended) return;
      this.suspended = false;
      for (const row of this.list) if (row.enabled) await this.loadKeepingEnabled(row);
      // 내려 둔 동안 같은 확장을 다른 폴더로 더했으면 id를 이제 안다: 먼저 있던 줄만 남긴다(후속 C4, E3 "같은 확장 id는 하나만").
      // 세션 밖 더하기와 같게, 남는 줄이 읽혀 있지 않으면 지우는 줄이 읽은 그 확장을 Electron에서 뺀다(카드 "꺼짐"인데 도는 일이 없게)
      const kept = new Map<string, ExtensionRow>();
      const before = this.list.length;
      this.list = this.list.filter((r) => {
        if (!r.id) return true;
        const first = kept.get(r.id);
        if (!first) { kept.set(r.id, r); return true; }
        if (r.state === 'loaded' && first.state !== 'loaded') {
          try { this.loader.removeExtension(r.id); } catch { /* 이미 빠졌다 */ }
        }
        return false;
      });
      this.changed(this.list.length !== before);
    });
  }

  /**
   * 앱을 켤 때: 저장된 목록에서 켜진 항목을 차례로 읽는다(사람 탭을 만들기 전에 부른다).
   * maxWaitMs까지만 기다린다. 그 뒤에도 읽기는 계속되고 끝나면 onChange로 알린다
   */
  async loadAll(maxWaitMs = EXTENSION_START_WAIT_MS): Promise<void> {
    const done = this.run(async () => {
      this.list = readExtensionList(this.profileDir).map((e) => ({ ...e, state: 'disabled' as const }));
      for (const row of this.list) if (row.enabled) await this.load(row);
      this.changed(false);
    });
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([done, new Promise<void>((ok) => { timer = setTimeout(ok, maxWaitMs); })]);
    clearTimeout(timer);
  }

  /** 사람이 고른 폴더를 더한다. 같은 경로·같은 확장 id면 이미 있는 항목을 돌려준다 */
  add(path: string): Promise<ExtensionRow> {
    return this.run(async () => {
      const existing = this.find(path);
      if (existing) return { ...existing };
      const row: ExtensionRow = { path, enabled: true, state: 'disabled' };
      await this.load(row);
      const same = row.id !== undefined ? this.list.find((r) => r.id === row.id) : undefined;
      if (same) {
        // 같은 확장을 다른 경로로 다시 고름: 있는 항목을 그대로 둔다. 그 항목이 꺼져 있는데 방금 읽혀 버렸으면 다시 뺀다(검증 1회차 F2)
        if (same.state !== 'loaded' && row.state === 'loaded' && row.id) {
          try { this.loader.removeExtension(row.id); } catch { /* 이미 빠졌다 */ }
        }
        return { ...same };
      }
      this.list.push(row);
      this.changed(true);
      return { ...row };
    });
  }

  setEnabled(path: string, on: boolean): Promise<void> {
    return this.run(async () => {
      const row = this.find(path);
      if (!row) return;
      if (on) await this.load(row);
      else { this.unload(row); row.enabled = false; row.state = 'disabled'; }
      this.changed(true);
    });
  }

  /** 고친 확장을 반영한다: 빼고 다시 읽는다 */
  reload(path: string): Promise<void> {
    return this.run(async () => {
      const row = this.find(path);
      if (!row) return;
      if (!row.enabled) return; // 사람이 끈 확장은 다시 읽기로 켜지 않는다(후속 검증 3회차). 켜기는 켜기 단추로 한다
      this.unload(row);
      await this.loadKeepingEnabled(row); // 다시 읽기를 눌러 실패해도 켜기는 그대로(후속 C2)
      this.changed(true);
    });
  }

  /** 빼고 목록에서 지운다. 폴더는 그대로 */
  remove(path: string): Promise<void> {
    return this.run(async () => {
      const row = this.find(path);
      if (!row) return;
      this.unload(row);
      this.list = this.list.filter((r) => r !== row);
      this.changed(true);
    });
  }

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private find(path: string) { return this.list.find((r) => norm(r.path) === norm(path)); }

  private async load(row: ExtensionRow): Promise<void> {
    row.error = undefined;
    if (!existsSync(row.path)) return this.fail(row, '폴더가 없습니다');
    if (!existsSync(join(row.path, MANIFEST))) return this.fail(row, `${MANIFEST}이 없습니다`);
    if (this.suspended) return this.hold(row);
    try {
      const ext = await this.loader.loadExtension(row.path, { allowFileAccess: false });
      Object.assign(row, { id: ext.id, name: ext.name, version: ext.version, enabled: true, state: 'loaded' as const });
    } catch (e) {
      this.fail(row, errorText(e));
    }
  }

  /**
   * 켜져 있던 확장을 다시 읽는다(세션 뒤·다시 읽기·내리기 되돌리기). 실패는 일시적일 수 있으므로(폴더가 잠깐 없음)
   * 켜기는 그대로 두고 오류만 보인다. 다음에 다시 시도한다(후속 C2·C3). 켤 때 읽기·더하기의 실패는 그대로 꺼짐이다(E3)
   */
  private async loadKeepingEnabled(row: ExtensionRow): Promise<void> {
    const was = row.enabled; // 사람이 끈 확장은 꺼짐 그대로(다시 읽기 실패로 켜짐이 저장되지 않게, 후속 검증 2회차)
    await this.load(row);
    if (row.state === 'error') row.enabled = was;
  }

  /** 내려 둔 동안: 읽지 않고 켜진 것으로만 둔다. 이름·버전은 manifest에서 읽어 카드에 보인다 */
  private hold(row: ExtensionRow): void {
    let name: string | undefined;
    let version: string | undefined;
    try {
      const m = JSON.parse(readFileSync(join(row.path, MANIFEST), 'utf8')) as { name?: unknown; version?: unknown };
      if (typeof m.name === 'string') name = m.name;
      if (typeof m.version === 'string') version = m.version;
    } catch { /* manifest를 못 읽으면 이름 없이 둔다 */ }
    Object.assign(row, { enabled: true, state: 'suspended' as const, ...(row.name ? {} : name ? { name } : {}), ...(row.version ? {} : version ? { version } : {}) });
  }

  private fail(row: ExtensionRow, error: string): void {
    Object.assign(row, { state: 'error' as const, enabled: false, error });
  }

  private unload(row: ExtensionRow): void {
    if (row.state === 'loaded' && row.id) {
      try { this.loader.removeExtension(row.id); } catch { /* 이미 빠졌다 */ }
    }
  }

  private changed(save: boolean): void {
    if (save) writeExtensionList(this.profileDir, this.list);
    this.onChange(this.rows());
  }
}
