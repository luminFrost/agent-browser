import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, nativeTheme, Notification, powerMonitor, session, webContents, type MenuItem, type MenuItemConstructorOptions } from 'electron';
import { appMenuTemplate, bookmarkContextMenu, bookmarkMenuItems, themeMenuId, themePopupMenu } from './appMenu';
import { readSettings, writeSettings, THEME_MODES, type ThemeMode } from './settings';
import { cleanLabel } from '../shared/label';
import { CONTENT_AREA, createHumanWindow, type HumanWindow } from './humanWindow';
import { PermissionMemory, PermissionPrompts } from './sitePermissions';
import { AuthPrompts } from './httpAuth';
import { installAuthGate } from './gate/authGate';
import { installPermissionGate } from './gate/permissionGate';
import { createAgentSession, type AgentSession } from './agentSession';
import { DOWNLOADS_FLAG, HIDDEN_FLAG, SHARED_PARTITION, USER_DATA_FLAG } from '../shared/constants';
import { ApprovalQueue, approvalNotice, approvalTimeoutMs } from './gate/approvals';
import { AgentInputGate, AGENT_INPUT_GRACE_MS } from './agentInput';
import { installFormGate } from './gate/formGate';
import { installDownloadGate, interruptGraceMs } from './gate/downloadGate';
import { startUpdater, type Updater } from './updater';
import { join } from 'node:path';
import { captureNotice, saveCapture } from './capture';
import { QuitGuard } from './quitGuard';
import { sleepBlocked } from './sleepGuard';
import { quitAction, RecordingController, RECORDING_QUIT_WAIT_MS, SystemEnding, SYSTEM_ENDING_WINDOW_MS } from './recording';
import { startRecorder } from './recorder';
import { readFile, writeFile } from 'node:fs/promises';
import { countLinks, mergeImported, parseBookmarkHtml, toBookmarkHtml } from './bookmarkFile';
import { iconResponseToDataUrl } from './favicon';
import {
  addBookmark, addFolder, findById, findByUrl, isFolder, moveNode, readBookmarks, removeBookmark, renameNode, writeBookmarks, type BookmarkNode,
} from './bookmarks';
import { readZoom, writeZoom, zoomCss } from './zoom';
import type { BrowserReply, LauncherToBrowser, WindowInfo } from '../shared/ipc';

const QUARANTINE_DIR_NAME = 'quarantine';

const userDataArg = process.argv.find((a) => a.startsWith(USER_DATA_FLAG));
if (!userDataArg || typeof process.send !== 'function') {
  // 런처 없이 직접 실행하면 CDP 파이프가 없어 에이전트를 붙일 수 없다.
  console.error('agent-browser: 런처(startApp)로 실행해야 한다');
  process.exit(1);
}
app.setPath('userData', userDataArg.slice(USER_DATA_FLAG.length));
const showWindows = !process.argv.includes(HIDDEN_FLAG);
/**
 * 시험용(묶은 앱은 읽지 않는다): Chromium 가짜 마이크·카메라, 화면 공유는 고르기 창 대신 그 탭 화면(작업 20261203-site-permissions).
 * 스위치는 앱이 준비되기 전에 넣어야 한다
 */
const testFakeMedia = !app.isPackaged && process.env.AGENT_BROWSER_TEST_FAKE_MEDIA === '1';
if (testFakeMedia) app.commandLine.appendSwitch('use-fake-device-for-media-stream');
/** 사이트 권한: 사람이 고른 답(앱을 끌 때까지)과 묻는 중인 요청(띠) */
const permissionMemory = new PermissionMemory();
/** 권한 띠와 인증 띠는 같은 자리에 하나씩 보이므로 번호를 함께 써 먼저 온 것을 가린다(작업 20261204-http-auth A6) */
let bandSeq = 0;
const nextBandId = () => ++bandSeq;
const permissionPrompts = new PermissionPrompts(permissionMemory, () => human?.permissionChanged(), nextBandId);
/** 사내 인증: 내 탭에서 기다리는 아이디·비밀번호 묻기(작업 20261204-http-auth) */
const authPrompts = new AuthPrompts(() => human?.permissionChanged(), nextBandId);
/** 시험용(묶은 앱은 읽지 않는다): 프록시. 첫 요청부터 거치게 앱이 준비되기 전에 스위치로 넣고, 루프백도 거치게 한다(A8) */
const testProxy = app.isPackaged ? undefined : process.env.AGENT_BROWSER_TEST_PROXY;
if (testProxy) {
  app.commandLine.appendSwitch('proxy-server', testProxy);
  app.commandLine.appendSwitch('proxy-bypass-list', '<-loopback>');
}

const send = (m: BrowserReply, rid?: number) => process.send?.({ ...m, rid });
let human: HumanWindow | undefined;
/** 앱 안 업데이트(카드 20261123-update-notice). 사람 창이 생긴 뒤 시작한다 */
let updater: Updater | undefined;
const agents = new Map<string, AgentSession>();
/**
 * 잠든 세션(작업 20261203-session-sleep): 탭 묶음이 없고 패널에만 보인다. 에이전트가 다시 접속하면 런처가 createSession으로 깨운다.
 * order는 깨어 있든 잠들었든 세션이 처음 생긴 차례(패널 순서가 잠들고 깰 때 흔들리지 않게)
 */
const sleeping = new Set<string>();
const order: string[] = [];
const activity = new Map<string, number>();
/** 잠재우느라 닫는 중인 세션: 닫혀도 세션을 끝내지 않는다(sessionClosed를 보내지 않음) */
const fallingAsleep = new Set<string>();
/**
 * 시험용(묶은 앱은 읽지 않는다): 드문 실패 길을 일으킨다. 깨우기·잠재우기 답을 한 번 늦추거나, 깨울 때 첫 탭을 한 번 실패시킨다
 * (작업 20261203-session-sleep, 사람 결정 2026-12-03)
 */
const testOnce = new Set<string>();
const testDelay = async (what: 'wake' | 'sleep') => {
  const ms = app.isPackaged ? undefined : Number(process.env[what === 'wake' ? 'AGENT_BROWSER_TEST_WAKE_DELAY_MS' : 'AGENT_BROWSER_TEST_SLEEP_DELAY_MS']);
  if (!ms || testOnce.has(what)) return;
  testOnce.add(what);
  await new Promise((r) => setTimeout(r, ms));
};
const testWakeFail = () => {
  if (app.isPackaged || process.env.AGENT_BROWSER_TEST_WAKE_FAIL_ONCE !== '1' || testOnce.has('wakeFail')) return false;
  testOnce.add('wakeFail');
  return true;
};
const forgetSession = (sessionId: string) => {
  sleeping.delete(sessionId);
  activity.delete(sessionId);
  labels.delete(sessionId);
  const i = order.indexOf(sessionId);
  if (i >= 0) order.splice(i, 1);
};
/**
 * 승인 요청(R12·R13). 같은 요청은 카드 하나로 묶는다(작업 20261208-approval-group). 새 카드가 생기거나 답한 뒤 남은 카드가 있으면 알리고(알림·Dock 튀기기),
 * 배지에는 카드 수를 보이며, 따라 보기가 켜져 있으면 그 세션을 보인다.
 * 답이 없으면 정한 시간 뒤 거부로 끝난다(카드 20261122-approval-attention)
 */
/** 에이전트 입력(CDP Input.*) 중인 세션. 그때만 그 세션 탭의 마우스를 통과시킨다(카드 20261122-agent-input-lock) */
const agentInput = new AgentInputGate(AGENT_INPUT_GRACE_MS);
let badge = 0;
let notices = 0;
/** 사람 창에 승인 카드 목록을 보낸 횟수(시험·진단용. 몰린 요청을 모아 보내는지 본다, 작업 20261208-approval-group G12) */
let approvalUpdates = 0;
/** 알림 대신 Dock을 튀긴 수, 알림이 표시되지 못한 수(P6. Electron 42부터 macOS 알림은 서명된 앱에서만 보이고 아니면 failed가 온다) */
let bounces = 0;
let noticeFailures = 0;
const approvals = new ApprovalQueue((views) => {
  approvalUpdates++;
  human?.showApprovals(views);
  badge = views.length;
  app.setBadgeCount(badge); // 지원하지 않는 곳(일부 Linux)에서는 false를 돌려줄 뿐이다
}, {
  timeoutMs: approvalTimeoutMs(process.env),
  onAdded: (view) => {
    notices++;
    human?.attention(view.sessionId);
    bounces++;
    app.dock?.bounce('informational'); // 알림이 막혀도 보이는 신호. macOS 밖에서는 dock이 없다
    if (!Notification.isSupported()) return;
    const note = new Notification({ ...approvalNotice(view, labels.get(view.sessionId)), silent: false });
    note.on('click', () => {
      bringHumanToFront();
      human?.showSession(view.sessionId);
    });
    note.on('failed', () => { noticeFailures++; });
    note.show();
  },
});

/** 이 webContents가 어느 세션의 탭인가(사람 창이면 undefined) */
const sessionOfContents = (contentsId: number): string | undefined => {
  for (const a of agents.values()) if (a.contentsIds.has(contentsId)) return a.sessionId;
  return undefined;
};

/** OS 창은 사람 창 하나뿐이다. 세션은 사람 창 안에 있다(spec-embedded-sessions E1) */
const listWindows = (): WindowInfo[] => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => ({ kind: w === human?.win ? 'human' : 'other' }));

/** 왼쪽 영역에 보이는 탭을 targetId로 알린다(테스트·진단용) */
const shownTab = (): BrowserReply => {
  if (!human) return { type: 'error', message: '사람 창이 없다' };
  const s = human.shown();
  const focused = s.focusedContentsId;
  const focusedSession = focused === undefined ? null : [...agents.values()].find((a) => a.contentsIds.has(focused))?.sessionId ?? null;
  const extra = { ...(s.focusedContentsId !== undefined ? { focusedContentsId: s.focusedContentsId } : {}), windowFullScreen: s.windowFullScreen, ...(s.htmlFullscreen !== undefined ? { htmlFullscreen: s.htmlFullscreen } : {}), ...(s.viewBounds ? { viewBounds: s.viewBounds } : {}) };
  if (s.view === 'human') return { type: 'shownTab', view: 'human', exposed: s.exposed, content: s.content, focusedSession, focusedUi: s.focusedUi, windowFocused: s.windowFocused, offscreenFocusCount: s.offscreenFocusCount, ...extra };
  const targetId = s.contentsId === undefined ? undefined : agents.get(s.sessionId)?.targetIds.get(s.contentsId);
  return { type: 'shownTab', view: 'session', sessionId: s.sessionId, ...(targetId ? { targetId } : {}), exposed: s.exposed, content: s.content, focusedSession, focusedUi: s.focusedUi, windowFocused: s.windowFocused, offscreenFocusCount: s.offscreenFocusCount, ...extra };
};

/** 사람 창의 지켜보기 패널에 세션과 탭 URL을 보인다(R11) */
/** 세션 이름(카드 20261120-session-labels). 런처가 정한 이름으로 시작하고 사람이 패널에서 바꿀 수 있다 */
const labels = new Map<string, string>();

const refreshPanel = () => {
  human?.showSessions(order.flatMap((sessionId) => {
    const a = agents.get(sessionId);
    if (!a && !sleeping.has(sessionId)) return [];
    const label = labels.get(sessionId);
    const at = activity.get(sessionId);
    const common = { sessionId, ...(label !== undefined ? { label } : {}), ...(at !== undefined ? { lastActivity: at } : {}) };
    if (!a) return [{ ...common, tabs: [], activeId: null, asleep: true }];
    const state = a.tabs.state();
    return [{ ...common, tabs: state.tabs, activeId: state.activeId }];
  }));
};

const agentOf = (sessionId: string): AgentSession => {
  const agent = agents.get(sessionId);
  if (!agent) throw new Error(`없는 세션: ${sessionId}`);
  return agent;
};

/**
 * 화면 모드(카드 20261123-theme-mode). nativeTheme.themeSource가 사람 창 UI와 탭 안 웹 페이지의 prefers-color-scheme을
 * 함께 정한다(Chrome의 기기·밝게·어둡게와 같다). 메뉴의 체크와 패널 선택을 같은 값으로 다시 그린다
 */
let theme: ThemeMode = 'system';
/** 북마크(카드 20261125-bookmarks). 사람 창이 생기기 전에 프로필에서 읽는다 */
let bookmarks: BookmarkNode[] = [];
/** 사람 녹화(작업 20261201-recording, ADR-0012). 저장 폴더가 정해지는 app 준비 뒤 만든다 */
let recording: RecordingController | undefined;
/** 메뉴 막대를 다시 만든다(화면 모드·북마크 목록·녹화 중인지가 바뀔 때) */
const rebuildMenu = () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(
    process.platform, app.getName(), { current: theme, pick: setTheme }, { check: () => updater?.check() },
    { run: (a) => (a === 'toggleBookmark' ? void toggleBookmark() : a === 'newBookmarkFolder' ? human?.promptBookmarkName({ mode: 'newFolder' })
      : a === 'importBookmarksFile' ? void importBookmarksFile()
      : a === 'exportBookmarksFile' ? void exportBookmarksFile()
      : a === 'record' ? toggleRecording() : a === 'quit' ? requestHumanQuit() : human?.runTab(a)) },
    { nodes: bookmarks, open: (id) => openBookmark(id, false) },
    recording?.active ?? false,
  )));
};
/** 메뉴 "녹화 시작/녹화 중지": 녹화 중이면(어느 탭을 보든) 멈추고, 아니면 보이는 내 탭을 녹화한다(R6) */
const toggleRecording = () => {
  if (!recording || !human) return;
  if (recording.active) { recording.stop(); return; }
  const target = human.recordTarget();
  if (!target) { human.toast('내 탭을 볼 때 녹화를 시작할 수 있습니다'); return; }
  void recording.start(target.tabId);
  rebuildMenu(); // 시작하는 동안에도 메뉴는 "녹화 중지"(하나씩)
};
const applyTheme = (mode: ThemeMode) => {
  theme = mode;
  nativeTheme.themeSource = mode;
  rebuildMenu();
  human?.showTheme(mode);
};
/** 북마크를 바꾸고 남긴다. 메뉴·막대를 다시 그린다 */
const setBookmarks = (nodes: BookmarkNode[]) => {
  bookmarks = nodes;
  writeBookmarks(app.getPath('userData'), nodes);
  rebuildMenu();
  human?.showBookmarks(nodes);
};
/** 사이트 아이콘을 받는 시간·크기 상한(북마크 파일에 data: URL로 남긴다) */
const FAVICON_FETCH_TIMEOUT_MS = 3000;
const FAVICON_MAX_BYTES = 64 * 1024;
/** data: URL로 바꾼 길이 상한(base64는 4/3배 + 머리) */
const FAVICON_DATA_URL_MAX = Math.ceil((FAVICON_MAX_BYTES * 4) / 3) + 64;
/** 페이지가 알려 준 아이콘 주소 → data: URL. 못 받으면 없음(기본 아이콘을 쓴다) */
async function faviconData(url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined;
  if (url.startsWith('data:image/')) return url.length <= FAVICON_DATA_URL_MAX ? url : undefined;
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    // 사람 탭과 같은 세션(쿠키·프록시가 같다)
    const res = await session.fromPartition(SHARED_PARTITION).fetch(url, { signal: AbortSignal.timeout(FAVICON_FETCH_TIMEOUT_MS) });
    return await iconResponseToDataUrl(res, FAVICON_MAX_BYTES);
  } catch {
    return undefined;
  }
}
/** 지금 보는 내 탭을 북마크하거나, 이미 있으면 지운다(별표·⌘D). 북마크할 때 사이트 아이콘도 남긴다(G1) */
const toggleBookmark = async () => {
  const page = human?.activePage();
  if (!page) return;
  const hit = findByUrl(bookmarks, page.url);
  if (hit) return setBookmarks(removeBookmark(bookmarks, hit.id));
  const icon = await faviconData(page.favicon);
  setBookmarks(addBookmark(bookmarks, { url: page.url, title: page.title, icon }));
};
const openBookmark = (id: string, newTab: boolean) => {
  const b = findById(bookmarks, id);
  if (b && !isFolder(b)) human?.openUrl(b.url, newTab);
};
/** 북마크 파일 고르기 창의 형식(브라우저들의 "북마크 내보내기" 파일) */
const BOOKMARK_FILE_FILTERS = [{ name: '북마크 HTML', extensions: ['html', 'htm'] }];
/** 북마크 파일 경로: 사람이 창에서 고른 것. 시험은 창 대신 AGENT_BROWSER_BOOKMARK_FILE을 준다 */
const pickBookmarkFile = async (save: boolean): Promise<string | undefined> => {
  if (process.env.AGENT_BROWSER_BOOKMARK_FILE) return process.env.AGENT_BROWSER_BOOKMARK_FILE;
  if (!human) return undefined;
  if (save) {
    const r = await dialog.showSaveDialog(human.win, { defaultPath: join(app.getPath('downloads'), 'bookmarks.html'), filters: BOOKMARK_FILE_FILTERS });
    return r.canceled ? undefined : r.filePath;
  }
  const r = await dialog.showOpenDialog(human.win, { properties: ['openFile'], filters: BOOKMARK_FILE_FILTERS });
  return r.canceled ? undefined : r.filePaths[0];
};
/** 사람이 고른 북마크 HTML 파일을 더한다(카드 20261125-bookmark-file F1) */
const importBookmarksFile = async () => {
  const file = await pickBookmarkFile(false);
  if (!file) return;
  let html: string;
  try {
    html = await readFile(file, 'utf8');
  } catch {
    human?.toast('북마크 파일을 읽지 못했습니다');
    return;
  }
  const r = mergeImported(bookmarks, parseBookmarkHtml(html));
  if (r.added > 0) setBookmarks(r.nodes);
  human?.toast(`${r.added}개를 가져왔습니다`);
};
/** 북마크를 HTML 파일로 저장한다(F2) */
const exportBookmarksFile = async () => {
  const file = await pickBookmarkFile(true);
  if (!file) return;
  try {
    await writeFile(file, toBookmarkHtml(bookmarks));
    human?.toast(`${countLinks(bookmarks)}개를 내보냈습니다`);
  } catch {
    human?.toast('북마크 파일을 저장하지 못했습니다');
  }
};
/** 마지막으로 띄운 팝업 메뉴(시험 진단 clickPopup이 누른다) */
let lastPopup: Menu | undefined;
/** 시험 진단 contextMenu가 오른쪽 클릭 뒤 팝업을 기다리는 시간 */
const POPUP_WAIT_MS = 3000;
/** 다음 팝업을 기다리는 시험 진단(contextMenu) */
let popupWaiter: ((menu: Menu) => void) | undefined;
/** 사람 창 안 좌표에 팝업 메뉴를 띄운다 */
const popupAt = (items: MenuItemConstructorOptions[], x: number, y: number) => {
  if (!human) return;
  lastPopup = Menu.buildFromTemplate(items);
  lastPopup.popup({ window: human.win, x: Math.round(x), y: Math.round(y) });
  popupWaiter?.(lastPopup);
  popupWaiter = undefined;
};
/** 사이트별 배율(zoom.json, 카드 20261128-find-zoom Z2). 읽기는 켤 때 한 번, 바뀌면 바로 쓴다(쓰기 실패면 이번 실행만) */
const zoomStore = (profileDir: string) => {
  const zooms = readZoom(profileDir);
  return {
    get: (host: string) => zooms.get(host) ?? 1,
    set: (host: string, factor: number) => {
      if (zoomCss(factor) === undefined) zooms.delete(host); else zooms.set(host, factor);
      writeZoom(profileDir, zooms);
    },
  };
};
/** 개발자도구가 열린 탭(시험·진단 pageTools, 카드 20261127-page-devtools) */
const pageTools = (): BrowserReply => {
  const shownId = human?.shown().contentsId;
  const isOpen = (id: number) => webContents.fromId(id)?.isDevToolsOpened() === true;
  const open: { view: 'human' | 'session'; sessionId?: string; shown: boolean }[] = [];
  for (const id of human?.tabs.webContentsIds ?? []) if (isOpen(id)) open.push({ view: 'human', shown: id === shownId });
  for (const [sessionId, agent] of agents) {
    for (const id of agent.tabs.webContentsIds) if (isOpen(id)) open.push({ view: 'session', sessionId, shown: id === shownId });
  }
  // 탭 목록과 상관없이 남은 개발자도구 화면(세션이 끝난 뒤 남지 않았는지 본다)
  const frontends = webContents.getAllWebContents().filter((c) => !c.isDestroyed() && c.getURL().startsWith('devtools://')).length;
  return { type: 'pageTools', open, ui: human?.win.webContents.isDevToolsOpened() ?? false, frontends };
};
/** 북마크 막대: 폴더를 누르면(context false) 하위 목록, 오른쪽 클릭이면 열기·옮기기·이름·새 폴더·삭제 메뉴를 그 자리에(G2) */
const bookmarkPopup = (id: string | null, x: number, y: number, context: boolean) => {
  if (!human) return;
  const b = id === null ? undefined : findById(bookmarks, id);
  let items: MenuItemConstructorOptions[];
  if (!context && b && isFolder(b)) {
    items = b.children.length ? bookmarkMenuItems(b.children, (child) => openBookmark(child, false)) : [{ label: '(비어 있음)', enabled: false }];
  } else {
    items = bookmarkContextMenu(bookmarks, b ? b.id : null, {
      open: openBookmark,
      move: (nodeId, folderId) => setBookmarks(moveNode(bookmarks, nodeId, folderId)),
      rename: (nodeId) => { const n = findById(bookmarks, nodeId); if (n) human?.promptBookmarkName({ mode: 'rename', id: nodeId, title: n.title }); },
      remove: (nodeId) => setBookmarks(removeBookmark(bookmarks, nodeId)),
      newFolder: () => human?.promptBookmarkName({ mode: 'newFolder' }),
    });
  }
  popupAt(items, x, y);
};
/** 테마 버튼 아래 메뉴(셀렉트 대신, G4) */
const themeMenu = (x: number, y: number) => popupAt(themePopupMenu(theme, setTheme), x, y);
/** 사람이 패널이나 메뉴에서 모드를 골랐다. 바로 바꾸고 settings.json에 남긴다 */
const setTheme = (mode: ThemeMode) => {
  if (mode === theme) return;
  applyTheme(mode);
  const dir = app.getPath('userData');
  writeSettings(dir, { ...readSettings(dir), theme: mode });
};

const handle = async (m: LauncherToBrowser): Promise<BrowserReply | undefined> => {
  switch (m.type) {
    case 'quit':
      // 런처가 끈다(Claude Code 쪽 끄기·런처 종료 신호): 사람에게 묻지 않는다(작업 20261202-shortcuts K7)
      quitGuard.approve();
      // 로그인(쿠키)을 잃지 않게 디스크에 쓰고 끝낸다(R2: 다시 켜도 유지)
      await session.fromPartition(SHARED_PARTITION).cookies.flushStore().catch(() => undefined);
      app.quit();
      return undefined;
    case 'listWindows':
      return { type: 'windows', windows: listWindows() };
    case 'listSessions':
      // 잠든 세션도 있는 세션이다(탭만 없다, S1)
      return { type: 'sessions', sessionIds: order.filter((id) => agents.has(id) || sleeping.has(id)) };
    case 'addSleepingSession':
      if (agents.has(m.sessionId) || sleeping.has(m.sessionId)) return { type: 'error', message: `이미 있는 세션: ${m.sessionId}` };
      if (m.label !== undefined) labels.set(m.sessionId, m.label);
      sleeping.add(m.sessionId);
      order.push(m.sessionId);
      refreshPanel();
      return { type: 'done' };
    case 'sleepSession': {
      if (sleeping.has(m.sessionId)) return { type: 'sleepResult', slept: true };
      const agent = agents.get(m.sessionId);
      if (!agent) return { type: 'sleepResult', slept: false, reason: 'none' };
      const s = human?.shown();
      const blocked = sleepBlocked(m.sessionId, {
        viewing: s?.view === 'session' ? s.sessionId : null,
        approvalSessions: approvals.views().map((v) => v.sessionId),
      });
      if (blocked) return { type: 'sleepResult', slept: false, reason: blocked };
      if (m.onlyCheck) return { type: 'sleepResult', slept: false };
      fallingAsleep.add(m.sessionId);
      agent.close(); // 탭마다 tabRemoved를 알리고 closed가 잠듦으로 남긴다
      await testDelay('sleep');
      return { type: 'sleepResult', slept: true };
    }
    case 'sessionActivity':
      // 끝난 세션에 늦게 온 알림은 버린다(지울 곳이 없어 쌓이지 않게)
      if (!agents.has(m.sessionId) && !sleeping.has(m.sessionId)) return { type: 'done' };
      activity.set(m.sessionId, m.at);
      refreshPanel();
      return { type: 'done' };
    case 'sessionState':
      return { type: 'sessionState', state: agents.has(m.sessionId) ? 'awake' : sleeping.has(m.sessionId) ? 'asleep' : 'none' };
    case 'shownTab':
      return shownTab();
    case 'attention':
      return { type: 'attention', badge, notices, bounces, noticeFailures, approvalUpdates };
    case 'menu': {
      // 앱 메뉴에 든 항목의 역할(시험·진단용, 카드 20261123-qa-followups Q5)
      const roles: string[] = [];
      const walk = (items: MenuItem[]) => { for (const i of items) { if (i.role) roles.push(String(i.role).toLowerCase()); if (i.submenu) walk(i.submenu.items); } };
      walk(Menu.getApplicationMenu()?.items ?? []);
      return { type: 'menu', roles };
    }
    case 'theme': {
      const menu = Menu.getApplicationMenu();
      const menuChecked = THEME_MODES.find((mode) => menu?.getMenuItemById(themeMenuId(mode))?.checked) ?? null;
      return { type: 'theme', source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, menuChecked };
    }
    case 'update': {
      const s = updater?.state() ?? { state: 'none' };
      return { type: 'update', ...s };
    }
    case 'clickPopup': {
      let menu = lastPopup;
      let item: MenuItem | undefined;
      for (const label of m.path) {
        item = menu?.items.find((i) => i.label === label);
        if (!item) return { type: 'error', message: `팝업에 없는 항목: ${label} (있는 것: ${menu?.items.map((i) => i.label).filter(Boolean).join(', ') ?? '팝업 없음'})` };
        menu = item.submenu ?? undefined;
      }
      if (human) lastPopup?.closePopup(human.win);
      item?.click();
      return { type: 'done' };
    }
    case 'humanKey':
      human?.humanKey(m.key, m.target);
      return { type: 'done' };
    case 'humanQuit':
      // 답을 먼저 보낸 뒤 끈다(끄기를 고르면 이 연결이 닫힌다)
      setImmediate(() => { if (m.via === 'menu') Menu.getApplicationMenu()?.getMenuItemById('quit')?.click(); else human?.win.close(); });
      return { type: 'done' };
    case 'printState':
      return { type: 'printState', printed: human?.printed() ?? [] };
    case 'quitPrompts':
      return { type: 'quitPrompts', count: quitPrompts.count, text: quitPrompts.text };
    case 'menuItem': {
      const item = Menu.getApplicationMenu()?.getMenuItemById(m.id);
      if (!item) return { type: 'error', message: `없는 메뉴 항목: ${m.id}` };
      return { type: 'menuItem', label: item.label, enabled: item.enabled };
    }
    case 'clickMenu': {
      const item = Menu.getApplicationMenu()?.getMenuItemById(m.id);
      if (!item) return { type: 'error', message: `없는 메뉴 항목: ${m.id}` };
      item.click();
      return { type: 'done' };
    }
    case 'agentInput':
      if (m.on) agentInput.begin(m.sessionId, m.inputId); else agentInput.end(m.sessionId, m.inputId);
      return { type: 'done' };
    case 'simulateHumanInput': {
      // 시험용: OS 입력과 같은 경로(sendInputEvent)로 사람 입력을 흉내 낸다. 에이전트(CDP)는 이 명령을 쓸 수 없다(런처 ipc 전용)
      const agent = agentOf(m.sessionId);
      const view = agent.tabs.shownView() ?? agent.tabs.parkedView();
      if (!view) return { type: 'error', message: '이 세션에 보이거나 비켜 둔 탭이 없다' };
      const c = view.webContents;
      c.sendInputEvent({ type: 'mouseMove', x: m.x, y: m.y });
      c.sendInputEvent({ type: 'mouseDown', x: m.x, y: m.y, button: 'left', clickCount: 1 });
      c.sendInputEvent({ type: 'mouseUp', x: m.x, y: m.y, button: 'left', clickCount: 1 });
      for (const ch of m.text) {
        c.sendInputEvent({ type: 'keyDown', keyCode: ch });
        c.sendInputEvent({ type: 'char', keyCode: ch });
        c.sendInputEvent({ type: 'keyUp', keyCode: ch });
      }
      return { type: 'done' };
    }
    case 'pageTools':
      return pageTools();
    case 'findState':
      return human ? { type: 'findState', ...human.findState() } : { type: 'error', message: '사람 창이 없다' };
    case 'clipboard':
      return { type: 'clipboard', text: await clipboard.readText() };
    case 'clipboardImage': {
      if (m.clear) clipboard.clear();
      const item = (await clipboard.read()).find((i) => i.types.includes('image/png'));
      const png = item ? Buffer.from(await (await item.getType('image/png')).arrayBuffer()) : undefined;
      const size = png ? nativeImage.createFromBuffer(png).getSize() : { width: 0, height: 0 };
      return { type: 'clipboardImage', width: size.width, height: size.height };
    }
    case 'contextMenu': {
      // 시험용: 지금 보이는 탭을 사람이 오른쪽 클릭한 것처럼 OS 입력 경로(sendInputEvent)로 보내고, 뜬 메뉴를 돌려준다
      const id = human?.shown().contentsId;
      const c = id === undefined ? undefined : webContents.fromId(id);
      if (!c) return { type: 'error', message: '보이는 탭이 없다' };
      const popped = new Promise<Menu | undefined>((resolve) => {
        const timer = setTimeout(() => { popupWaiter = undefined; resolve(undefined); }, POPUP_WAIT_MS);
        popupWaiter = (menu) => { clearTimeout(timer); resolve(menu); };
      });
      c.sendInputEvent({ type: 'mouseMove', x: m.x, y: m.y });
      c.sendInputEvent({ type: 'mouseDown', x: m.x, y: m.y, button: 'right', clickCount: 1 });
      c.sendInputEvent({ type: 'mouseUp', x: m.x, y: m.y, button: 'right', clickCount: 1 });
      const menu = await popped;
      if (!menu) return { type: 'error', message: `오른쪽 클릭 뒤 ${POPUP_WAIT_MS}ms 안에 메뉴가 뜨지 않았다` };
      return { type: 'popup', items: menu.items.map((i) => ({ label: i.type === 'separator' ? '-' : i.label, enabled: i.enabled })) };
    }
    case 'focus':
      bringHumanToFront();
      return { type: 'done' };
    case 'createSession': {
      // 이미 깨어 있으면 같은 첫 탭으로 답한다: 앞 깨우기가 런처 쪽에서 시간 초과로 실패해 다시 깨우는 경우(작업 20261203-session-sleep S2)
      const existing = agents.get(m.sessionId);
      if (existing) return { type: 'sessionCreated', sessionId: m.sessionId, targetId: await existing.ready };
      if (!human || human.win.isDestroyed()) return { type: 'error', message: '사람 창이 없다' };
      // 잠든 세션을 깨울 때는 이름(사람이 바꾼 것 포함)을 그대로 둔다
      const waking = sleeping.has(m.sessionId);
      if (m.label !== undefined && !waking) labels.set(m.sessionId, m.label);
      const host = human;
      // 세션마다 창을 띄우지 않고 사람 창 안에 탭 묶음을 둔다(spec-embedded-sessions, ADR-0009)
      const agent = createAgentSession(m.sessionId, host.win, CONTENT_AREA, {
        stateChanged: (sessionId) => { refreshPanel(); host.sessionChanged(sessionId); },
        tabClosing: (contentsId) => approvals.cancelContents(contentsId),
        tabAdded: (sessionId, targetId) => send({ type: 'tabAdded', sessionId, targetId }),
        tabRemoved: (sessionId, targetId) => send({ type: 'tabRemoved', sessionId, targetId }),
        closed: (sessionId) => {
          agents.delete(sessionId);
          agentInput.clear(sessionId);
          host.removeSession(sessionId);
          if (fallingAsleep.delete(sessionId)) {
            sleeping.add(sessionId); // 잠들었다: 세션은 남는다(S3)
          } else {
            forgetSession(sessionId);
            send({ type: 'sessionClosed', sessionId }); // 사람이 패널에서 멈춘 경우도 런처가 세션을 끝낸다(R9)
          }
          refreshPanel();
        },
        layoutChanged: () => host.restack(),
        tabFocused: (view) => host.tabFocused(view),
        agentInputActive: (sessionId) => agentInput.allows(sessionId),
        humanKeyBlocked: () => host.focusUi(),
        humanRightClick: (sessionId, contents, x, y) => host.sessionRightClick(sessionId, contents, x, y),
      });
      agents.set(m.sessionId, agent);
      // 탭 묶음을 만든 뒤에 잠듦에서 뺀다(만들다 실패하면 잠든 줄이 그대로 남게)
      if (!sleeping.delete(m.sessionId)) order.push(m.sessionId);
      host.addSession(m.sessionId, agent.tabs);
      refreshPanel();
      let targetId: string;
      try {
        if (waking && testWakeFail()) throw new Error('시험: 첫 탭 만들기 실패');
        targetId = await agent.ready; // 첫 탭의 tabAdded가 sessionCreated보다 먼저 가게 한다
      } catch (e) {
        // 깨우다가 첫 탭이 실패했다: 잠듦으로 되돌린다(다음 접속에 다시 깨운다, 작업 20261203-session-sleep)
        if (waking) { fallingAsleep.add(m.sessionId); agent.close(); }
        throw e;
      }
      if (waking) await testDelay('wake');
      return { type: 'sessionCreated', sessionId: m.sessionId, targetId };
    }
    case 'newTab': {
      const agent = agentOf(m.sessionId);
      const targetId = await agent.openTab(); // 이동은 런처가 범위에 반영한 뒤 navigateTab으로 한다
      return { type: 'tabCreated', targetId };
    }
    case 'navigateTab': {
      const agent = agentOf(m.sessionId);
      const tabId = agent.tabIdOf(m.targetId);
      if (tabId === undefined) return { type: 'error', message: '이 세션의 탭이 아니다' };
      agent.tabs.navigate(m.url, tabId);
      return { type: 'done' };
    }
    case 'closeTab': {
      const agent = agentOf(m.sessionId);
      const tabId = agent.tabIdOf(m.targetId);
      if (tabId === undefined) return { type: 'error', message: '이 세션의 탭이 아니다' };
      agent.tabs.close(tabId);
      return { type: 'done' };
    }
    case 'closeSession': {
      fallingAsleep.delete(m.sessionId);
      agents.get(m.sessionId)?.close();
      if (sleeping.has(m.sessionId)) { forgetSession(m.sessionId); refreshPanel(); }
      return { type: 'done' };
    }
    case 'activateTab': {
      const agent = agentOf(m.sessionId);
      const tabId = agent.tabIdOf(m.targetId);
      if (tabId === undefined) return { type: 'error', message: '이 세션의 탭이 아니다' };
      agent.tabs.activate(tabId);
      return { type: 'done' };
    }
  }
};

process.on('message', (m: LauncherToBrowser) => {
  handle(m).then(
    (reply) => { if (reply) send(reply, m.rid); },
    (e: unknown) => send({ type: 'error', message: e instanceof Error ? e.message : String(e) }, m.rid),
  );
});
// 런처가 죽으면 같이 끝난다. 에이전트가 붙을 길이 없는 브라우저를 남기지 않는다.
// 준비 전에는 app.quit()이 듣지 않아(카드 20261122-start-signal) 바로 끝낸다
// 런처 연결이 끊기면(런처가 죽음) 끈다. app.quit은 before-quit을 지나므로 묻지 않는다(K7)
process.on('disconnect', () => (app.isReady() ? app.quit() : app.exit(0)));

// 사람 창을 닫으면 앱을 끝낸다. 지켜보기·관문이 사람 창에 있으므로 사람 창 없이 에이전트만 돌게 두지 않는다.
app.on('window-all-closed', () => app.quit());

/**
 * 녹화 중에 끝나면(메뉴 종료, 창 닫기, 런처 quit) 녹화를 멈춰 저장한 뒤 끝낸다. 상한을 넘으면 그대로 끝낸다(R3, ADR-0012 4).
 * 녹화기 view는 창에 붙어 있지 않아 창이 닫혀도 마지막 조각을 보낸다
 */
let recordingQuit: 'none' | 'waiting' | 'ready' = 'none';
/** macOS 시스템 종료·로그아웃 중(powerMonitor shutdown). 이때는 종료를 막지 않는다(quitAction). 곧 오는 종료 한 번에만 쓴다 */
const systemEnding = new SystemEnding(SYSTEM_ENDING_WINDOW_MS);
/**
 * 종료 전 확인(작업 20261202-shortcuts K7): 사람이 ⌘Q·메뉴 종료·창 닫기로 끌 때 에이전트 세션이 있거나 녹화 중이면 묻는다.
 * 앱 종료 단계(before-quit)까지 온 종료는 묻지 않는다: 종료 신호, OS 종료·로그아웃, 런처 종료·연결 끊김, 앱 안 업데이트, Dock의 종료
 */
const quitPrompts = { count: 0, text: '' };
const confirmHumanQuit = (): boolean => {
  const sessions = agents.size;
  const recordingNow = recording?.active ?? false;
  const parts = [
    ...(sessions > 0 ? [`에이전트 세션 ${sessions}개가 돌고 있습니다. 끄면 연결이 끊깁니다.`] : []),
    ...(recordingNow ? ['녹화 중입니다. 끄면 거기까지 저장하고 끕니다.'] : []),
  ];
  quitPrompts.count += 1;
  quitPrompts.text = parts.join(' ');
  // 시험은 창 대신 정해 둔 답을 쓴다(창이 시험을 멈춘다). 묶은 앱은 이 값을 읽지 않는다
  const testAnswer = app.isPackaged ? undefined : process.env.AGENT_BROWSER_TEST_QUIT_ANSWER;
  if (testAnswer === 'quit' || testAnswer === 'cancel') return testAnswer === 'quit';
  const options = { type: 'warning' as const, buttons: ['끄기', '취소'], defaultId: 1, cancelId: 1, message: 'Agent Browser를 끌까요?', detail: quitPrompts.text };
  const choice = human && !human.win.isDestroyed() ? dialog.showMessageBoxSync(human.win, options) : dialog.showMessageBoxSync(options);
  return choice === 0;
};
const quitGuard = new QuitGuard(() => agents.size > 0 || (recording?.active ?? false), confirmHumanQuit);
/** 사람이 메뉴 종료·⌘Q로 끈다: 필요하면 묻고, 끄기로 했으면 끈다(K7) */
const requestHumanQuit = () => { if (quitGuard.mayQuit()) { quitGuard.approve(); app.quit(); } };
app.on('before-quit', (e) => {
  // 여기까지 온 종료는 이미 정해졌다(사람이 메뉴에서 골랐거나, 종료 신호·로그아웃·런처 종료·업데이트처럼 사람이 아닌 길).
  // Electron이 종료 신호·로그아웃을 이 길로 보내 구별할 수 없으므로 여기서는 묻지 않고, 이어지는 창 닫기에서도 묻지 않게 정해 둔다(K7)
  quitGuard.approve();
  const ending = systemEnding.consume(Date.now());
  const action = quitAction({ recording: recording?.active ?? false, state: recordingQuit, systemEnding: ending });
  if (action === 'allow') {
    if (ending) recording?.stop(); // 막지 않고 멈추라고만 한다. 그때까지 쓴 녹화는 보이는 파일로 남는다(ADR-0012 2)
    return;
  }
  e.preventDefault();
  if (action === 'hold' || !recording) return;
  recordingQuit = 'waiting';
  void recording.finishForQuit(RECORDING_QUIT_WAIT_MS).then(() => { recordingQuit = 'ready'; app.quit(); });
});

/** 앱을 다시 열면(Dock·Finder → activate, 두 번째 실행 → 런처의 focus) 사람 창을 앞으로 가져온다 */
const bringHumanToFront = () => {
  if (!human || human.win.isDestroyed() || !showWindows) return;
  if (human.win.isMinimized()) human.win.restore();
  human.win.show();
  app.focus({ steal: true });
};
app.on('activate', bringHumanToFront);

app.whenReady().then(() => {
  // 시스템 종료·로그아웃(macOS·Linux): 녹화 저장을 기다리며 종료를 막지 않는다(R3, 검증 2회차 지적)
  powerMonitor.on('shutdown', () => {
    systemEnding.mark(Date.now());
    if (recordingQuit === 'waiting') app.quit();
  });
  bookmarks = readBookmarks(app.getPath('userData'));
  applyTheme(readSettings(app.getPath('userData')).theme);
  const shared = session.fromPartition(SHARED_PARTITION);
  // 사이트 권한(작업 20261203-site-permissions): 허용 목록 밖은 거부. 사람 탭은 마이크·카메라·화면 공유를 띠로 묻는다
  installPermissionGate(shared, permissionPrompts, permissionMemory, {
    isHuman: (contentsId) => human?.tabs.webContentsIds.includes(contentsId) ?? false,
    testDisplayFromFrame: testFakeMedia,
  });
  // 사내 인증(작업 20261204-http-auth): 내 탭만 아이디·비밀번호를 띠로 묻고, 에이전트 탭은 거부
  installAuthGate(authPrompts, { isHuman: (contentsId) => human?.tabs.webContentsIds.includes(contentsId) ?? false });
  installFormGate(shared, sessionOfContents, approvals);
  const downloadsDir = process.argv.find((a) => a.startsWith(DOWNLOADS_FLAG))?.slice(DOWNLOADS_FLAG.length) ?? app.getPath('downloads');
  installDownloadGate(shared, {
    sessionOf: sessionOfContents,
    isHuman: (contentsId) => human?.tabs.webContentsIds.includes(contentsId) ?? false,
  }, approvals, {
    downloadsDir,
    quarantineDir: join(app.getPath('userData'), QUARANTINE_DIR_NAME),
    interruptGraceMs: interruptGraceMs(process.env),
  });

  human = createHumanWindow(showWindows, {
    stopSession: (sessionId) => send({ type: 'stopRequested', sessionId }),
    sleepIdle: () => send({ type: 'sleepRequested' }),
    decide: (ids, allow, cardKey) => approvals.answer(ids, allow, cardKey),
    renameSession: (sessionId, raw) => {
      const label = cleanLabel(raw);
      if (!(agents.has(sessionId) || sleeping.has(sessionId)) || label === undefined) return; // 빈 이름이면 그대로 둔다
      labels.set(sessionId, label);
      send({ type: 'sessionLabel', sessionId, label });
      refreshPanel();
    },
    setTheme,
    installUpdate: () => updater?.install(),
    toggleBookmark: () => void toggleBookmark(),
    openBookmark,
    bookmarkPopup,
    bookmarkMove: (id, folderId) => setBookmarks(moveNode(bookmarks, id, folderId)),
    bookmarkRename: (id, title) => setBookmarks(renameNode(bookmarks, id, title)),
    bookmarkNewFolder: (title) => setBookmarks(addFolder(bookmarks, title)),
    themeMenu,
    popupMenu: popupAt,
    // 화면 캡처는 다운로드 폴더에 덮어쓰지 않고 저장한다(작업 20261201-capture C1·C4·C5)
    saveCapture: (png, clipboardOk) => {
      saveCapture(downloadsDir, png, new Date()).then(
        (path) => human?.toast(captureNotice({ path }, clipboardOk)),
        (error: NodeJS.ErrnoException) => human?.toast(captureNotice({ error }, clipboardOk)),
      );
    },
    permissionPrompt: (contentsId) => (contentsId === undefined ? undefined : permissionPrompts.current(contentsId)),
    permissionAnswer: (id, allow) => permissionPrompts.answer(id, allow),
    authPrompt: (contentsId) => (contentsId === undefined ? undefined : authPrompts.current(contentsId)),
    authLogin: (id, username, password) => authPrompts.login(id, username, password),
    authCancel: (id) => authPrompts.cancel(id),
    authPending: (id) => authPrompts.has(id),
  }, {
    initial: readSettings(app.getPath('userData')).followAgents,
    save: (on) => writeSettings(app.getPath('userData'), { ...readSettings(app.getPath('userData')), followAgents: on }),
  }, zoomStore(app.getPath('userData')));
  recording = new RecordingController({
    dir: downloadsDir,
    now: () => new Date(),
    startRecorder: (tabId, events) => {
      const contents = human?.tabs.contentsOf(tabId);
      if (!contents || contents.isDestroyed()) {
        setImmediate(() => events.failed({ error: new Error('녹화할 탭이 없습니다') }));
        return { stop: () => undefined, cancel: () => undefined };
      }
      return startRecorder(contents, events);
    },
    show: (s) => { human?.showRecording(s); rebuildMenu(); },
    notify: (text) => human?.toast(text),
  });
  human.showTheme(theme);
  human.showBookmarks(bookmarks);
  // 업데이트를 누르면 설치 스크립트를 띄운 뒤 끝난다. 끝내기 전에 쿠키를 디스크에 쓴다(quit 명령과 같다)
  updater = startUpdater(readSettings(app.getPath('userData')).updateCheck, (s) => human?.showUpdate(s), () => {
    quitGuard.approve(); // 업데이트 설치는 사람이 이미 눌러 정했다(K7)
    void session.fromPartition(SHARED_PARTITION).cookies.flushStore().catch(() => undefined).then(() => app.quit());
  });
  // 창 닫기도 사람이 끄는 길이다(K7). 취소하면 창을 닫지 않는다
  human.win.on('close', (e) => { if (!quitGuard.mayQuit()) e.preventDefault(); });
  human.win.on('closed', () => {
    human = undefined;
    app.quit();
  });
  send({ type: 'ready' });
});
