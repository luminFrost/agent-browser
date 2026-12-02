import type { MenuItemConstructorOptions } from 'electron';
import { THEME_MODES, type ThemeMode } from './settings';
import { findById, folderChoices, isFolder, type BookmarkNode } from './bookmarks';
import { CAPTURE_ACCELERATOR, INSPECT_ACCELERATOR } from './pageMenu';

/** 화면 모드 이름(카드 20261123-theme-mode). 주소창 줄 테마 버튼(선택 목록)과 같은 글자 */
export const THEME_LABELS: Record<ThemeMode, string> = { system: '시스템 설정', light: '라이트', dark: '다크' };
/** 메뉴 "보기 > 테마"의 모드 항목 id */
export const themeMenuId = (mode: ThemeMode) => `theme-${mode}`;

/** 메뉴의 화면 모드: 지금 값과 고를 때 부를 곳 */
export interface ThemeMenu { current: ThemeMode; pick(mode: ThemeMode): void }
/** 메뉴 "업데이트 확인…"을 누를 때 부를 곳(카드 20261123-update-check-now) */
export interface UpdateMenu { check(): void }
/** 탭 단축키 동작(카드 20261125-tab-usability K2). selectTab은 1~8번째 또는 마지막 */
export type TabAction = 'newTab' | 'reopenTab' | 'duplicateTab' | 'closeTab' | 'focusAddress' | 'reload' | 'back' | 'forward'
  | 'nextTab' | 'prevTab' | 'toggleBookmark' | 'importBookmarksFile' | 'exportBookmarksFile' | 'newBookmarkFolder' | 'devtools'
  | 'find' | 'findNext' | 'findPrev' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'capture' | 'record'
  | 'hardReload' | 'stop' | 'print' | 'quit' | { selectTab: number | 'last' };
/** 메뉴의 탭 동작을 부를 곳(사람 창) */
export interface TabMenu { run(action: TabAction): void }
/** 메뉴 "북마크" 아래 목록과 고를 때 부를 곳(카드 20261125-bookmarks) */
export interface BookmarkMenu { nodes: BookmarkNode[]; open(id: string): void }
/** 북마크 메뉴 항목 id(시험·진단이 누른다) */
export const bookmarkMenuId = (id: string) => `bookmark-${id}`;
/** 북마크 목록 → 메뉴 항목(폴더는 하위 메뉴). 앱 메뉴 "북마크"와 북마크 막대의 폴더 메뉴가 같이 쓴다 */
export function bookmarkMenuItems(nodes: BookmarkNode[], open: (id: string) => void): MenuItemConstructorOptions[] {
  return nodes.map((n) => (isFolder(n)
    ? { label: n.title || '(이름 없음)', submenu: n.children.length ? bookmarkMenuItems(n.children, open) : [{ label: '(비어 있음)', enabled: false }] }
    : { id: bookmarkMenuId(n.id), label: n.title || n.url, click: () => open(n.id) }));
}
/** 북마크 오른쪽 클릭 메뉴가 부를 곳 */
export interface BookmarkActions {
  open(id: string, newTab: boolean): void;
  move(id: string, folderId: string | null): void;
  rename(id: string): void;
  remove(id: string): void;
  newFolder(): void;
}

/**
 * 북마크 막대 오른쪽 클릭 메뉴(카드 20261127-bookmark-folders G2). id가 null이면 막대의 빈 곳.
 * 폴더를 눌렀을 때(openChild가 있으면) 메뉴 맨 위에 하위 목록을 둔다
 */
export function bookmarkContextMenu(nodes: BookmarkNode[], id: string | null, a: BookmarkActions, openChild?: (id: string) => void): MenuItemConstructorOptions[] {
  const newFolder: MenuItemConstructorOptions = { label: '새 폴더…', click: () => a.newFolder() };
  const node = id === null ? undefined : findById(nodes, id);
  if (!node) return [newFolder];
  const move: MenuItemConstructorOptions = {
    label: '폴더로 이동',
    submenu: [
      { label: '북마크 막대', click: () => a.move(node.id, null) },
      ...folderChoices(nodes, isFolder(node) ? node.id : undefined).map((f) => ({ label: f.label, click: () => a.move(node.id, f.id) })),
    ],
  };
  const common: MenuItemConstructorOptions[] = [move, { label: '이름 바꾸기…', click: () => a.rename(node.id) }, newFolder, { type: 'separator' }];
  if (isFolder(node)) {
    const children = openChild ? bookmarkMenuItems(node.children, openChild) : [];
    return [...children, ...(children.length ? [{ type: 'separator' as const }] : []), ...common, { label: '폴더 삭제', click: () => a.remove(node.id) }];
  }
  return [
    { label: '열기', click: () => a.open(node.id, false) },
    { label: '새 탭에서 열기', click: () => a.open(node.id, true) },
    { type: 'separator' },
    ...common,
    { label: '삭제', click: () => a.remove(node.id) },
  ];
}

/** 주소창 줄 테마 버튼의 메뉴(셀렉트 대신. 듀얼 모니터에서 셀렉트 목록이 다른 화면에 뜨던 것, G4) */
export function themePopupMenu(current: ThemeMode, pick: (mode: ThemeMode) => void): MenuItemConstructorOptions[] {
  return THEME_MODES.map((mode) => ({ label: THEME_LABELS[mode], type: 'radio' as const, checked: mode === current, click: () => pick(mode) }));
}
/** 숫자로 고르는 탭 수(⌘1~⌘8). ⌘9는 마지막 탭(Chrome과 같다) */
const NUMBERED_TABS = 8;
/**
 * 녹화 시작·중지 단축키(작업 20261201-recording). ⇧⌘R은 Chrome의 캐시 무시 새로고침·Safari의 읽기 모드라 손버릇으로 눌러 녹화가 시작되지 않게
 * Chrome·Safari·macOS가 쓰지 않는 ⌥⇧⌘R로 옮겼다(작업 20261202-shortcuts K1, 사람 결정)
 */
export const RECORD_ACCELERATOR = 'Alt+Shift+CmdOrCtrl+R';
/** 메뉴 "업데이트 확인…" 항목 id */
export const UPDATE_CHECK_MENU_ID = 'update-check';

/**
 * 앱 메뉴(카드 20261123-qa-followups Q5, DOC-03-UI UI-F6). 정하지 않으면 Electron 기본 메뉴가 붙어
 * 다시 로드·개발자 도구로 사람 창 UI를 다시 불러오거나 열 수 있다. 종료·편집(복사·붙여넣기 단축키)·보기(화면 모드)·창만 둔다.
 */
export function appMenuTemplate(
  platform: NodeJS.Platform, appName: string, theme: ThemeMenu, update: UpdateMenu, tabs: TabMenu, bookmarks: BookmarkMenu, recording = false,
): MenuItemConstructorOptions[] {
  const act = (id: string, label: string, accelerator: string, action: TabAction): MenuItemConstructorOptions => ({ id, label, accelerator, click: () => tabs.run(action) });
  // 파일: 탭을 열고 닫는다(Chrome의 파일 메뉴와 같은 자리·단축키)
  const tabFile: MenuItemConstructorOptions[] = [
    act('new-tab', '새 탭', 'CmdOrCtrl+T', 'newTab'),
    act('reopen-tab', '닫은 탭 다시 열기', 'CmdOrCtrl+Shift+T', 'reopenTab'),
    act('duplicate-tab', '탭 복제', 'CmdOrCtrl+Shift+K', 'duplicateTab'),
    act('focus-address', '주소창으로', 'CmdOrCtrl+L', 'focusAddress'),
    { type: 'separator' },
    // 지금 보이는 탭을 macOS 인쇄 창으로(인쇄 창에서 PDF 저장, 작업 20261202-shortcuts K5)
    act('print', '인쇄…', 'CmdOrCtrl+P', 'print'),
    { type: 'separator' },
    act('close-tab', '탭 닫기', 'CmdOrCtrl+W', 'closeTab'),
  ];
  const tabMenu: MenuItemConstructorOptions = {
    label: '탭',
    submenu: [
      act('next-tab', '다음 탭', 'Ctrl+Tab', 'nextTab'),
      act('prev-tab', '이전 탭', 'Ctrl+Shift+Tab', 'prevTab'),
      // Chrome(⌘⌥→·←)·Safari(⇧⌘]·[)의 탭 이동 키. 같은 동작의 숨은 항목(작업 20261202-shortcuts K4)
      { ...act('next-tab-arrow', '다음 탭', 'Alt+CmdOrCtrl+Right', 'nextTab'), visible: false },
      { ...act('prev-tab-arrow', '이전 탭', 'Alt+CmdOrCtrl+Left', 'prevTab'), visible: false },
      { ...act('next-tab-bracket', '다음 탭', 'CmdOrCtrl+Shift+]', 'nextTab'), visible: false },
      { ...act('prev-tab-bracket', '이전 탭', 'CmdOrCtrl+Shift+[', 'prevTab'), visible: false },
      { type: 'separator' },
      ...Array.from({ length: NUMBERED_TABS }, (_, i) => act(`select-tab-${i + 1}`, `${i + 1}번째 탭`, `CmdOrCtrl+${i + 1}`, { selectTab: i + 1 })),
      act('select-tab-last', '마지막 탭', `CmdOrCtrl+${NUMBERED_TABS + 1}`, { selectTab: 'last' }),
    ],
  };
  const bookmarkItems = (nodes: BookmarkNode[]) => bookmarkMenuItems(nodes, bookmarks.open);
  const bookmarkMenu: MenuItemConstructorOptions = {
    label: '북마크',
    submenu: [
      act('toggle-bookmark', '이 페이지 북마크', 'CmdOrCtrl+D', 'toggleBookmark'),
      // 북마크 HTML 파일(브라우저 내보내기 형식, 카드 20261125-bookmark-file)
      { id: 'import-bookmarks-file', label: '파일에서 가져오기…', click: () => tabs.run('importBookmarksFile') },
      { id: 'export-bookmarks-file', label: '파일로 내보내기…', click: () => tabs.run('exportBookmarksFile') },
      { id: 'new-bookmark-folder', label: '새 폴더…', click: () => tabs.run('newBookmarkFolder') },
      ...(bookmarks.nodes.length ? [{ type: 'separator' as const }, ...bookmarkItems(bookmarks.nodes)] : []),
    ],
  };
  // 창 닫기는 ⇧⌘W(⌘W는 탭 닫기)
  const closeWindow: MenuItemConstructorOptions = { role: 'close', label: '창 닫기', accelerator: 'CmdOrCtrl+Shift+W' };
  const checkUpdate: MenuItemConstructorOptions = { id: UPDATE_CHECK_MENU_ID, label: '업데이트 확인…', click: () => update.check() };
  // 종료: Electron 기본 역할(role 'quit') 대신 묻기를 거치는 동작(작업 20261202-shortcuts K7). 종료 신호·로그아웃도 기본 역할과 같은 길로 와서 구별할 수 없기 때문이다
  const quitItem: MenuItemConstructorOptions = { id: 'quit', label: `${appName} 종료`, accelerator: 'CmdOrCtrl+Q', click: () => tabs.run('quit') };
  const edit: MenuItemConstructorOptions = {
    label: '편집',
    submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      // 페이지 안 찾기: 내 탭에만(카드 20261128-find-zoom F1·F2, D-7)
      { type: 'separator' },
      act('find', '찾기…', 'CmdOrCtrl+F', 'find'),
      act('find-next', '다음 찾기', 'CmdOrCtrl+G', 'findNext'),
      act('find-prev', '이전 찾기', 'Shift+CmdOrCtrl+G', 'findPrev'),
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: '보기',
    submenu: [
      act('reload', '새로고침', 'CmdOrCtrl+R', 'reload'),
      // Chrome과 같은 캐시 무시 새로고침(⇧⌘R, 작업 20261202-shortcuts K1)과 로딩 멈추기(⌘., K2. Esc는 페이지에 가야 하므로 메뉴에 걸지 않는다)
      act('hard-reload', '캐시 무시 새로고침', 'CmdOrCtrl+Shift+R', 'hardReload'),
      act('stop', '멈추기', 'CmdOrCtrl+.', 'stop'),
      act('back', '뒤로', 'CmdOrCtrl+[', 'back'),
      act('forward', '앞으로', 'CmdOrCtrl+]', 'forward'),
      { type: 'separator' },
      // 확대·축소: 내 탭에만, 사이트마다 기억(카드 20261128-find-zoom Z1·Z2). ⌘=는 Shift 없이 누르는 ⌘+라 같은 동작의 숨은 항목
      act('zoom-in', '확대', 'CmdOrCtrl+Plus', 'zoomIn'),
      { ...act('zoom-in-equal', '확대', 'CmdOrCtrl+=', 'zoomIn'), visible: false },
      act('zoom-out', '축소', 'CmdOrCtrl+-', 'zoomOut'),
      act('zoom-reset', '실제 크기', 'CmdOrCtrl+0', 'zoomReset'),
      { type: 'separator' },
      // 지금 보이는 탭(내 탭 또는 보는 세션의 탭)에 별도 창으로 연다. 창 UI에는 열지 않는다(카드 20261127-page-devtools D1·D2)
      act('devtools', '개발자도구', INSPECT_ACCELERATOR, 'devtools'),
      // 지금 보이는 탭(내 탭 또는 보는 세션의 탭)의 보이는 부분을 PNG로(작업 20261201-capture)
      act('capture', '화면 캡처', CAPTURE_ACCELERATOR, 'capture'),
      // 지금 보이는 내 탭의 화면·소리를 MP4로(작업 20261201-recording). 녹화 중이면 같은 자리가 "녹화 중지"(하나씩, R6)
      act('record', recording ? '녹화 중지' : '녹화 시작', RECORD_ACCELERATOR, 'record'),
      { type: 'separator' },
      {
      label: '테마',
      submenu: THEME_MODES.map((mode) => ({
        id: themeMenuId(mode), label: THEME_LABELS[mode], type: 'radio' as const, checked: theme.current === mode, click: () => theme.pick(mode),
      })),
    }],
  };
  if (platform === 'darwin') {
    // 창 전체 화면(⌃⌘F, macOS 관례. 작업 20261202-shortcuts K6). 동영상·페이지의 HTML 전체 화면은 사이트 권한 작업에서 다룬다
    const viewMac: MenuItemConstructorOptions = {
      ...view,
      submenu: [...(view.submenu as MenuItemConstructorOptions[]), { type: 'separator' }, { role: 'togglefullscreen', label: '전체 화면', accelerator: 'Ctrl+Cmd+F' }],
    };
    return [
      { label: appName, submenu: [{ role: 'about' }, checkUpdate, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, quitItem] },
      { label: '파일', submenu: tabFile },
      edit,
      viewMac,
      bookmarkMenu,
      tabMenu,
      { label: '창', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, closeWindow] },
    ];
  }
  return [
    { label: '파일', submenu: [...tabFile, { type: 'separator' }, checkUpdate, { type: 'separator' }, quitItem] },
    edit,
    view,
    bookmarkMenu,
    tabMenu,
    { label: '창', submenu: [{ role: 'minimize' }, closeWindow] },
  ];
}
