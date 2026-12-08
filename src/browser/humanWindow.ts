import { app, BrowserWindow, clipboard, ClipboardItem, ipcMain, nativeTheme, webContents, type MenuItemConstructorOptions, type WebContentsView } from 'electron';
import { printFailed } from './quitGuard';
import { pathToFileURL } from 'node:url';
import { isHumanUiUrl } from './humanUiGuard';
import { join } from 'node:path';
import { TabStrip } from './tabStrip';
import { followMoveKey } from './followMove';
import { SHARED_PARTITION } from '../shared/constants';
import type { FindView, HumanCommand, HumanToolbarState, SessionView } from '../shared/tabState';
import type { ApprovalView } from '../shared/approval';
import type { ContentArea } from './agentSession';
import type { Rect } from '../shared/ipc';
import { isThemeMode, type ThemeMode } from './settings';
import type { UpdateState } from './update';
import type { TabAction } from './appMenu';
import type { BookmarkNode } from './bookmarks';
import { pageContextMenu, viewingContextMenu, type PageMenuParams } from './pageMenu';
import { stepZoom, zoomCss, zoomHost, zoomPercent } from './zoom';
import type { RecordingShown } from './recording';

/** 어두운 모드 탭 막대 색(Chrome Google Grey 900). human.css의 --frame 어두운 값과 같다 */
export const DARK_FRAME_COLOR = '#202124';

/** 전체 화면 나가기를 부르는 따로 된 실행 공간 번호(페이지의 main world가 아닌 아무 번호, 작업 20261203-site-permissions) */
const EXIT_FULLSCREEN_WORLD_ID = 1_001;
/** 탭 막대 + 주소창 줄 + 북마크 막대 높이(px). renderer/human/human.css의 --toolbar-height와 같아야 한다 */
const TOOLBAR_HEIGHT = 118;
/** 지켜보기 패널 너비(px). renderer/human/human.css의 --panel-width와 같아야 한다 */
const PANEL_WIDTH = 280;
/** 탭 내용이 들어가는 자리. 사람 탭과 세션 탭이 같은 자리를 쓴다 */
export const CONTENT_AREA: ContentArea = { topInset: TOOLBAR_HEIGHT, rightInset: PANEL_WIDTH };

/** 왼쪽 영역에 지금 보이는 것 */
export type Shown = ({ view: 'human'; contentsId?: number } | { view: 'session'; sessionId: string; contentsId?: number }) & {
  /** 비켜 둔 세션 탭이 창 안에 드러난 자리(E4 진단용) */
  exposed: Rect[];
  /** 창 내용 크기 */
  content: { width: number; height: number };
  /** 마지막으로 키보드 포커스를 받은 webContents id(E3 진단용) */
  focusedContentsId?: number;
  /** 키보드 포커스가 창 UI(주소창·패널)에 있다(E3 진단용) */
  focusedUi: boolean;
  /** 사람 창이 OS에서 앞(포커스)에 있다(E3 진단용) */
  windowFocused: boolean;
  /** 화면에 없는 탭이 포커스를 받은 횟수(E3 진단용) */
  offscreenFocusCount: number;
  /** 사람 창이 OS 전체 화면이다 */
  windowFullScreen: boolean;
  /** 페이지 전체 화면(requestFullscreen) 중인 내 탭의 webContents id(작업 20261203-site-permissions P4) */
  htmlFullscreen?: number;
  /** 왼쪽 영역에 보이는 탭 view의 자리 */
  viewBounds?: Rect;
};

export interface HumanWindow {
  win: BrowserWindow;
  tabs: TabStrip;
  /** 지켜보기 패널을 다시 그린다 */
  showSessions(sessions: SessionView[]): void;
  /** 승인 요청 목록을 다시 그린다 */
  showApprovals(approvals: ApprovalView[]): void;
  /** 세션의 탭 묶음을 보기 대상으로 등록한다 */
  addSession(sessionId: string, tabs: TabStrip): void;
  /** 세션이 끝났다. 그 세션을 보는 중이었다면 내 탭으로 돌아간다(E6) */
  removeSession(sessionId: string): void;
  /** 세션의 탭 상태가 바뀌었다. 그 세션을 보는 중이면 머리를 다시 그린다(E2) */
  sessionChanged(sessionId: string): void;
  shown(): Shown;
  /** 사이트 권한 띠를 다시 그린다(묻는 요청이 생기거나 끝났다, 작업 20261203-site-permissions) */
  permissionChanged(): void;
  /** 탭의 위아래 순서와 비켜 둔 세션 탭의 자리를 다시 정한다(탭 배치가 바뀐 뒤 부른다) */
  restack(): void;
  /** 이 세션에 사람이 볼 일이 생겼다(승인 요청). 따라 보기가 켜져 있으면 보인다 */
  attention(sessionId: string): void;
  /** 이 세션을 왼쪽에 보인다(승인 알림을 눌렀을 때) */
  showSession(sessionId: string): void;
  /** 세션 탭이 키보드 포커스를 받았다. 화면에 보이는 탭이 아니면 포커스를 사람이 보는 쪽으로 돌려준다 */
  tabFocused(view: WebContentsView): void;
  /** 키보드 포커스를 창 UI로 돌린다(에이전트 탭이 사람 키를 막았을 때) */
  focusUi(): void;
  /** 주소창 줄 테마 버튼에 지금 화면 모드를 보인다(카드 20261123-theme-mode) */
  showTheme(mode: ThemeMode): void;
  /** 메뉴·단축키의 탭 동작(카드 20261125-tab-usability K2) */
  runTab(action: TabAction): void;
  /** 북마크 막대를 다시 그린다(카드 20261125-bookmarks) */
  showBookmarks(nodes: BookmarkNode[]): void;
  /** 북마크할 지금 페이지(내 탭을 보는 중일 때만). 빈 탭이면 없다 */
  activePage(): { url: string; title: string; favicon?: string } | undefined;
  /** 북마크 막대에 이름 칸을 띄운다(새 폴더, 이름 바꾸기) */
  promptBookmarkName(p: { mode: 'newFolder' } | { mode: 'rename'; id: string; title: string }): void;
  /** 주소를 내 탭에 연다(세션을 보는 중이면 내 탭으로 돌아와서). newTab이면 새 탭 */
  openUrl(url: string, newTab: boolean): void;
  /** 인쇄를 부른 탭 종류(시험·진단용, 작업 20261202-shortcuts K5) */
  printed(): ('human' | 'session')[];
  /** 시험용: 보이는 내 탭에 키 하나를 사람 입력 길로 넣는다(K2) */
  humanKey(key: string, target: 'tab' | 'ui'): void;
  /** 패널에 잠시 알림을 보인다(북마크 파일 결과) */
  toast(text: string): void;
  /** 패널 맨 위 업데이트 줄(카드 20261123-update-notice) */
  showUpdate(state: UpdateState): void;
  /** 사람이 세션 탭을 오른쪽 클릭했다. 그 세션의 보이는 탭이면 "화면 캡처·검사"만 띄운다(카드 20261127-page-devtools D4, 작업 20261201-capture) */
  sessionRightClick(sessionId: string, contents: Electron.WebContents, x: number, y: number): void;
  /** 찾기 상태(시험 진단 findState, 카드 20261128-find-zoom) */
  findState(): { active: boolean; searched: ('human' | 'session' | 'other')[]; cleared: number };
  /** 녹화할 탭: 내 탭을 보는 중이면 보이는 내 탭(id와 내용). 세션을 보는 중이면 없다(작업 20261201-recording) */
  recordTarget(): { tabId: number; contents: Electron.WebContents } | undefined;
  /** 녹화 중 표시(탭 막대의 빨간 표시·경과 시간, 녹화 중인 탭의 빨간 점). null이면 끈다 */
  showRecording(s: RecordingShown | null): void;
}

export interface HumanWindowEvents {
  /** 사람이 패널에서 멈추기를 눌렀다 */
  stopSession(sessionId: string): void;
  /** 쉬는 세션 모두 잠재우기(작업 20261203-session-sleep S6) */
  sleepIdle(): void;
  /** 사람이 승인 요청에 답했다 */
  decide(ids: string[], allow: boolean, cardKey?: string): void;
  /** 사람이 패널에서 세션 이름을 바꿨다 */
  renameSession(sessionId: string, label: string): void;
  /** 사람이 패널에서 화면 모드를 골랐다 */
  setTheme(mode: ThemeMode): void;
  /** 사람이 업데이트를 눌렀다 */
  installUpdate(): void;
  /** 북마크 별표를 눌렀다 */
  toggleBookmark(): void;
  /** 북마크 막대 항목을 눌렀다 */
  openBookmark(id: string, newTab: boolean): void;
  /** 북마크 막대 폴더를 눌렀거나 오른쪽 클릭했다 */
  bookmarkPopup(id: string | null, x: number, y: number, context: boolean): void;
  bookmarkMove(id: string, folderId: string | null): void;
  bookmarkRename(id: string, title: string): void;
  bookmarkNewFolder(title: string): void;
  themeMenu(x: number, y: number): void;
  /** 창 안 좌표에 팝업 메뉴를 띄운다(오른쪽 클릭 메뉴) */
  popupMenu(items: MenuItemConstructorOptions[], x: number, y: number): void;
  /** 화면 캡처 그림(PNG)을 저장한다. 결과(클립보드 복사 성공 여부 포함)는 toast로 알린다(작업 20261201-capture) */
  saveCapture(png: Buffer, clipboardOk: boolean): void;
  /** 이 내 탭이 묻는 사이트 권한(띠에 보일 것, 작업 20261203-site-permissions P2) */
  permissionPrompt?(contentsId: number | undefined): { id: number; host: string; text: string } | undefined;
  /** 사람이 사이트 권한 띠에 답했다 */
  permissionAnswer?(id: number, allow: boolean): void;
  /** 이 내 탭이 묻는 아이디·비밀번호(작업 20261204-http-auth) */
  authPrompt?(contentsId: number | undefined): { id: number; host: string; shownHost: string; text: string; proxy: boolean; insecure: boolean; warning?: string } | undefined;
  authLogin?(id: number, username: string, password: string): void;
  authCancel?(id: number): void;
  /** 이 인증 띠가 아직 기다리는가(다른 탭에 가려졌을 뿐인가, 표 12) */
  authPending?(id: number): boolean;
}

/** 따라 보기 설정을 읽고 남기는 곳(프로필의 settings.json) */
export interface FollowStore { initial: boolean; save(on: boolean): void }
/** 사이트(host)별 배율을 읽고 남기는 곳(프로필의 zoom.json, 카드 20261128-find-zoom Z2). 없으면 1 */
export interface ZoomStore { get(host: string): number; set(host: string, factor: number): void }

export function createHumanWindow(show: boolean, events: HumanWindowEvents, followStore: FollowStore, zoomStore: ZoomStore): HumanWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show,
    title: 'agent-browser',
    // 창이 처음 그려질 때 흰 바탕이 번쩍이지 않게 UI 바탕색을 맞춘다(어두운 모드 탭 막대 = Chrome grey-900)
    ...(nativeTheme.shouldUseDarkColors ? { backgroundColor: DARK_FRAME_COLOR } : {}),
    webPreferences: { preload: join(__dirname, 'preload', 'human.js'), sandbox: true, contextIsolation: true },
  });
  /**
   * 사람 창 UI 지키기(카드 20261122-human-ui-guard): 이 페이지는 승인·멈추기 명령을 보낼 수 있다.
   * 페이지 스스로의 이동(스크립트, 링크·파일 끌어다 놓기)과 새 창을 막고, 명령은 UI 파일에서 온 것만 받는다
   */
  const uiPath = join(__dirname, 'renderer', 'human', 'index.html');
  const uiUrl = pathToFileURL(uiPath).href;
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  /** 보기 대상 세션의 탭 묶음(세션 id → 묶음) */
  const sessions = new Map<string, TabStrip>();
  /** 왼쪽 영역에 보는 세션. null이면 내 탭 */
  let viewing: string | null = null;

  const toolbarState = (): HumanToolbarState => {
    const strip = viewing === null ? undefined : sessions.get(viewing);
    const viewingLabel = lastSessions.find((x) => x.sessionId === viewing)?.label;
    if (strip) return { ...strip.viewState(), viewing, ...(viewingLabel !== undefined ? { viewingLabel } : {}), zoom: 100 };
    const active = activeHuman();
    const permission = events.permissionPrompt?.(active?.id);
    const auth = events.authPrompt?.(active?.id);
    // 같은 자리의 띠라 하나만: 먼저 온 것(번호가 작은 것)부터(작업 20261204-http-auth A6)
    const band = permission && auth ? (permission.id < auth.id ? { permission } : { auth }) : { ...(permission ? { permission } : {}), ...(auth ? { auth } : {}) };
    return { ...tabs.state(), viewing: null, zoom: active ? zoomPercent(factorOf(active)) : 100, ...band };
  };
  /**
   * 사람이 낸 명령(사람 창 UI·단축키)을 처리하는 중인가. 활성 탭이 이 안에서 바뀌었을 때만 사람이 탭을 바꾼 것으로 본다.
   * 페이지가 탭을 닫아 옆 탭이 앞으로 온 것은 사람이 바꾼 것이 아니다(검증 6회차 표 13)
   */
  let humanCommandDepth = 0;
  const byHuman = <T>(run: () => T): T => { humanCommandDepth++; try { return run(); } finally { humanCommandDepth--; } };
  let lastActiveId: number | null = null;
  let tabSwitchByHuman = false;
  /** 툴바 상태를 보낸다. 인증 띠가 보이고 사라지는 것에 맞춰 키보드 포커스도 옮긴다(탭 전환·세션 보기 포함, 자체 검토 2회차) */
  const sendToolbar = () => {
    if (win.isDestroyed()) return;
    const state = toolbarState();
    if (state.activeId !== lastActiveId) { lastActiveId = state.activeId; tabSwitchByHuman = humanCommandDepth > 0; }
    moveAuthFocus(state.auth);
    win.webContents.send('human:state', { ...state, tabSwitchByHuman });
  };
  /**
   * 인증 띠의 키보드(작업 20261204-http-auth A1): 띠가 새로 보이면 사람 창 UI로 포커스를 옮겨 아이디·비밀번호가 페이지로 가지 않게 하고,
   * 답해서 띠가 사라지면 보이는 내 탭으로 돌려준다. 세션을 보는 중에는 옮기지 않는다(에이전트 페이지로 가지 않게).
   * webContents.focus()는 창까지 앞으로 끌어오므로, 창이 앞에 없으면 미뤘다가 사람이 돌아오면 한다(restoreFocus와 같다, 자체 검토 2회차).
   * 키 이벤트 안에서 바로 옮기면 먹히지 않아 한 틱 미룬다(ADR-0009 3-1)
   */
  let focusedAuthId: number | undefined;
  /** 보이는 띠가 묻는 곳(host). 답한 뒤 탭의 문서가 이 사이트일 때만 포커스를 돌려준다(표 13) */
  let focusedAuthHost: string | undefined;
  /** 사람이 로그인·취소로 답한 마지막 띠(표 12: 그때만 포커스를 탭으로 돌려준다) */
  let answeredAuthId: number | undefined;
  let authFocusPending: Electron.WebContents | undefined;
  const focusNow = (target: Electron.WebContents) => {
    humanFocus = target;
    if (!win.isFocused()) { authFocusPending = target; return; }
    authFocusPending = undefined;
    setImmediate(() => {
      if (win.isDestroyed() || target.isDestroyed()) return;
      target.focus();
      focusedContentsId = target.id;
    });
  };
  const hostOf = (url: string) => { try { return new URL(url).host; } catch { return undefined; } };
  const moveAuthFocus = (auth: { id: number; host: string } | undefined) => {
    const authId = auth?.id;
    if (authId === focusedAuthId) return;
    const prev = focusedAuthId;
    const prevHost = focusedAuthHost;
    focusedAuthId = authId;
    focusedAuthHost = auth?.host;
    if (viewing !== null) { authFocusPending = undefined; return; }
    if (authId !== undefined) return focusNow(win.webContents);
    // 탭으로 돌려주는 것은 사람이 답했거나 탭 전환으로 가려졌을 때만. 페이지가 이동을 멈추거나 다시 이동해 띠가 사라지면
    // 탭에는 그 이전 문서가 남아 있어, 치던 비밀번호가 그리로 간다(검증 4회차 표 12). 그때는 사람 창 화면에 둔다
    if (prev === undefined || (prev !== answeredAuthId && !(events.authPending?.(prev) ?? false))) {
      if (authFocusPending !== undefined && authFocusPending !== win.webContents) authFocusPending = undefined;
      return;
    }
    const tab = tabs.shownView()?.webContents;
    if (!tab) return;
    // 답한 뒤에도 본문 이동이 끝나기 전이면 탭에는 이전 문서(다른 사이트일 수 있음)가 남아 있다. 틀린 값이면 곧 다시 묻는데,
    // 그 사이 다시 치는 글자가 그리로 가지 않게 탭의 문서가 띠를 띄운 그 사이트일 때만 돌려준다(검증 5회차 표 13)
    if (prev === answeredAuthId && hostOf(tab.getURL()) !== prevHost) return;
    focusNow(tab);
  };

  /**
   * 보이지 않는 세션의 활성 탭은 숨기면 그리지 않아 에이전트의 클릭·스크린샷이 멈춘다(E4). 다른 탭 view에 완전히 덮여도
   * 그리지 않는다(Chromium이 가려진 화면을 그리지 않는다). 그래서 크기는 그대로 두고 창 오른쪽 아래 구석 바깥으로 비켜 둔다:
   * k번째 탭은 왼쪽 위 1px만 창 안(x = 너비-1-k, y = 높이-1)에 들어오고, 나머지는 창 오른쪽·아래 바깥이라 보이지도
   * 입력을 받지도 않는다. 드러나는 점이 페이지의 왼쪽 위라, 에이전트가 화면 크기를 줄여도(emulate) 그 안에 있다.
   * 더 왼쪽에 놓인 탭일수록 아래에 깔아 탭마다 자기 점이 드러나게 한다. 드러난 점은 덮지 않는다: 무엇으로든(View 포함)
   * 덮으면 다시 그리지 않는다(ADR-0009). 창 내용 높이가 resize 이벤트 없이 바뀌는 경우(Linux 메뉴 막대)는 사람 창 UI가
   * 자기 화면 크기 변화를 relayout으로 알려 다시 놓는다.
   */
  let exposed: Rect[] = [];
  // tabs는 아래에서 만든다. TabStrip 생성자는 배치하지 않으므로 restack이 처음 불릴 때는 이미 있다
  const restack = () => {
    if (win.isDestroyed()) return;
    checkPageFullscreen();
    const { width, height } = win.getContentBounds();
    // 페이지 전체 화면 중에는 내 탭이 창 전체를 덮으므로 먼저 올리고, 비켜 둔 세션 탭의 점을 그 위에 둔다(덮으면 그리지 않는다, ADR-0009)
    const fullView = pageFullscreen ? currentShownView() : undefined;
    if (fullView) win.contentView.addChildView(fullView);
    const parked = [...sessions.values()].map((strip) => strip.parkedView()).filter((v) => v !== undefined);
    // 비켜 둘 탭 수가 지켜보기 패널 너비를 넘으면 드러난 자리가 보는 탭에 덮인다. 그 수까지만 그리기를 보장한다
    const count = Math.min(parked.length, CONTENT_AREA.rightInset);
    exposed = [];
    for (let k = parked.length - 1; k >= 0; k--) {
      const view = parked[k];
      const { width: w, height: h } = view.getBounds();
      const x = width - 1 - Math.min(k, count - 1);
      view.setBounds({ x, y: height - 1, width: w, height: h });
      win.contentView.addChildView(view); // 이미 있으면 맨 위로 옮긴다: 왼쪽(k가 큰) 탭부터 올려 오른쪽 탭이 위에 온다
      // 오른쪽 열들은 위에 놓인(k가 작은) 탭이 덮으므로, 드러난 것은 자기 왼쪽 위 한 점이다
      exposed.unshift({ x, y: height - 1, width: Math.min(w, 1), height: Math.min(h, 1) });
    }
    const shownView = currentShownView();
    if (shownView && !fullView) win.contentView.addChildView(shownView);
    checkFocusAfterLayout();
  };
  /**
   * 키보드 포커스: 보이지 않는 세션 탭이 포커스를 받으면(탭이 생길 때, 에이전트의 Page.bringToFront 등) 사람의 키 입력이
   * 화면에 없는 에이전트 페이지로 조용히 들어간다(비밀번호 등). 예전에는 에이전트 창이 앞으로 나와 알아챘다.
   * 그래서 화면에 보이는 탭(없으면 창 UI)으로 포커스를 바로 돌려준다. 에이전트의 CDP 입력은 포커스 없이도 들어간다.
   */
  let focusedContentsId: number | undefined;
  /** 사람이 마지막으로 쓴 자리: 창 UI(주소창·패널) 또는 그때 화면에 보이던 탭. 포커스를 되돌릴 곳이다 */
  let humanFocus: Electron.WebContents | undefined;
  const currentShownView = () => (viewing === null ? tabs.shownView() : sessions.get(viewing)?.shownView());
  /** 되돌릴 곳: 사람이 쓰던 자리가 창 UI거나 지금 보이는 탭이면 그곳, 아니면 창 UI(페이지 입력칸에 엉뚱하게 들어가지 않게) */
  const restoreTarget = () => {
    const shown = currentShownView()?.webContents;
    if (humanFocus && !humanFocus.isDestroyed() && (humanFocus === win.webContents || humanFocus === shown)) return humanFocus;
    return win.webContents;
  };
  /** 창이 앞에 없을 때 미뤄 둔 되돌림. 사람이 이 창으로 돌아오면 한다 */
  let restorePending = false;
  let restoreScheduled = false;
  /** 화면에 없는 탭이 포커스를 받은 횟수(E3 진단용: 시험이 그 상황이 실제로 일어났는지 본다) */
  let offscreenFocusCount = 0;
  /** 포커스가 창 UI도, 화면에 보이는 탭도 아닌 곳에 있다 */
  const needsRestore = () =>
    focusedContentsId !== undefined && focusedContentsId !== win.webContents.id && focusedContentsId !== currentShownView()?.webContents.id;
  const restoreFocus = () => {
    // webContents.focus()는 macOS·Linux에서 창까지 앞으로 끌어온다. 사람이 다른 앱을 쓰는 중이면 그 입력을 빼앗으므로 미룬다
    if (!win.isFocused()) { restorePending = true; return; }
    restorePending = false;
    if (restoreScheduled) return; // 같은 틱에 여러 번 불려도 한 번만
    restoreScheduled = true;
    // focus 이벤트 처리 중에 되돌리면 Chromium이 그 뒤에 에이전트 탭 활성화를 마저 해서 되돌림이 사라진다. 한 틱 뒤에 한다.
    // 되돌릴지와 어디로 돌릴지는 그때 다시 정한다(그 사이 사람이 보이는 탭을 눌렀으면 건드리지 않는다)
    setImmediate(() => {
      restoreScheduled = false;
      if (win.isDestroyed() || !needsRestore()) return;
      const target = restoreTarget();
      target.focus();
      focusedContentsId = target.id; // OS 포커스가 없으면(테스트 화면) focus 이벤트가 오지 않아 여기서 적는다
    });
  };
  /** 탭(사람 탭이든 세션 탭이든)이 포커스를 받았다. 화면에 보이는 탭이 아니면 사람이 쓰던 자리로 돌려준다 */
  const tabFocused = (view: WebContentsView) => {
    if (win.isDestroyed()) return;
    focusedContentsId = view.webContents.id;
    if (view === currentShownView()) { humanFocus = view.webContents; return; }
    offscreenFocusCount++;
    restoreFocus();
  };
  /** 보이는 탭이 바뀌었는데 포커스가 이제 화면에 없는 탭에 남아 있으면 돌려준다(에이전트의 activateTarget 등) */
  const checkFocusAfterLayout = () => { if (needsRestore()) restoreFocus(); };
  win.on('focus', () => {
    if (restorePending) restoreFocus();
    const pending = authFocusPending;
    if (pending && viewing === null) focusNow(pending);
  });
  win.webContents.on('focus', () => {
    focusedContentsId = win.webContents.id;
    humanFocus = win.webContents;
  });

  // 세션 탭 묶음은 창 크기를 스스로 따르지 않는다(세션마다 리스너가 쌓이지 않게). 사람 창이 한 번 받아 모두 다시 놓는다
  const onResize = () => { for (const strip of sessions.values()) strip.relayout(); };
  const relayoutAll = () => {
    tabs.relayout();
    onResize();
  };
  win.on('resize', onResize);

  /**
   * 페이지 전체 화면(작업 20261203-site-permissions P4). 내 탭이 requestFullscreen하면 Electron이 창을 OS 전체 화면으로 하고
   * Esc로 나가게 한다. 사람 창은 그 탭을 창 전체에 놓고(탭 막대·패널을 덮음), 나가면 원래 배치로 되돌린다.
   * 전체 화면인 탭이 더는 보이지 않으면(탭 바꾸기·세션 보기) 나가게 한다. 세션 탭은 그 탭 안에서만이다(fullscreenInTab, P1)
   */
  /**
   * 알려진 한계(macOS, 직접 재현): 들어가고 0.6초쯤 안에 Esc를 누르면 창과 배치는 돌아오지만 페이지는 전체 화면 상태로 남는다
   * (Electron. 그 뒤 페이지에 나가라고 해도 끝나지 않는다). 그보다 늦게 누른 Esc는 정상이다
   */
  let pageFullscreen: Electron.WebContents | null = null;
  /** 페이지가 exitFullscreen을 바꿔치기해도 나가게, 페이지 스크립트가 손댈 수 없는 따로 된 실행 공간에서 부른다(자체 검토 2회차) */
  const exitPage = (contents: Electron.WebContents) => {
    if (!contents.isDestroyed()) contents.executeJavaScriptInIsolatedWorld(EXIT_FULLSCREEN_WORLD_ID, [{ code: 'document.fullscreenElement && document.exitFullscreen()' }], true).catch(() => undefined);
  };
  const enterPageFullscreen = (contents: Electron.WebContents) => {
    if (viewing !== null || tabs.shownContentsId() !== contents.id) return exitPage(contents);
    // 띠나 승인 요청이 이미 기다리면 들어가지 않는다: 전체 화면 탭이 그것을 덮어 답할 수 없게 된다(자체 검토 2회차)
    if (events.permissionPrompt?.(contents.id) || events.authPrompt?.(contents.id) || lastApprovals.length > 0) return exitPage(contents);
    pageFullscreen = contents;
    tabs.setFullWindow(contents.id);
  };
  const leavePageFullscreen = (contents: Electron.WebContents) => {
    if (pageFullscreen !== contents) return;
    pageFullscreen = null;
    tabs.setFullWindow(null);
  };
  const checkPageFullscreen = () => {
    if (!pageFullscreen) return;
    // restack 안에서 다시 배치하지 않게(배치 → restack 되부름) 한 박자 미룬다(자체 검토 1회차)
    if (pageFullscreen.isDestroyed()) { const gone = pageFullscreen; setImmediate(() => leavePageFullscreen(gone)); return; }
    if (viewing !== null || tabs.shownContentsId() !== pageFullscreen.id) exitPage(pageFullscreen);
  };

  const tabs = new TabStrip(win, {
    partition: SHARED_PARTITION,
    ...CONTENT_AREA,
    onChange: () => { if (viewing === null) { closeFindIfMoved(); sendToolbar(); } },
    onLayout: restack,
    escapeStopsLoading: true,
    onTabFocus: tabFocused, // 세션을 보는 동안 숨은 사람 탭(window.open 등)도 같다
    // 인증 띠가 보이는 동안 페이지가 띄운 새 탭은 뒤쪽에 연다: 앞으로 오면 치던 비밀번호가 그리로 간다(검증 5회차 표 13)
    activatePopup: () => !holdForAuth(),
    onTabCreated: (contents) => {
      contents.on('context-menu', (_e, p) => humanContextMenu(contents, p));
      // 찾기: 이 탭에서 찾는 중이면 결과를 막대에 보이고, 이동하면 닫는다(F1·F2)
      contents.on('found-in-page', (_e, r) => {
        // 마지막으로 보낸 찾기의 결과만 보인다(늦게 온 앞 글자 결과는 버린다)
        if (contents === findTarget && r.requestId === findRequestId && r.finalUpdate) sendFind({ open: true, active: r.activeMatchOrdinal, matches: r.matches });
      });
      contents.on('did-start-navigation', (d) => { if (findOpen && contents === findTab && d.isMainFrame && !d.isSameDocument) closeFind(); });
      // 확대: 문서가 새로 준비될 때마다 그 사이트 배율을 다시 넣는다(넣은 CSS는 문서와 함께 사라진다, Z2)
      contents.on('dom-ready', () => { zoomKeys.delete(contents.id); applyZoom(contents); });
      contents.once('destroyed', () => { zoomKeys.delete(contents.id); leavePageFullscreen(contents); });
      contents.on('enter-html-full-screen', () => enterPageFullscreen(contents));
      contents.on('leave-html-full-screen', () => leavePageFullscreen(contents));
    },
  });

  /**
   * 페이지 안 찾기(카드 20261128-find-zoom F1·F2, DOC-02-FS 15장 4절). 내 탭에만 한다(D-7): 세션을 보는 중에는 막대를 열지 않고
   * 찾지도 않는다. 찾는 탭은 하나(findTarget)이고 탭 바꾸기·이동·세션 보기·닫기(Esc·✕)면 강조를 지우고 막대를 닫는다
   */
  /** 막대가 열려 있는지와 연 탭(글자가 없어도 탭 바꾸기·이동이면 닫는다), 강조가 남은 탭(findTarget) */
  let findOpen = false;
  let findTab: Electron.WebContents | undefined;
  let findTarget: Electron.WebContents | null = null;
  let findText = '';
  let findRequestId = 0;
  /** 시험 진단 findState: findInPage를 부른 탭, 강조를 지운 횟수 */
  const findSearched = new Set<number>();
  let findCleared = 0;
  const sendFind = (f: FindView) => { if (!win.isDestroyed()) win.webContents.send('human:find', f); };
  const activeHuman = () => (viewing === null ? tabs.shownView()?.webContents : undefined);
  const stopFind = () => {
    if (findTarget && !findTarget.isDestroyed()) { findTarget.stopFindInPage('clearSelection'); findCleared++; }
    findTarget = null;
  };
  const closeFind = () => {
    stopFind();
    findText = '';
    if (!findOpen) return;
    findOpen = false;
    findTab = undefined;
    sendFind({ open: false });
  };
  /** 연 탭이 이제 보이는 내 탭이 아니면(탭 바꾸기·닫기) 닫는다 */
  const closeFindIfMoved = () => { if (findOpen && findTab !== activeHuman()) closeFind(); };
  const findIn = (text: string, forward: boolean, next: boolean) => {
    const contents = activeHuman();
    if (!contents || contents.isDestroyed()) return;
    if (text === '') { stopFind(); findText = ''; findOpen = true; findTab = contents; sendFind({ open: true }); return; }
    // 새 글자·새 탭이면 새로 찾기(findNext true), 같은 글자의 다음·이전이면 이어서(Electron FindInPageOptions)
    const fresh = !next || text !== findText || contents !== findTarget;
    if (findTarget && findTarget !== contents) stopFind();
    findOpen = true;
    findTab = contents;
    findTarget = contents;
    findText = text;
    findSearched.add(contents.id);
    findRequestId = contents.findInPage(text, { forward, findNext: fresh });
  };
  const openFind = () => {
    const contents = activeHuman();
    if (!contents || win.isDestroyed()) return; // 세션을 보는 중에는 열지 않는다(D-7)
    findOpen = true;
    findTab = contents;
    win.webContents.focus();
    sendFind({ open: true, focus: true });
  };
  const findAgain = (forward: boolean) => {
    if (viewing !== null) return;
    if (findText === '' || !findTarget) return openFind();
    findIn(findText, forward, true);
  };

  /**
   * 확대·축소(카드 20261128-find-zoom Z1·Z2, D-8): 사람 탭 문서에만 CSS zoom을 넣는다. Chromium 배율과 달리 같은 사이트의
   * 에이전트 탭에 번지지 않는다. 배율은 사이트(host)마다 zoomStore에 남는다
   */
  const zoomKeys = new Map<number, Promise<string>>();
  const factorOf = (contents: Electron.WebContents) => { const host = zoomHost(contents.getURL()); return host === undefined ? 1 : zoomStore.get(host); };
  const applyZoom = (contents: Electron.WebContents) => {
    if (contents.isDestroyed()) return;
    const old = zoomKeys.get(contents.id);
    zoomKeys.delete(contents.id);
    if (old) void old.then((key) => (contents.isDestroyed() ? undefined : contents.removeInsertedCSS(key))).catch(() => undefined);
    const css = zoomCss(factorOf(contents));
    if (css === undefined) return;
    const key = contents.insertCSS(css, { cssOrigin: 'user' });
    key.catch(() => undefined);
    zoomKeys.set(contents.id, key);
  };
  const changeZoom = (dir: 1 | -1 | 0) => {
    const contents = activeHuman();
    if (!contents) return; // 세션을 보는 중에는 하지 않는다(D-7)
    const host = zoomHost(contents.getURL());
    if (host === undefined) return;
    const factor = dir === 0 ? 1 : stepZoom(zoomStore.get(host), dir);
    zoomStore.set(host, factor);
    // 같은 사이트를 연 내 탭은 모두 같은 배율(Chrome과 같다). 에이전트 탭은 건드리지 않는다
    for (const id of tabs.webContentsIds) {
      const c = webContents.fromId(id);
      if (c && zoomHost(c.getURL()) === host) applyZoom(c);
    }
    sendToolbar();
    if (!win.isDestroyed()) win.webContents.send('human:zoomNotice', zoomPercent(factor));
  };

  /**
   * 개발자도구(카드 20261127-page-devtools, ADR-0011): 지금 보이는 탭(내 탭 또는 보는 세션의 탭)에 별도 창(detach)으로 연다.
   * 창 UI(win.webContents)에는 열지 않는다. 원본 CDP 디버거를 붙이지 않는 Chromium 안쪽 연결이라 TCP 포트를 열지 않고
   * 에이전트의 대상 목록에도 나오지 않는다(RK-16 시험). 세션 탭은 그 세션을 보는 동안만 연다(나가면 닫는다)
   */
  const openDevTools = (contents: Electron.WebContents) => {
    if (!contents.isDestroyed() && !contents.isDevToolsOpened()) contents.openDevTools({ mode: 'detach' });
  };
  const toggleDevTools = () => {
    const contents = currentShownView()?.webContents;
    if (!contents || contents.isDestroyed()) return;
    if (contents.isDevToolsOpened()) contents.closeDevTools(); else openDevTools(contents);
  };
  /** 오른쪽 클릭한 자리(탭 안 좌표)를 개발자도구에서 고른다 */
  const inspectAt = (contents: Electron.WebContents, x: number, y: number) => {
    if (contents.isDestroyed()) return;
    openDevTools(contents);
    contents.inspectElement(Math.round(x), Math.round(y));
  };
  const closeSessionDevTools = (sessionId: string) => {
    for (const id of sessions.get(sessionId)?.webContentsIds ?? []) {
      const c = webContents.fromId(id);
      if (c && !c.isDestroyed() && c.isDevToolsOpened()) c.closeDevTools();
    }
  };
  /**
   * 화면 캡처(작업 20261201-capture): 지금 보이는 탭(내 탭 또는 보는 세션의 탭)의 보이는 부분을 PNG로 찍어
   * 클립보드에 넣고 저장을 맡긴다. 클립보드는 저장 실패와 상관없이 넣는다(C5)
   */
  const captureShown = async () => {
    const contents = currentShownView()?.webContents;
    if (!contents || contents.isDestroyed()) return;
    const image = await contents.capturePage();
    if (image.isEmpty()) { toast('캡처할 화면이 없습니다'); return; }
    const png = image.toPNG();
    const clipboardOk = await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]).then(() => true, () => false);
    events.saveCapture(png, clipboardOk);
  };
  const capture = () => { captureShown().catch(() => toast('캡처하지 못했습니다')); };
  /** 인쇄를 부른 탭 종류(시험·진단용, K5) */
  const printed: ('human' | 'session')[] = [];
  const printShown = () => {
    const view = currentShownView();
    if (!view) return;
    printed.push(viewing === null ? 'human' : 'session');
    // 시험은 macOS 인쇄 창을 띄우지 않는다(창이 시험을 멈춘다). 묶은 앱은 이 값을 읽지 않는다
    if (!app.isPackaged && process.env.AGENT_BROWSER_TEST_PRINT === 'record') return;
    view.webContents.print({}, (ok, reason) => { if (printFailed(ok, reason)) toast('인쇄하지 못했습니다'); });
  };
  /** 시험용: 키 하나를 사람 입력 길(sendInputEvent)로 넣는다(K2). tab: 보이는 내 탭에 포커스를 두고, ui: 지금 포커스 그대로 사람 창 화면에 */
  const humanKey = (key: string, target: 'tab' | 'ui') => {
    const c = target === 'ui' ? win.webContents : viewing === null ? currentShownView()?.webContents : undefined;
    if (!c) return;
    if (target === 'tab') c.focus(); // 사람이 그 탭을 눌러 포커스를 둔 것과 같다
    c.sendInputEvent({ type: 'keyDown', keyCode: key });
    c.sendInputEvent({ type: 'keyUp', keyCode: key });
  };
  /** 탭 안 좌표 → 창 안 좌표(보이는 탭 자리 기준) */
  const toWindow = (x: number, y: number) => {
    const b = currentShownView()?.getBounds() ?? { x: 0, y: CONTENT_AREA.topInset };
    return { x: b.x + x, y: b.y + y };
  };
  /** 내 탭의 오른쪽 클릭 메뉴(D3). 보이는 탭에서 온 것만 띄운다 */
  const humanContextMenu = (contents: Electron.WebContents, p: PageMenuParams & { x: number; y: number }) => {
    if (viewing !== null || currentShownView()?.webContents !== contents) return;
    const history = contents.navigationHistory;
    const items = pageContextMenu(p, { canGoBack: history.canGoBack(), canGoForward: history.canGoForward() }, {
      openInNewTab: (url) => { const id = tabs.idOfContents(contents.id); if (id !== undefined) tabs.openBeside(url, id); },
      copyText: (text) => { Promise.resolve(clipboard.writeText(text)).catch(() => undefined); },
      back: () => tabs.back(),
      forward: () => tabs.forward(),
      reload: () => tabs.reload(),
      inspect: () => inspectAt(contents, p.x, p.y),
      capture,
    });
    const at = toWindow(p.x, p.y);
    events.popupMenu(items, at.x, at.y);
  };
  const sessionRightClick = (sessionId: string, contents: Electron.WebContents, x: number, y: number) => {
    if (viewing !== sessionId || currentShownView()?.webContents !== contents) return;
    const at = toWindow(x, y);
    events.popupMenu(viewingContextMenu(() => inspectAt(contents, x, y), capture), at.x, at.y);
  };

  let lastSessions: SessionView[] = [];
  /**
   * 에이전트 따라 보기(카드 20261120-follow-agents): 켜져 있으면 새 세션이 생기거나, 어떤 세션의 활성 탭이 바뀌거나
   * 그 주소가 바뀔 때 그 세션을 왼쪽에 보인다. 제목·로딩만 바뀐 것으로는 옮기지 않는다(세션마다 마지막 "활성 탭·주소"를 기억).
   */
  let follow = followStore.initial;
  const lastMove = new Map<string, string>();
  const moveOf = (strip: TabStrip) => followMoveKey(strip.state());
  const sendSessions = () => { if (!win.isDestroyed()) win.webContents.send('human:sessions', { sessions: lastSessions, viewing, follow }); };
  const setFollow = (on: boolean) => {
    if (follow === on) return;
    follow = on;
    followStore.save(on);
    sendSessions();
  };

  /** 보기 대상을 바꾼다. 없는 세션이면 무시한다 */
  const setViewing = (sessionId: string | null) => {
    if (sessionId !== null && !sessions.has(sessionId)) return;
    if (viewing !== null && viewing !== sessionId) closeSessionDevTools(viewing); // 보던 세션을 떠나면 그 세션 탭의 개발자도구를 닫는다(D2)
    if (sessionId !== null) closeFind(); // 세션을 보면 찾기를 닫는다(F2)
    if (viewing !== null) sessions.get(viewing)?.setShown(false);
    viewing = sessionId;
    if (sessionId === null) tabs.setShown(true);
    else {
      tabs.setShown(false);
      sessions.get(sessionId)?.setShown(true);
    }
    restack();
    sendToolbar();
    sendSessions();
  };

  const onCommand = (event: Electron.IpcMainEvent, c: HumanCommand) => byHuman(() => handleCommand(event, c));
  const handleCommand = (event: Electron.IpcMainEvent, c: HumanCommand) => {
    // 사람 창 UI가 보낸 것만 받는다: 그 webContents이고, 보낸 프레임이 UI 파일이어야 한다
    if (event.sender !== win.webContents || !isHumanUiUrl(event.senderFrame?.url, uiUrl)) return;
    switch (c.cmd) {
      case 'stopSession': return events.stopSession(c.sessionId);
      case 'sleepIdle': return events.sleepIdle();
      case 'decide': return Array.isArray(c.ids) && c.ids.length > 0 && c.ids.every((x) => typeof x === 'string') ? events.decide(c.ids, c.allow === true, typeof c.key === 'string' ? c.key : undefined) : undefined;
      case 'view':
        // 사람이 "내 탭으로"(또는 보던 세션의 보기를 다시 눌러) 내 화면을 고르면 따라 보기를 끈다(F4)
        if (c.sessionId === null) setFollow(false);
        return setViewing(c.sessionId);
      case 'relayout': return relayoutAll();
      case 'follow': return setFollow(c.on);
      case 'rename': return events.renameSession(c.sessionId, c.label);
      case 'theme': return isThemeMode(c.mode) ? events.setTheme(c.mode) : undefined;
      case 'update': return events.installUpdate();
      case 'toggleBookmark': return events.toggleBookmark();
      case 'openBookmark': return events.openBookmark(c.id, c.newTab);
      case 'bookmarkPopup': return events.bookmarkPopup(c.id, c.x, c.y, c.context);
      case 'bookmarkMove': return events.bookmarkMove(c.id, c.folderId);
      case 'bookmarkRename': return typeof c.title === 'string' ? events.bookmarkRename(c.id, c.title) : undefined;
      case 'bookmarkNewFolder': return typeof c.title === 'string' ? events.bookmarkNewFolder(c.title) : undefined;
      case 'themeMenu': return events.themeMenu(c.x, c.y);
      case 'find': return typeof c.text === 'string' && viewing === null ? findIn(c.text, c.forward !== false, c.next === true) : undefined;
      case 'findClose': return closeFind();
      case 'zoomReset': return changeZoom(0);
      case 'permissionAnswer': return typeof c.id === 'number' ? events.permissionAnswer?.(c.id, c.allow === true) : undefined;
      case 'authLogin':
        if (typeof c.id !== 'number' || typeof c.username !== 'string' || typeof c.password !== 'string') return undefined;
        answeredAuthId = c.id;
        return events.authLogin?.(c.id, c.username, c.password);
      case 'authCancel':
        if (typeof c.id !== 'number') return undefined;
        answeredAuthId = c.id;
        return events.authCancel?.(c.id);
    }
    if (viewing !== null) {
      // 세션을 보는 중에는 읽기 전용이다(E3). 탭 막대에서 보는 탭을 고르는 것만 된다. 주인의 활성 탭은 바꾸지 않는다.
      if (c.cmd === 'activate') sessions.get(viewing)?.display(c.id);
      return;
    }
    switch (c.cmd) {
      case 'navigate': return tabs.navigate(c.input);
      case 'back': return tabs.back();
      case 'forward': return tabs.forward();
      case 'reload': return tabs.reload();
      case 'stop': return tabs.stop();
      case 'newTab': return runTab('newTab'); // 새 탭이면 주소창에 커서(⌘T와 같다)
      case 'activate': return tabs.activate(c.id);
      case 'close': return tabs.close(c.id);
    }
  };
  ipcMain.on('human:command', onCommand);
  /** 주소창에 커서를 두고 글자를 모두 고른다(⌘L, 새 탭) */
  const focusAddress = () => {
    if (win.isDestroyed()) return;
    win.webContents.focus();
    win.webContents.send('human:focusAddress');
  };
  let lastBookmarks: BookmarkNode[] = [];
  const showBookmarks = (nodes: BookmarkNode[]) => {
    lastBookmarks = nodes;
    if (!win.isDestroyed()) win.webContents.send('human:bookmarks', nodes);
  };
  const activePage = () => {
    if (viewing !== null) return undefined;
    const s = tabs.state();
    const t = s.tabs.find((x) => x.id === s.activeId);
    if (!t || !t.url || t.url === 'about:blank') return undefined;
    return { url: t.url, title: t.title, favicon: tabs.favicon(t.id) };
  };
  const openUrl = (url: string, newTab: boolean) => {
    if (viewing !== null) { setFollow(false); setViewing(null); }
    if (newTab || tabs.state().activeId === null) tabs.newTab(url);
    else tabs.navigate(url);
  };
  const promptBookmarkName = (p: { mode: 'newFolder' } | { mode: 'rename'; id: string; title: string }) => {
    if (win.isDestroyed()) return;
    win.webContents.focus();
    win.webContents.send('human:bookmarkPrompt', p);
  };
  const toast = (text: string) => { if (!win.isDestroyed()) win.webContents.send('human:toast', text); };
  const runTab = (a: TabAction) => byHuman(() => runTabAction(a));
  const runTabAction = (a: TabAction) => {
    // 새 탭·닫은 탭 다시 열기는 세션을 보는 중이어도 내 탭으로 돌아와서 한다(Chrome에서 새 탭은 언제나 된다)
    if (a === 'newTab' || a === 'reopenTab') {
      if (viewing !== null) { setFollow(false); setViewing(null); }
      if (a === 'newTab') { tabs.newTab(); focusAddress(); } else tabs.reopenClosed();
      return;
    }
    if (a === 'focusAddress') return focusAddress();
    // 개발자도구는 보는 세션의 탭에도 연다(보기만 하는 도구, F-HW-13)
    if (a === 'devtools') return toggleDevTools();
    // 화면 캡처도 보는 세션의 탭에 한다(찍기만 하고 페이지를 바꾸지 않는다, 작업 20261201-capture C2)
    if (a === 'capture') return capture();
    // 인쇄도 보이는 탭에(내 탭 또는 보는 세션 탭). 인쇄 창만 열고 페이지를 바꾸지 않는다(작업 20261202-shortcuts K5)
    if (a === 'print') return printShown();
    // 찾기·확대는 내 탭에만(D-7). 아래 읽기 전용 검사와 같이 세션을 보는 중이면 하지 않는다
    if (viewing === null) {
      if (a === 'find') return openFind();
      if (a === 'findNext' || a === 'findPrev') return findAgain(a === 'findNext');
      if (a === 'zoomIn' || a === 'zoomOut' || a === 'zoomReset') return changeZoom(a === 'zoomIn' ? 1 : a === 'zoomOut' ? -1 : 0);
    }
    // 세션을 보는 중에는 읽기 전용이다(E3): 나머지 탭 동작은 내 탭에도 그 세션에도 하지 않는다
    if (viewing !== null) return;
    if (typeof a === 'object') return tabs.activateNth(a.selectTab);
    switch (a) {
      case 'duplicateTab': return void tabs.duplicate();
      case 'closeTab': { const id = tabs.state().activeId; return id === null ? undefined : tabs.close(id); }
      case 'reload': return tabs.reload();
      case 'hardReload': return tabs.hardReload();
      case 'stop': return tabs.stop();
      case 'back': return tabs.back();
      case 'forward': return tabs.forward();
      case 'nextTab': return tabs.activateRelative(1);
      case 'prevTab': return tabs.activateRelative(-1);
    }
  };
  const showSessions = (list: SessionView[]) => {
    lastSessions = list;
    sendSessions();
    if (viewing !== null) sendToolbar(); // 보는 세션의 이름이 바뀌었을 수 있다
  };
  let lastApprovals: ApprovalView[] = [];
  /** 지금 보는 세션이 승인을 기다리면 따라 보기가 다른 세션으로 옮기지 않는다(사람이 답할 화면을 빼앗지 않게) */
  const holdForApproval = () => viewing !== null && lastApprovals.some((a) => a.sessionId === viewing);
  /** 내 탭에 인증 띠가 보이는 동안은 따라 보기로 화면을 옮기지 않는다: 치던 비밀번호가 에이전트 탭으로 가지 않게(검증 5회차 표 13) */
  const holdForAuth = () => viewing === null && focusedAuthId !== undefined;
  const showApprovals = (approvals: ApprovalView[]) => {
    lastApprovals = approvals;
    // 전체 화면인 내 탭은 승인 패널을 덮는다. 답하지 못한 채 시간이 지나지 않게 나간다(자체 검토 1회차)
    if (approvals.length > 0 && pageFullscreen) exitPage(pageFullscreen);
    if (!win.isDestroyed()) win.webContents.send('human:approvals', approvals);
  };
  let lastRecording: RecordingShown | null = null;
  const showRecording = (r: RecordingShown | null) => {
    lastRecording = r;
    if (!win.isDestroyed()) win.webContents.send('human:recording', r);
  };
  const recordTarget = () => {
    if (viewing !== null) return undefined; // 세션 탭은 녹화하지 않는다(spec-recording 범위)
    const tabId = tabs.state().activeId;
    const contents = tabId === null ? undefined : tabs.contentsOf(tabId);
    return tabId === null || !contents || contents.isDestroyed() ? undefined : { tabId, contents };
  };
  let lastTheme: ThemeMode | undefined;
  let lastUpdate: UpdateState = { state: 'none' };
  const showUpdate = (s: UpdateState) => {
    lastUpdate = s;
    if (!win.isDestroyed()) win.webContents.send('human:update', s);
  };
  const showTheme = (mode: ThemeMode) => {
    lastTheme = mode;
    if (!win.isDestroyed()) win.webContents.send('human:theme', mode);
  };
  win.webContents.on('did-finish-load', () => {
    sendToolbar();
    sendSessions();
    win.webContents.send('human:approvals', lastApprovals);
    if (lastTheme) win.webContents.send('human:theme', lastTheme);
    win.webContents.send('human:update', lastUpdate);
    win.webContents.send('human:bookmarks', lastBookmarks);
    win.webContents.send('human:recording', lastRecording);
  });
  win.on('closed', () => ipcMain.off('human:command', onCommand));

  win.loadFile(uiPath).catch(() => undefined);
  tabs.newTab();
  return {
    win,
    tabs,
    showSessions,
    showApprovals,
    showTheme,
    showUpdate,
    runTab,
    showBookmarks,
    activePage,
    openUrl,
    printed: () => [...printed],
    humanKey,
    toast,
    promptBookmarkName,
    addSession: (sessionId, strip) => {
      sessions.set(sessionId, strip);
      lastMove.set(sessionId, moveOf(strip));
      restack(); // 첫 탭은 등록 전에 생겨 비켜 두지 못했다
      if (follow && !holdForApproval() && !holdForAuth()) setViewing(sessionId);
    },
    removeSession: (sessionId) => {
      if (viewing === sessionId) setViewing(null);
      sessions.delete(sessionId);
      lastMove.delete(sessionId);
      restack(); // 남은 세션의 탭이 한 칸씩 당겨진다
    },
    sessionChanged: (sessionId) => {
      const strip = sessions.get(sessionId);
      if (strip) {
        const move = moveOf(strip);
        const moved = lastMove.get(sessionId) !== move;
        lastMove.set(sessionId, move);
        if (follow && moved && viewing !== sessionId && !holdForApproval() && !holdForAuth()) return setViewing(sessionId);
      }
      if (viewing === sessionId) sendToolbar();
    },
    shown: () => {
      const { width, height } = win.getContentBounds();
      const content = { width, height };
      // 되돌림을 미뤄 둔 동안은 사람이 돌아왔을 때 키 입력이 갈 곳을 보인다
      const effective = restorePending && needsRestore() ? restoreTarget().id : focusedContentsId;
      const focusedUi = effective === win.webContents.id;
      const viewBounds = currentShownView()?.getBounds();
      const extra = { windowFullScreen: win.isFullScreen(), ...(pageFullscreen ? { htmlFullscreen: pageFullscreen.id } : {}), ...(viewBounds ? { viewBounds } : {}) };
      if (viewing === null) return { view: 'human', contentsId: tabs.shownContentsId(), exposed, content, focusedContentsId: effective, focusedUi, windowFocused: win.isFocused(), offscreenFocusCount, ...extra };
      return { view: 'session', sessionId: viewing, contentsId: sessions.get(viewing)?.shownContentsId(), exposed, content, focusedContentsId: effective, focusedUi, windowFocused: win.isFocused(), offscreenFocusCount, ...extra };
    },
    restack,
    permissionChanged: () => {
      // 전체 화면인 탭이 권한을 물으면 띠가 덮여 답할 수 없다. 나가서 띠를 보인다(자체 검토 1회차)
      if (pageFullscreen && (events.permissionPrompt?.(pageFullscreen.id) || events.authPrompt?.(pageFullscreen.id))) exitPage(pageFullscreen);
      sendToolbar();
    },
    tabFocused,
    sessionRightClick,
    recordTarget,
    showRecording,
    findState: () => {
      // 부른 탭이 어느 묶음에 있는지로 가른다(코드가 세션 탭에 찾으면 session으로 드러난다)
      const kind = (id: number) => (tabs.webContentsIds.includes(id) ? 'human' as const
        : [...sessions.values()].some((s) => s.webContentsIds.includes(id)) ? 'session' as const : 'other' as const);
      return { active: findTarget !== null, searched: [...new Set([...findSearched].map(kind))], cleared: findCleared };
    },
    focusUi: () => {
      humanFocus = win.webContents;
      setImmediate(() => { if (!win.isDestroyed()) win.webContents.focus(); }); // 키 이벤트 안에서 바로 옮기면 먹히지 않는다(ADR-0009 3-1)
    },
    // 지금 보는 세션이 승인을 기다리면 다른 세션의 새 요청으로 화면을 옮기지 않는다(답할 화면을 빼앗지 않게, 카드 20261123-qa-followups Q2).
    // 새 요청은 승인 줄·알림·Dock으로 알린다
    // 인증 띠가 보이는 동안은 승인 요청으로도 화면을 옮기지 않는다(검증 6회차 표 13). 승인은 패널에 그대로 보인다
    attention: (sessionId) => { if (follow && sessions.has(sessionId) && !holdForAuth() && (viewing === sessionId || !holdForApproval())) setViewing(sessionId); },
    showSession: (sessionId) => { if (sessions.has(sessionId)) setViewing(sessionId); },
  };
}
