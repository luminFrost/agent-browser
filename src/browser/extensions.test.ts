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
    getAllExtensions: () => [...loaded.keys()].map((id) => ({ id })),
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

    await m.remove(b);
    expect(loader.loaded.has('id-b')).toBe(false);
    expect(m.rows().map((r) => r.path)).toEqual([a]);
    expect(readExtensionList(dir)).toEqual([{ path: a, enabled: false }]);
  });
});

describe('ExtensionManager 후속(검증 1회차 F2·F5)', () => {
  it('F2: 꺼 둔 확장과 같은 확장(id)을 다른 폴더로 더해도 꺼진 그대로이고, 읽혀 버린 것은 다시 뺀다', async () => {
    const root = profile();
    const a = extDir(root, 'same');
    const b = join(root, 'copy');
    mkdirSync(b);
    writeFileSync(join(b, 'manifest.json'), readFileSync(join(a, 'manifest.json')));
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(a);
    await m.setEnabled(a, false);
    const r = await m.add(b);
    expect(r.path).toBe(a);
    expect(m.rows()).toEqual([expect.objectContaining({ path: a, enabled: false, state: 'disabled' })]);
    expect(loader.loaded.has('id-same')).toBe(false); // 화면은 꺼짐인데 실제로 켜져 있으면 안 된다
  });

  it('F2: 켜기·끄기·다시 읽기·지우기를 이어 눌러도 차례대로 처리되고 마지막 상태가 목록·파일과 같다', async () => {
    const root = profile();
    const dir = extDir(root, 'q');
    const prof = profile();
    let release: () => void = () => undefined;
    const loader = fakeLoader();
    const slow = loader.loadExtension;
    loader.loadExtension = vi.fn(async (path: string, opts: { allowFileAccess: boolean }) => {
      await new Promise<void>((ok) => { release = ok; });
      return slow(path, opts);
    });
    const m = new ExtensionManager(loader, prof, () => undefined);
    const adding = m.add(dir);
    const off = m.setEnabled(dir, false); // 읽는 중에 끄기
    await vi.waitFor(() => expect(loader.loadExtension).toHaveBeenCalled());
    release();
    await adding;
    await off;
    expect(m.rows()).toEqual([expect.objectContaining({ path: dir, enabled: false, state: 'disabled' })]);
    expect(loader.loaded.has('id-q')).toBe(false);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: dir, enabled: false }]);
  });

  it('F5: 켤 때 읽기가 오래 걸리는 확장이 있어도 정한 시간만 기다리고 돌아온다. 읽기는 계속돼 끝나면 알린다', async () => {
    const root = profile();
    const dir = extDir(root, 'slow');
    const prof = profile();
    writeFileSync(join(prof, EXTENSIONS_FILE_NAME), JSON.stringify({ extensions: [{ path: dir, enabled: true }] }));
    let release: () => void = () => undefined;
    const loader = fakeLoader();
    const real = loader.loadExtension;
    loader.loadExtension = vi.fn(async (path: string, opts: { allowFileAccess: boolean }) => {
      await new Promise<void>((ok) => { release = ok; });
      return real(path, opts);
    });
    const seen: string[] = [];
    const m = new ExtensionManager(loader, prof, (rows) => seen.push(rows.map((r) => r.state).join()));
    const started = Date.now();
    await m.loadAll(50);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(loader.loaded.size).toBe(0);
    release();
    await vi.waitFor(() => expect(m.rows()[0].state).toBe('loaded'));
    expect(seen.at(-1)).toBe('loaded');
  });
});

describe('ExtensionManager 내리기(spec-ext-unload U2·U4·U5·U6)', () => {
  const setup = async () => {
    const root = profile();
    const dir = extDir(root, 'u');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    return { dir, prof, loader, m, root };
  };

  it('suspend는 켜진 확장을 모두 내리고 내린 수를 돌려준다. 이미 내렸으면 0. resume은 켜진 것만 다시 읽는다', async () => {
    const { dir, loader, m } = await setup();
    expect(await m.suspend()).toBe(1);
    expect(loader.loaded.size).toBe(0);
    expect(m.rows()).toEqual([expect.objectContaining({ path: dir, enabled: true, state: 'suspended' })]);
    expect(await m.suspend()).toBe(0);
    await m.resume();
    expect(loader.loaded.has('id-u')).toBe(true);
    expect(m.rows()[0].state).toBe('loaded');
  });

  it('U4: 내린 동안 켜기·다시 읽기·더하기는 읽지 않고 목록·파일에만 반영한다. 끄기·지우기는 그대로', async () => {
    const { dir, prof, loader, m, root } = await setup();
    await m.suspend();
    const calls = (loader.loadExtension as ReturnType<typeof vi.fn>).mock.calls.length;
    await m.setEnabled(dir, false);
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: false, state: 'disabled' }));
    await m.setEnabled(dir, true);
    await m.reload(dir);
    const other = extDir(root, 'v');
    const added = await m.add(other);
    expect(added).toEqual(expect.objectContaining({ path: other, enabled: true, state: 'suspended', name: 'v', version: '1.0' }));
    expect((loader.loadExtension as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    expect(m.rows().map((r) => [r.path, r.enabled, r.state])).toEqual([[dir, true, 'suspended'], [other, true, 'suspended']]);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: dir, enabled: true }, { path: other, enabled: true }]);
    await m.remove(other);
    await m.resume();
    expect([...loader.loaded.keys()]).toEqual(['id-u']);
    expect(m.rows().map((r) => r.state)).toEqual(['loaded']);
  });

  it('U5: 켤 때 읽는 중에 부른 suspend는 그 읽기가 끝난 뒤에 내린다', async () => {
    const root = profile();
    const dir = extDir(root, 'w');
    const prof = profile();
    writeFileSync(join(prof, EXTENSIONS_FILE_NAME), JSON.stringify({ extensions: [{ path: dir, enabled: true }] }));
    let release: () => void = () => undefined;
    const loader = fakeLoader();
    const real = loader.loadExtension;
    loader.loadExtension = vi.fn(async (path: string, opts: { allowFileAccess: boolean }) => { await new Promise<void>((ok) => { release = ok; }); return real(path, opts); });
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.loadAll(10); // 기다림을 넘겨 읽기는 아직 진행 중
    const down = m.suspend();
    await vi.waitFor(() => expect(loader.loadExtension).toHaveBeenCalled());
    release();
    expect(await down).toBe(1);
    expect(loader.loaded.size).toBe(0);
    expect(m.rows()[0].state).toBe('suspended');
  });

  it('U6: 내리기에 실패하면 suspend가 그 오류로 거부되고, 확장은 켜진 그대로 남는다', async () => {
    const { loader, m } = await setup();
    loader.removeExtension = vi.fn(() => { throw new Error('remove failed'); });
    await expect(m.suspend()).rejects.toThrow('remove failed');
    expect(m.rows()[0].state).toBe('loaded');
    expect(await m.suspend().catch(() => 'again')).toBe('again'); // 내리지 못한 상태로 굳지 않고 다음에도 다시 시도한다
  });
});

describe('ExtensionManager 내리기는 Electron에 실제로 읽힌 확장 기준(검증 2회차 Major)', () => {
  it('끄기 때 removeExtension이 실패해 목록은 꺼짐인데 Electron에 남아 있어도, suspend가 그것까지 내린다', async () => {
    const root = profile();
    const dir = extDir(root, 'z');
    const loader = fakeLoader();
    const real = loader.removeExtension;
    let failOnce = true;
    loader.removeExtension = vi.fn((id: string) => { if (failOnce) { failOnce = false; throw new Error('busy'); } real(id); });
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(dir);
    await m.setEnabled(dir, false); // 실패가 삼켜져 목록은 꺼짐, Electron에는 남음
    expect(m.rows()[0].state).toBe('disabled');
    expect(loader.loaded.has('id-z')).toBe(true);
    expect(await m.suspend()).toBe(1);
    expect(loader.loaded.size).toBe(0);
  });

  it('내린 뒤에도 Electron에 확장이 남아 있으면 suspend가 거부한다(세션을 만들지 않게)', async () => {
    const root = profile();
    const dir = extDir(root, 'y');
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(dir);
    loader.removeExtension = vi.fn(() => undefined); // 조용히 아무것도 빼지 않는다
    await expect(m.suspend()).rejects.toThrow(/내리지 못했다/);
    expect(m.rows()[0].state).toBe('loaded');
  });
});

describe('확장 내리기 후속(spec-ext-unload-followups C2·C3·C4)', () => {
  it('C2: 다시 읽기에 실패해도 켜기는 그대로이고(파일도), 다음 세션이 끝날 때 다시 시도해 켜진다', async () => {
    const root = profile();
    const dir = extDir(root, 'c2');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    await m.suspend();
    const real = loader.loadExtension;
    loader.loadExtension = vi.fn(async () => { throw new Error('폴더를 잠깐 못 읽음'); });
    await m.resume();
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: true, state: 'error', error: '폴더를 잠깐 못 읽음' }));
    await m.add(extDir(root, 'other')); // 다른 조작으로 목록이 저장돼도
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions[0]).toEqual({ path: dir, enabled: true });
    loader.loadExtension = real;
    await m.suspend();
    await m.resume();
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: true, state: 'loaded' }));
  });

  it('C3: removeExtension이 실제로 뺀 뒤 예외를 내도, 거부한 뒤 목록에서 켜져 있던 것은 모두 다시 읽혀 카드와 실제가 같다', async () => {
    const root = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(extDir(root, 'a3'));
    await m.add(extDir(root, 'b3'));
    const real = loader.removeExtension;
    loader.removeExtension = vi.fn((id: string) => { real(id); throw new Error('뺐지만 예외'); });
    await expect(m.suspend()).rejects.toThrow('뺐지만 예외');
    expect(m.rows().map((r) => r.state)).toEqual(['loaded', 'loaded']);
    expect([...loader.loaded.keys()].sort()).toEqual(['id-a3', 'id-b3']);
  });

  it('C4: 내려 둔 동안 같은 확장을 다른 폴더로 더하면, 다시 읽을 때 먼저 있던 줄만 남고 새 줄은 목록·파일에서 빠진다', async () => {
    const root = profile();
    const a = extDir(root, 'same4');
    const b = join(root, 'copy4');
    mkdirSync(b);
    writeFileSync(join(b, 'manifest.json'), readFileSync(join(a, 'manifest.json')));
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(a);
    await m.suspend();
    await m.add(b);
    expect(m.rows()).toHaveLength(2); // 내려 둔 동안은 id를 몰라 일단 둘
    await m.resume();
    expect(m.rows()).toEqual([expect.objectContaining({ path: a, state: 'loaded', id: 'id-same4' })]);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: a, enabled: true }]);
  });
});

describe('확장 내리기 후속 검증 1회차(C2 다시 읽기·C3 되돌리기·C4 Electron)', () => {
  it('C4: 먼저 있던 줄이 꺼져 있으면, 다시 읽을 때 같은 확장의 새 줄을 지우고 Electron에서도 뺀다(카드 "꺼짐"인데 도는 일이 없다)', async () => {
    const root = profile();
    const a = extDir(root, 'same5');
    const b = join(root, 'copy5');
    mkdirSync(b);
    writeFileSync(join(b, 'manifest.json'), readFileSync(join(a, 'manifest.json')));
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(a);
    await m.setEnabled(a, false);
    await m.suspend();
    await m.add(b);
    await m.resume();
    expect(m.rows()).toEqual([expect.objectContaining({ path: a, enabled: false, state: 'disabled' })]);
    expect(loader.loaded.size).toBe(0);
  });

  it('C2: 사람이 "다시 읽기"를 눌렀는데 읽지 못해도 켜기는 그대로이고 파일에도 켜짐으로 남는다', async () => {
    const root = profile();
    const dir = extDir(root, 'r2');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    loader.loadExtension = vi.fn(async () => { throw new Error('잠깐 못 읽음'); });
    await m.reload(dir);
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: true, state: 'error' }));
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: dir, enabled: true }]);
  });

  it('C3: 내리기 실패 뒤 되돌리며 다시 읽기도 실패하면, 켜기는 그대로 남아 다음 조작으로 꺼짐이 저장되지 않는다', async () => {
    const root = profile();
    const dir = extDir(root, 'r3');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    const real = loader.removeExtension;
    loader.removeExtension = vi.fn((id: string) => { real(id); throw new Error('뺐지만 예외'); });
    loader.loadExtension = vi.fn(async () => { throw new Error('되돌리기도 실패'); });
    await expect(m.suspend()).rejects.toThrow('뺐지만 예외');
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: true, state: 'error' }));
    await m.add(extDir(root, 'other3')).catch(() => undefined);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions[0]).toEqual({ path: dir, enabled: true });
  });

  it('C2: 다음 내리기 때 오류였던 켜진 줄도 "내려 둠"이 된다(다시 읽을 때 다시 시도)', async () => {
    const root = profile();
    const dir = extDir(root, 'r4');
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, profile(), () => undefined);
    await m.add(dir);
    await m.suspend();
    const real = loader.loadExtension;
    loader.loadExtension = vi.fn(async () => { throw new Error('x'); });
    await m.resume();
    loader.loadExtension = real;
    await m.suspend();
    expect(m.rows()[0].state).toBe('suspended');
  });
});

describe('확장 내리기 후속 검증 2회차', () => {
  it('C2: 사람이 끈 확장에서 "다시 읽기"가 실패해도 꺼짐 그대로다(켜진 것만 켜기를 유지한다)', async () => {
    const root = profile();
    const dir = extDir(root, 'off2');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    await m.setEnabled(dir, false);
    loader.loadExtension = vi.fn(async () => { throw new Error('잠깐 못 읽음'); });
    await m.reload(dir);
    expect(m.rows()[0].enabled).toBe(false);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: dir, enabled: false }]);
  });
});

describe('확장 내리기 후속 검증 3회차', () => {
  it('C2: 사람이 끈 확장에서 "다시 읽기"를 눌러도(읽을 수 있어도) 꺼짐 그대로이고 Electron에 읽히지 않는다', async () => {
    const root = profile();
    const dir = extDir(root, 'off3');
    const prof = profile();
    const loader = fakeLoader();
    const m = new ExtensionManager(loader, prof, () => undefined);
    await m.add(dir);
    await m.setEnabled(dir, false);
    await m.reload(dir);
    expect(m.rows()[0]).toEqual(expect.objectContaining({ enabled: false, state: 'disabled' }));
    expect(loader.loaded.size).toBe(0);
    expect(JSON.parse(readFileSync(join(prof, EXTENSIONS_FILE_NAME), 'utf8')).extensions).toEqual([{ path: dir, enabled: false }]);
    await m.suspend(); // 세션 중에 눌러도 마찬가지
    await m.reload(dir);
    await m.resume();
    expect(loader.loaded.size).toBe(0);
  });
});
