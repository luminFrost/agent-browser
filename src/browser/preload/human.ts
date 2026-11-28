import { contextBridge, ipcRenderer } from 'electron';
import type { ExtensionView, FindView, HumanCommand, HumanToolbarState, ScreenName, SessionView } from '../../shared/tabState';
import type { ApprovalView } from '../../shared/approval';

// 샌드박스 preload: 사람 창 UI가 쓸 수 있는 명령만 연다. UI 파일이 아닌 페이지(이 자리에 다른 페이지가 들어온 경우)에는
// 열지 않는다(카드 20261122-human-ui-guard G4). main도 보낸 프레임 주소를 다시 본다
const isHumanUi = location.protocol === 'file:' && location.pathname.endsWith('/renderer/human/index.html');
if (isHumanUi) contextBridge.exposeInMainWorld('humanApi', {
  command: (c: HumanCommand) => ipcRenderer.send('human:command', c),
  onState: (listener: (s: HumanToolbarState) => void) => {
    ipcRenderer.on('human:state', (_e, s: HumanToolbarState) => listener(s));
  },
  onSessions: (listener: (s: { sessions: SessionView[]; viewing: string | null; follow: boolean }) => void) => {
    ipcRenderer.on('human:sessions', (_e, s: { sessions: SessionView[]; viewing: string | null; follow: boolean }) => listener(s));
  },
  onApprovals: (listener: (a: ApprovalView[]) => void) => {
    ipcRenderer.on('human:approvals', (_e, a: ApprovalView[]) => listener(a));
  },
  /** 앱 안 업데이트 상태(카드 20261123-update-notice) */
  onUpdate: (listener: (s: { state: string; version?: string; reason?: string }) => void) => {
    ipcRenderer.on('human:update', (_e, s: { state: string; version?: string; reason?: string }) => listener(s));
  },
  /** ⌘L·새 탭: 주소창에 커서(카드 20261125-tab-usability) */
  onFocusAddress: (listener: () => void) => {
    ipcRenderer.on('human:focusAddress', () => listener());
  },
  /** 북마크 목록(카드 20261125-bookmarks) */
  onBookmarks: (listener: (nodes: unknown[]) => void) => {
    ipcRenderer.on('human:bookmarks', (_e, nodes: unknown[]) => listener(nodes));
  },
  /** 북마크 이름 칸(카드 20261127-bookmark-folders) */
  onBookmarkPrompt: (listener: (p: unknown) => void) => {
    ipcRenderer.on('human:bookmarkPrompt', (_e, p: unknown) => listener(p));
  },
  /** 잠시 보일 알림(카드 20261125-bookmark-file) */
  onToast: (listener: (text: string) => void) => {
    ipcRenderer.on('human:toast', (_e, text: string) => listener(text));
  },
  /** 찾기 막대(카드 20261128-find-zoom F1·F2) */
  onFind: (listener: (f: FindView) => void) => {
    ipcRenderer.on('human:find', (_e, f: FindView) => listener(f));
  },
  onZoomNotice: (listener: (percent: number) => void) => {
    ipcRenderer.on('human:zoomNotice', (_e, percent: number) => listener(percent));
  },
  /** 내 탭 자리 화면(카드 20261128-ext-hiding E1). null이면 닫힘 */
  onScreen: (listener: (name: ScreenName | null) => void) => {
    ipcRenderer.on('human:screen', (_e, name: ScreenName | null) => listener(name));
  },
  /** 확장 목록(카드 20261128-ext-hiding E2·E3) */
  onExtensions: (listener: (rows: ExtensionView[]) => void) => {
    ipcRenderer.on('human:extensions', (_e, rows: ExtensionView[]) => listener(rows));
  },
  /** 지금 화면 모드(카드 20261123-theme-mode) */
  onTheme: (listener: (mode: string) => void) => {
    ipcRenderer.on('human:theme', (_e, mode: string) => listener(mode));
  },
});
