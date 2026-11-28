import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * 직접 만든 확장(F-BR-12, 카드 20261128-ext-hiding, DOC-02-FS 16장 3절). 사람이 고른 압축 푼 폴더를 persist:shared에
 * 읽는다. Electron은 읽은 확장을 기억하지 않아 켤 때마다 다시 읽는다. 경로만 extensions.json에 남기고 폴더는 복사하지 않는다.
 * 확장은 사람·에이전트 탭 모두에서 돈다(RK-15). 에이전트가 확장 문맥을 쓰지 못하게 하는 것은 런처의 몫이다(F-CP-10)
 */

export const EXTENSIONS_FILE_NAME = 'extensions.json';
const MANIFEST = 'manifest.json';

export interface ExtensionEntry { path: string; enabled: boolean }
export type ExtensionState = 'loaded' | 'disabled' | 'error';
export interface ExtensionRow extends ExtensionEntry {
  state: ExtensionState;
  id?: string;
  name?: string;
  version?: string;
  error?: string;
}

/** Electron session.extensions 중 쓰는 것 */
export interface ExtensionLoader {
  loadExtension(path: string, options: { allowFileAccess: boolean }): Promise<{ id: string; name: string; version: string }>;
  removeExtension(id: string): void;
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

  constructor(
    private readonly loader: ExtensionLoader,
    private readonly profileDir: string,
    private readonly onChange: (rows: ExtensionRow[]) => void,
  ) {}

  rows(): ExtensionRow[] { return this.list.map((r) => ({ ...r })); }

  /** 앱을 켤 때: 저장된 목록에서 켜진 항목을 차례로 읽는다(사람 탭을 만들기 전에 부른다) */
  async loadAll(): Promise<void> {
    this.list = readExtensionList(this.profileDir).map((e) => ({ ...e, state: 'disabled' as const }));
    for (const row of this.list) if (row.enabled) await this.load(row);
    this.changed(false);
  }

  /** 사람이 고른 폴더를 더한다. 같은 경로·같은 확장 id면 이미 있는 항목을 돌려준다 */
  async add(path: string): Promise<ExtensionRow> {
    const existing = this.find(path);
    if (existing) return { ...existing };
    const row: ExtensionRow = { path, enabled: true, state: 'disabled' };
    await this.load(row);
    const same = row.id !== undefined ? this.list.find((r) => r.id === row.id) : undefined;
    if (same) return { ...same }; // 같은 확장을 다른 경로로 다시 고름: Electron은 같은 확장을 돌려준다
    this.list.push(row);
    this.changed(true);
    return { ...row };
  }

  async setEnabled(path: string, on: boolean): Promise<void> {
    const row = this.find(path);
    if (!row) return;
    if (on) await this.load(row);
    else { this.unload(row); row.enabled = false; row.state = 'disabled'; }
    this.changed(true);
  }

  /** 고친 확장을 반영한다: 빼고 다시 읽는다 */
  async reload(path: string): Promise<void> {
    const row = this.find(path);
    if (!row) return;
    this.unload(row);
    await this.load(row);
    this.changed(true);
  }

  /** 빼고 목록에서 지운다. 폴더는 그대로 */
  remove(path: string): void {
    const row = this.find(path);
    if (!row) return;
    this.unload(row);
    this.list = this.list.filter((r) => r !== row);
    this.changed(true);
  }

  private find(path: string) { return this.list.find((r) => norm(r.path) === norm(path)); }

  private async load(row: ExtensionRow): Promise<void> {
    row.error = undefined;
    if (!existsSync(row.path)) return this.fail(row, '폴더가 없습니다');
    if (!existsSync(join(row.path, MANIFEST))) return this.fail(row, `${MANIFEST}이 없습니다`);
    try {
      const ext = await this.loader.loadExtension(row.path, { allowFileAccess: false });
      Object.assign(row, { id: ext.id, name: ext.name, version: ext.version, enabled: true, state: 'loaded' as const });
    } catch (e) {
      this.fail(row, errorText(e));
    }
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
