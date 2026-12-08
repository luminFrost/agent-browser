export interface TabView {
  id: number;
  title: string;
  /** 주소창에 보일 주소. 오류 페이지라면 실패한 주소 */
  url: string;
  loading: boolean;
  /** 페이지가 알린 사이트 아이콘 주소(있을 때). 북마크가 이 아이콘을 받아 남긴다 */
  favicon?: string;
}

export interface TabStripState {
  tabs: TabView[];
  activeId: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
}

export type HumanCommand =
  | { cmd: 'navigate'; input: string }
  | { cmd: 'back' }
  | { cmd: 'forward' }
  | { cmd: 'reload' }
  /** 로딩 멈추기(작업 20261202-shortcuts K2) */
  | { cmd: 'stop' }
  | { cmd: 'newTab' }
  | { cmd: 'activate'; id: number }
  | { cmd: 'close'; id: number }
  | { cmd: 'stopSession'; sessionId: string }
  /** 쉬는 세션 모두 잠재우기(작업 20261203-session-sleep S6) */
  | { cmd: 'sleepIdle' }
  /** 왼쪽 영역에 볼 대상: 세션 id 또는 null(내 탭) */
  | { cmd: 'view'; sessionId: string | null }
  /** 사람에게 보인 요청 id들(마우스는 누르기 시작한 순간, 키보드는 누른 순간)에 답한다. key는 그 카드의 묶음 열쇠(작업 20261208-approval-group) */
  | { cmd: 'decide'; ids: string[]; allow: boolean; key?: string }
  /** 사람 창 UI의 화면 크기가 바뀌었다. 창 내용 높이는 resize 이벤트 없이 바뀔 수 있다(Linux 메뉴 막대) */
  | { cmd: 'relayout' }
  /** 에이전트 따라 보기를 켜거나 끈다(카드 20261120-follow-agents) */
  | { cmd: 'follow'; on: boolean }
  /** 세션 이름을 바꾼다(카드 20261120-session-labels). 빈 이름이면 바꾸지 않는다 */
  | { cmd: 'rename'; sessionId: string; label: string }
  /** 화면 모드를 바꾼다(카드 20261123-theme-mode). 모르는 값이면 무시한다 */
  | { cmd: 'theme'; mode: string }
  /** 앱 안 업데이트: 새 버전을 받아 바꿔 깔고 앱을 다시 켠다(카드 20261123-update-notice) */
  | { cmd: 'update' }
  /** 북마크(카드 20261125-bookmarks): 지금 페이지 북마크·지우기(별표) */
  | { cmd: 'toggleBookmark' }
  /** 북마크를 연다. newTab이면 새 탭(⌘클릭·가운데 클릭) */
  | { cmd: 'openBookmark'; id: string; newTab: boolean }
  /** 북마크 막대의 폴더를 눌렀거나(context false) 항목·빈 곳(id null)을 오른쪽 클릭했다. x·y는 창 안 좌표 */
  | { cmd: 'bookmarkPopup'; id: string | null; x: number; y: number; context: boolean }
  /** 북마크·폴더를 폴더로(null이면 북마크 막대로) 옮긴다(카드 20261127-bookmark-folders G2) */
  | { cmd: 'bookmarkMove'; id: string; folderId: string | null }
  /** 이름을 바꾼다 */
  | { cmd: 'bookmarkRename'; id: string; title: string }
  /** 새 폴더 */
  | { cmd: 'bookmarkNewFolder'; title: string }
  /** 테마 버튼을 눌렀다: 그 아래 메뉴(G4). x·y는 창 안 좌표 */
  | { cmd: 'themeMenu'; x: number; y: number }
  /**
   * 페이지 안 찾기(카드 20261128-find-zoom F1). 글자가 바뀌면 새로 찾고, next면 같은 글자로 다음(forward false면 이전).
   * 빈 글자면 강조를 지운다. 세션을 보는 중이면 무시한다
   */
  | { cmd: 'find'; text: string; forward: boolean; next: boolean }
  /** 찾기 막대를 닫았다(Esc·✕): 강조를 지운다 */
  | { cmd: 'findClose' }
  /** 돋보기·재설정: 지금 사이트를 100%로(카드 20261128-find-zoom Z1) */
  | { cmd: 'zoomReset' }
  /** 사이트 권한 띠에 답했다(작업 20261203-site-permissions P2) */
  | { cmd: 'permissionAnswer'; id: number; allow: boolean }
  /** 사내 인증 띠: 로그인(아이디·비밀번호)·취소(작업 20261204-http-auth A1) */
  | { cmd: 'authLogin'; id: number; username: string; password: string }
  | { cmd: 'authCancel'; id: number };

/** 찾기 막대에 보일 것. open false면 닫는다, focus면 칸에 커서(이미 열려 있으면 글자 모두 선택) */
export type FindView = { open: false } | { open: true; focus?: boolean; active?: number; matches?: number };

/** 사람 창 머리(탭 막대·주소창)에 보일 상태. viewing이 있으면 그 세션의 탭을 보는 중이다(읽기 전용) */
export interface HumanToolbarState extends TabStripState {
  viewing: string | null;
  /** 보는 세션의 이름(없으면 키만 보인다) */
  viewingLabel?: string;
  /** 지금 내 탭의 배율(%). 세션을 보는 중이거나 기억하지 않는 주소면 100(카드 20261128-find-zoom Z1) */
  zoom: number;
  /** 지금 내 탭이 묻는 사이트 권한(띠). 없거나 세션을 보는 중이면 없다(작업 20261203-site-permissions P2) */
  permission?: { id: number; host: string; text: string };
  /** 지금 내 탭이 묻는 아이디·비밀번호(띠). 권한 띠와 함께 기다리면 먼저 온 하나만 보인다(작업 20261204-http-auth) */
  auth?: { id: number; host: string; shownHost: string; text: string; proxy: boolean; insecure: boolean; warning?: string };
  /** 마지막 활성 탭 전환을 사람이 했는가(탭 누름·단축키). 페이지가 탭을 닫아 바뀐 것은 아니다(작업 20261204-http-auth 표 13) */
  tabSwitchByHuman?: boolean;
}

/** 지켜보기 패널에 보이는 세션 하나(R11) */
export interface SessionView {
  sessionId: string;
  /** 세션 이름(카드 20261120-session-labels). 없으면 키만 보인다 */
  label?: string;
  tabs: TabView[];
  activeId: number | null;
  /** 잠든 세션: 탭이 없고 에이전트가 다시 접속하면 깨어난다(작업 20261203-session-sleep) */
  asleep?: boolean;
  /** 마지막 에이전트 활동 시각(ms). 아직 모르면 없다 */
  lastActivity?: number;
}
