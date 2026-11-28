import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EXTENSIONS_FILE_NAME, ExtensionManager, readExtensionList, writeExtensionList, type ExtensionLoader } from './extensions';

const profile = () => mkdtempSync(join(tmpdir(), 'ab-ext-'));
/** manifest.json이 있는 확장 폴더 */
const extDir = (root: string, name: string) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ name, version: '1.0', manifest_version: 3 }));
  return dir;
};
/** Electron session.extensions 대신: 경로마다 id를 만들고, 읽은 것을 기억한다 */
const fakeLoader = () => {
  const loaded = new Map<string, string>();
  const loader: ExtensionLoader & { loaded: Map<string, string> } = {
    loaded,
    loadExtension: vi.fn(async (path: string, opts: { allowFileAccess: boolean }) => {
      expect(opts.allowFileAccess).toBe(false);
      const m = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8')) as { name: string; version: string };
      const id = `id-${m.name}`;
      loaded.set(id, path);
      return { id, name: m.name, version: m.version };
    }),
    removeExtension: vi.fn((id: string) => { loaded.delete(id); }),
  };
  return loader;
};

describe('extensions.json (F-BR-12, DOC-04-API 10장)', () => {
  it('없거나 틀리면 빈 목록, 형식이 틀린 항목·같은 경로는 버린다', () => {
    const dir = profile();
    expect(readExtensionList(dir)).toEqual([]);
    writeFileSync(join(dir, EXTENSIONS_FILE_NAME), '{not json');
    expect(readExtensionList(dir)).toEqual([]);
    writeFileSync(join(dir, EXTENSIONS_FILE_NAME), JSON.stringify({ extensions: [
      { path: '/a', enabled: true }, { path: '/a', enabled: false }, { path: 3, enabled: true }, { path: '/b' }, { path: '', enabled: true }, { path: '/c', enabled: false }, 'x',
    ] }));
    expect(readExtensionList(dir)).toEqual([{ path: '/a', enabled: true }, { path: '/c', enabled: false }]);
  });

  it('쓰고 다시 읽으면 같다', () => {
    const dir = profile();
    writeExtensionList(dir, [{ path: '/x', enabled: true }, { path: '/y', enabled: false }]);
    expect(JSON.parse(readFileSync(join(dir, EXTENSIONS_FILE_NAME), 'utf8'))).toEqual({ extensions: [{ path: '/x', enabled: true }, { path: '/y', enabled: false }] });
    expect(readExtensionList(dir)).toEqual([{ path: '/x', enabled: true }, { path: '/y', enabled: false }]);
  });
});

describe('ExtensionManager (F-BR-12, E2·E3)', () => {
  it('추가하면 읽고 저장한다. 같은 경로는 한 번만', async () => {
    const dir = profile();
    const a = extDir(dir, 'alpha');
    const loader = fakeLoader();
    const changes: number[] = [];
    const m = new ExtensionManager(loader, dir, (rows) => changes.push(rows.length));
    const row = await m.add(a);
    expect(row).toMatchObject({ path: a, enabled: true, state: 'loaded', id: 'id-alpha', name: 'alpha', version: '1.0' });
    await m.add(`${a}/`);
    expect(m.rows()).toHaveLength(1);
    expect(loader.loadExtension).toHaveBeenCalledTimes(1);
    expect(readExtensionList(dir)).toEqual([{ path: a, enabled: true }]);
    expect(changes.length).toBeGreaterThan(0);
  });

  it('manifest.json이 없거나 폴더가 없으면 오류 카드(켜기 해제), 읽기 실패는 그 이유', async () => {
    const dir = profile();
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, dir, () => undefined);
    expect(await m.add(empty)).toMatchObject({ state: 'error', enabled: false, error: 'manifest.json이 없습니다' });
    expect(loader.loadExtension).not.toHaveBeenCalled();
    const bad = extDir(dir, 'bad');
    loader.loadExtension = vi.fn(async () => { throw new Error('Manifest file is invalid'); });
    expect(await m.add(bad)).toMatchObject({ state: 'error', enabled: false, error: 'Manifest file is invalid' });
    writeExtensionList(dir, [{ path: join(dir, 'gone'), enabled: true }]);
    const m2 = new ExtensionManager(fakeLoader(), dir, () => undefined);
    await m2.loadAll();
    expect(m2.rows()).toEqual([expect.objectContaining({ state: 'error', error: '폴더가 없습니다' })]);
  });

  it('같은 확장 id는 하나만(다른 경로로 같은 확장)', async () => {
    const dir = profile();
    const a = extDir(dir, 'same');
    const b = extDir(join(dir, 'copy'), 'same');
    const m = new ExtensionManager(fakeLoader(), dir, () => undefined);
    await m.add(a);
    const again = await m.add(b);
    expect(again.path).toBe(a);
    expect(m.rows()).toHaveLength(1);
  });

  it('켤 때는 켜진 항목만 차례로 읽고, 끄기·다시 읽기·지우기가 된다', async () => {
    const dir = profile();
    const a = extDir(dir, 'a');
    const b = extDir(dir, 'b');
    writeExtensionList(dir, [{ path: a, enabled: true }, { path: b, enabled: false }]);
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, dir, () => undefined);
    await m.loadAll();
    expect(m.rows().map((r) => [r.path, r.state])).toEqual([[a, 'loaded'], [b, 'disabled']]);
    expect(loader.loadExtension).toHaveBeenCalledTimes(1);

    await m.setEnabled(a, false);
    expect(loader.removeExtension).toHaveBeenCalledWith('id-a');
    expect(m.rows()[0]).toMatchObject({ enabled: false, state: 'disabled' });
    await m.setEnabled(b, true);
    expect(m.rows()[1]).toMatchObject({ enabled: true, state: 'loaded', name: 'b' });

    await m.reload(b);
    expect(loader.removeExtension).toHaveBeenCalledWith('id-b');
    expect(loader.loaded.has('id-b')).toBe(true);

    m.remove(b);
    expect(loader.loaded.has('id-b')).toBe(false);
    expect(m.rows().map((r) => r.path)).toEqual([a]);
    expect(readExtensionList(dir)).toEqual([{ path: a, enabled: false }]);
  });
});
