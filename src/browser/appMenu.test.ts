// 카드 20261123-theme-toolbar H2: 메뉴 "보기 > 테마"의 이름
import { describe, expect, it } from 'vitest';
import { appMenuTemplate, type BookmarkMenu } from './appMenu';

const NO_BOOKMARKS: BookmarkMenu = { nodes: [], open: () => undefined };

describe('앱 메뉴 보기 > 테마', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 보기 > 테마 > 시스템 설정·라이트·다크(라디오, 지금 값 체크)`, () => {
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'dark', pick: () => undefined }, { check: () => undefined }, { run: () => undefined }, NO_BOOKMARKS);
      const view = menu.find((m) => m.label === '보기');
      const theme = (view?.submenu as { label?: string; submenu?: unknown }[]).find((m) => m.label === '테마');
      const items = theme?.submenu as { label: string; type: string; checked: boolean }[];
      expect(items.map((i) => [i.label, i.type, i.checked])).toEqual([['시스템 설정', 'radio', false], ['라이트', 'radio', false], ['다크', 'radio', true]]);
    });
  }
});

// 카드 20261123-update-check-now C1: 켜져 있는 동안 나온 새 버전을 바로 확인
describe('앱 메뉴 업데이트 확인', () => {
  for (const [platform, top] of [['darwin', 'Agent Browser'], ['linux', '파일']] as const) {
    it(`${platform}: ${top} 메뉴에 "업데이트 확인…"이 있고 누르면 check를 부른다`, () => {
      let called = 0;
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => { called++; } }, { run: () => undefined }, NO_BOOKMARKS);
      const items = menu.find((m) => m.label === top)?.submenu as { id?: string; label?: string; click?: () => void }[];
      const item = items.find((i) => i.id === 'update-check');
      expect(item?.label).toBe('업데이트 확인…');
      item?.click?.();
      expect(called).toBe(1);
    });
  }
});

// 카드 20261125-tab-usability K2: Chrome과 같은 탭 단축키
describe('앱 메뉴 탭 단축키', () => {
  const expected: [string, string, string][] = [
    ['new-tab', 'CmdOrCtrl+T', 'newTab'], ['reopen-tab', 'CmdOrCtrl+Shift+T', 'reopenTab'], ['duplicate-tab', 'CmdOrCtrl+Shift+K', 'duplicateTab'],
    ['close-tab', 'CmdOrCtrl+W', 'closeTab'], ['focus-address', 'CmdOrCtrl+L', 'focusAddress'], ['reload', 'CmdOrCtrl+R', 'reload'],
    ['back', 'CmdOrCtrl+[', 'back'], ['forward', 'CmdOrCtrl+]', 'forward'], ['next-tab', 'Ctrl+Tab', 'nextTab'], ['prev-tab', 'Ctrl+Shift+Tab', 'prevTab'],
    ['select-tab-1', 'CmdOrCtrl+1', 'selectTab:1'], ['select-tab-8', 'CmdOrCtrl+8', 'selectTab:8'], ['select-tab-last', 'CmdOrCtrl+9', 'selectTab:last'],
  ];
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 항목마다 단축키가 있고 누르면 그 동작을 부른다. 창 닫기는 ⇧⌘W`, () => {
      const ran: string[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined },
        { run: (a) => { ran.push(typeof a === 'string' ? a : `selectTab:${a.selectTab}`); } }, NO_BOOKMARKS);
      const all = menu.flatMap((m) => (m.submenu as { id?: string; accelerator?: string; role?: string; click?: () => void }[]));
      for (const [id, accel, action] of expected) {
        const item = all.find((i) => i.id === id);
        expect(item?.accelerator, id).toBe(accel);
        item?.click?.();
        expect(ran.at(-1), id).toBe(action);
      }
      // ⌘W는 탭 닫기 하나만 쓴다(창 닫기와 겹치지 않게)
      expect(all.filter((i) => i.accelerator === 'CmdOrCtrl+W').map((i) => i.id)).toEqual(['close-tab']);
      expect(all.find((i) => i.role === 'close')?.accelerator).toBe('CmdOrCtrl+Shift+W');
    });
  }
});

// 카드 20261125-bookmarks B1: 메뉴 "북마크"
describe('앱 메뉴 북마크', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 이 페이지 북마크 ⌘D, 아래에 북마크 목록(폴더는 하위 메뉴). Chrome 가져오기는 없다(11-25 사람 결정)`, () => {
      const ran: string[] = [];
      const opened: string[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined },
        { run: (a) => { ran.push(String(a)); } },
        { nodes: [{ id: 'a', title: 'A', url: 'https://a.test/' }, { id: 'f', title: '일', children: [{ id: 'b', title: 'B', url: 'https://b.test/' }] }], open: (id) => { opened.push(id); } });
      const items = menu.find((m) => m.label === '북마크')?.submenu as { id?: string; label?: string; accelerator?: string; click?: () => void; submenu?: unknown }[];
      const toggle = items.find((i) => i.id === 'toggle-bookmark');
      expect([toggle?.label, toggle?.accelerator]).toEqual(['이 페이지 북마크', 'CmdOrCtrl+D']);
      toggle?.click?.();
      // 카드 20261125-bookmark-file: 파일로 가져오기·내보내기
      const fileItems = items.filter((i) => i.id === 'import-bookmarks-file' || i.id === 'export-bookmarks-file');
      expect(fileItems.map((i) => i.label)).toEqual(['파일에서 가져오기…', '파일로 내보내기…']);
      fileItems.forEach((i) => i.click?.());
      items.find((i) => i.id === 'new-bookmark-folder')?.click?.();
      expect(ran).toEqual(['toggleBookmark', 'importBookmarksFile', 'exportBookmarksFile', 'newBookmarkFolder']);
      expect(items.some((i) => i.id === 'import-chrome-bookmarks' || String(i.label).includes('Chrome'))).toBe(false);
      items.find((i) => i.id === 'bookmark-a')?.click?.();
      const folder = items.find((i) => i.label === '일');
      (folder?.submenu as { id?: string; click?: () => void }[]).find((i) => i.id === 'bookmark-b')?.click?.();
      expect(opened).toEqual(['a', 'b']);
    });
  }
});

// 카드 20261127-bookmark-folders G2·G4: 북마크 오른쪽 클릭 메뉴, 새 폴더, 테마 메뉴
import { bookmarkContextMenu, themePopupMenu } from './appMenu';
describe('북마크 오른쪽 클릭 메뉴', () => {
  const nodes = [{ id: 'a', title: 'A', url: 'https://a.test/' }, { id: 'f', title: 'F', children: [{ id: 'g', title: 'G', children: [] }] }];
  const calls: string[] = [];
  const h = {
    open: (id: string, newTab: boolean) => calls.push(`open:${id}:${newTab}`), move: (id: string, to: string | null) => calls.push(`move:${id}:${to}`),
    rename: (id: string) => calls.push(`rename:${id}`), remove: (id: string) => calls.push(`remove:${id}`), newFolder: () => calls.push('newFolder'),
  };
  type Item = { label?: string; click?: () => void; submenu?: Item[]; type?: string };
  const find = (items: Item[], label: string) => items.find((i) => i.label === label);
  it('링크: 열기·새 탭·폴더로 이동(북마크 막대·폴더 경로)·이름 바꾸기·새 폴더·삭제', () => {
    calls.length = 0;
    const m = bookmarkContextMenu(nodes, 'a', h) as Item[];
    expect(m.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual(['열기', '새 탭에서 열기', '폴더로 이동', '이름 바꾸기…', '새 폴더…', '삭제']);
    const move = find(m, '폴더로 이동')!.submenu!;
    expect(move.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual(['북마크 막대', 'F', 'F › G']);
    find(move, 'F › G')!.click!();
    find(m, '이름 바꾸기…')!.click!();
    find(m, '새 폴더…')!.click!();
    expect(calls).toEqual(['move:a:g', 'rename:a', 'newFolder']);
  });
  it('폴더: 하위 목록, 폴더로 이동에는 자기와 자기 안이 없다', () => {
    const m = bookmarkContextMenu(nodes, 'f', h, (id) => calls.push(`child:${id}`)) as Item[];
    const move = find(m, '폴더로 이동')!.submenu!;
    expect(move.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual(['북마크 막대']);
    expect(find(m, '폴더 삭제')).toBeDefined();
  });
  it('빈 곳: 새 폴더…만', () => {
    expect((bookmarkContextMenu(nodes, null, h) as Item[]).map((i) => i.label)).toEqual(['새 폴더…']);
  });
});
describe('테마 메뉴(셀렉트 대신)', () => {
  it('시스템 설정·라이트·다크 라디오, 지금 값에 체크, 고르면 pick', () => {
    const picked: string[] = [];
    const m = themePopupMenu('dark', (mode) => picked.push(mode)) as { label: string; type: string; checked: boolean; click: () => void }[];
    expect(m.map((i) => [i.label, i.type, i.checked])).toEqual([['시스템 설정', 'radio', false], ['라이트', 'radio', false], ['다크', 'radio', true]]);
    m[1].click();
    expect(picked).toEqual(['light']);
  });
});

// 카드 20261127-page-devtools D1: 보기 > 개발자도구(⌥⌘I)는 탭에 연다. 창 UI를 여는 기본 역할(toggleDevTools)은 두지 않는다
describe('앱 메뉴 개발자도구', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 보기 > 개발자도구 ⌥⌘I는 devtools 동작을 부르고, toggleDevTools 역할은 없다`, () => {
      const ran: string[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined },
        { run: (a) => { ran.push(String(a)); } }, NO_BOOKMARKS);
      const items = menu.find((m) => m.label === '보기')?.submenu as { id?: string; label?: string; accelerator?: string; role?: string; click?: () => void }[];
      const devtools = items.find((i) => i.id === 'devtools');
      expect([devtools?.label, devtools?.accelerator]).toEqual(['개발자도구', 'Alt+CmdOrCtrl+I']);
      devtools?.click?.();
      expect(ran).toEqual(['devtools']);
      const roles = menu.flatMap((m) => (m.submenu as { role?: string }[]).map((i) => i.role)).filter(Boolean);
      expect(roles).not.toContain('toggleDevTools');
    });
  }
});

// 카드 20261128-find-zoom F1·Z1: 편집 > 찾기·다음·이전, 보기 > 확대·축소·실제 크기
describe('앱 메뉴 찾기·확대', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 찾기(⌘F·⌘G·⇧⌘G)와 확대(⌘+, ⌘=)·축소(⌘-)·실제 크기(⌘0)가 동작을 부른다`, () => {
      const ran: string[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined },
        { run: (a) => { ran.push(String(a)); } }, NO_BOOKMARKS);
      type Item = { id?: string; label?: string; accelerator?: string; visible?: boolean; click?: () => void };
      const sub = (label: string) => menu.find((m) => m.label === label)?.submenu as Item[];
      const pick = (items: Item[], id: string) => items.find((i) => i.id === id) as Item;
      const edit = sub('편집');
      const view = sub('보기');
      const rows = [
        [pick(edit, 'find'), '찾기…', 'CmdOrCtrl+F', 'find'],
        [pick(edit, 'find-next'), '다음 찾기', 'CmdOrCtrl+G', 'findNext'],
        [pick(edit, 'find-prev'), '이전 찾기', 'Shift+CmdOrCtrl+G', 'findPrev'],
        [pick(view, 'zoom-in'), '확대', 'CmdOrCtrl+Plus', 'zoomIn'],
        [pick(view, 'zoom-in-equal'), '확대', 'CmdOrCtrl+=', 'zoomIn'],
        [pick(view, 'zoom-out'), '축소', 'CmdOrCtrl+-', 'zoomOut'],
        [pick(view, 'zoom-reset'), '실제 크기', 'CmdOrCtrl+0', 'zoomReset'],
      ] as const;
      for (const [item, label, accelerator] of rows) expect([item?.label, item?.accelerator]).toEqual([label, accelerator]);
      expect(pick(view, 'zoom-in-equal').visible).toBe(false); // ⌘=는 숨은 항목(같은 동작)
      for (const [item] of rows) item.click?.();
      expect(ran).toEqual(rows.map((r) => r[3]));
    });
  }
});

// 작업 20261201-capture C3: 보기 > 화면 캡처(⇧⌘S). 다른 항목과 단축키가 겹치지 않는다
describe('앱 메뉴 화면 캡처', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 보기 > 화면 캡처 ⇧⌘S는 capture 동작을 부르고, 그 단축키는 이 항목 하나뿐이다`, () => {
      const ran: string[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined },
        { run: (a) => { ran.push(String(a)); } }, NO_BOOKMARKS);
      type It = { id?: string; label?: string; accelerator?: string; click?: () => void; submenu?: unknown };
      const items = menu.find((m) => m.label === '보기')?.submenu as It[];
      const capture = items.find((i) => i.id === 'capture');
      expect([capture?.label, capture?.accelerator]).toEqual(['화면 캡처', 'CmdOrCtrl+Shift+S']);
      capture?.click?.();
      expect(ran).toEqual(['capture']);
      const all: It[] = [];
      const walk = (list: It[]) => { for (const i of list) { all.push(i); if (Array.isArray(i.submenu)) walk(i.submenu as It[]); } };
      walk(menu as It[]);
      expect(all.filter((i) => i.accelerator === 'CmdOrCtrl+Shift+S').map((i) => i.id)).toEqual(['capture']);
    });
  }
});

// 작업 20261201-recording R6: 보기 > 녹화 시작/녹화 중지(⌥⇧⌘R, 작업 20261202-shortcuts에서 ⇧⌘R에서 옮김). 녹화 중이면 "녹화 중지"뿐이다. 다른 항목과 단축키가 겹치지 않는다
describe('앱 메뉴 보기 > 녹화', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 녹화 중이 아니면 "녹화 시작", 녹화 중이면 "녹화 중지". 둘 다 ⌥⇧⌘R로 record 동작을 부르고 그 단축키는 이 항목 하나뿐이다`, () => {
      type It = { id?: string; label?: string; accelerator?: string; click?: () => void; submenu?: unknown };
      for (const [recording, label] of [[false, '녹화 시작'], [true, '녹화 중지']] as const) {
        const ran: unknown[] = [];
        const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined }, { run: (a) => { ran.push(a); } }, NO_BOOKMARKS, recording);
        const items = menu.find((m) => m.label === '보기')?.submenu as It[];
        const record = items.filter((i) => i.id === 'record' || i.label === '녹화 시작' || i.label === '녹화 중지');
        expect(record.map((i) => [i.id, i.label, i.accelerator]), `녹화 ${recording}`).toEqual([['record', label, 'Alt+Shift+CmdOrCtrl+R']]);
        record[0].click?.();
        expect(ran).toEqual(['record']);
        const all: It[] = [];
        const walk = (list: It[]) => { for (const i of list) { all.push(i); if (Array.isArray(i.submenu)) walk(i.submenu as It[]); } };
        walk(menu as It[]);
        expect(all.filter((i) => i.accelerator === 'Alt+Shift+CmdOrCtrl+R').map((i) => i.id)).toEqual(['record']);
      }
    });
  }
});

// 작업 20261202-shortcuts K1·K2·K4·K5·K6: Chrome·Safari와 같은 단축키(docs/spec-shortcuts.md)
describe('앱 메뉴 단축키 정리', () => {
  type It = { id?: string; label?: string; accelerator?: string; role?: string; visible?: boolean; click?: () => void; submenu?: unknown };
  const expected: [string, string, string][] = [
    ['hard-reload', 'CmdOrCtrl+Shift+R', 'hardReload'], // K1: Chrome "캐시 무시 새로고침"
    ['stop', 'CmdOrCtrl+.', 'stop'], // K2: 로딩 멈추기
    ['next-tab-arrow', 'Alt+CmdOrCtrl+Right', 'nextTab'], ['prev-tab-arrow', 'Alt+CmdOrCtrl+Left', 'prevTab'], // K4: Chrome
    ['next-tab-bracket', 'CmdOrCtrl+Shift+]', 'nextTab'], ['prev-tab-bracket', 'CmdOrCtrl+Shift+[', 'prevTab'], // K4: Safari
    ['print', 'CmdOrCtrl+P', 'print'], // K5
  ];
  for (const platform of ['darwin', 'linux'] as const) {
    it(`${platform}: 새 단축키 항목이 있고 누르면 그 동작을 부르며, 단축키가 메뉴 안에서 겹치지 않는다`, () => {
      const ran: unknown[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined }, { run: (a) => { ran.push(a); } }, NO_BOOKMARKS);
      const all: It[] = [];
      const walk = (list: It[]) => { for (const i of list) { all.push(i); if (Array.isArray(i.submenu)) walk(i.submenu as It[]); } };
      walk(menu as It[]);
      for (const [id, accel, action] of expected) {
        const item = all.find((i) => i.id === id);
        expect(item?.accelerator, id).toBe(accel);
        item?.click?.();
        expect(ran.at(-1), id).toBe(action);
      }
      expect(all.find((i) => i.id === 'print')?.label).toBe('인쇄…');
      expect(all.find((i) => i.id === 'stop')?.label).toBe('멈추기');
      const accels = all.map((i) => i.accelerator).filter((a): a is string => typeof a === 'string');
      expect(accels.filter((a, i) => accels.indexOf(a) !== i), '겹치는 단축키').toEqual([]);
    });
  }
  for (const [platform, top] of [['darwin', 'Agent Browser'], ['linux', '파일']] as const) {
    it(`${platform}: 종료는 Electron 기본 역할이 아니라 묻기를 거치는 quit 동작이다(⌘Q, K7)`, () => {
      const ran: unknown[] = [];
      const menu = appMenuTemplate(platform, 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined }, { run: (a) => { ran.push(a); } }, NO_BOOKMARKS);
      const items = menu.find((m) => m.label === top)?.submenu as It[];
      expect(items.some((i) => i.role === 'quit')).toBe(false);
      const quit = items.find((i) => i.id === 'quit');
      expect(quit?.accelerator).toBe('CmdOrCtrl+Q');
      quit?.click?.();
      expect(ran).toEqual(['quit']);
    });
  }
  it('darwin: 보기 메뉴에 창 전체 화면(togglefullscreen, ⌃⌘F)이 있다 (K6)', () => {
    const menu = appMenuTemplate('darwin', 'Agent Browser', { current: 'system', pick: () => undefined }, { check: () => undefined }, { run: () => undefined }, NO_BOOKMARKS);
    const view = menu.find((m) => m.label === '보기')?.submenu as It[];
    const full = view.find((i) => i.role === 'togglefullscreen');
    expect(full?.accelerator).toBe('Ctrl+Cmd+F');
    expect(full?.label).toBe('전체 화면');
  });
});
