/** 런처 → 브라우저 main 명령 (fd 5의 Node ipc 채널, ADR-0002). rid는 응답을 짝짓는 요청 번호 */
export type LauncherCommand =
  | { type: 'quit' }
  | { type: 'listWindows' }
  /** 살아 있는 에이전트 세션 id(세션은 창이 아니라 사람 창 안의 탭 묶음이다, spec-embedded-sessions) */
  | { type: 'listSessions' }
  /** 사람 창 왼쪽 영역에 지금 보이는 탭(테스트·진단용) */
  | { type: 'shownTab' }
  /** label: 세션 이름(카드 20261120-session-labels). 없으면 이름 없음 */
  | { type: 'createSession'; sessionId: string; label?: string }
  | { type: 'newTab'; sessionId: string }
  | { type: 'navigateTab'; sessionId: string; targetId: string; url: string }
  | { type: 'closeTab'; sessionId: string; targetId: string }
  | { type: 'activateTab'; sessionId: string; targetId: string }
  | { type: 'closeSession'; sessionId: string }
  /** 에이전트의 CDP Input.* 명령을 보내기 전(on)과 응답을 받은 뒤(off). 그 사이에만 세션 탭의 마우스를 통과시킨다(카드 20261122-agent-input-lock) */
  | { type: 'agentInput'; sessionId: string; inputId: number; on: boolean }
  /** 사람 창을 앞으로 가져온다(묶은 앱을 다시 열 때, ADR-0008) */
  | { type: 'focus' }
  /** 승인 요청 알림 상태(시험·진단용, 카드 20261122-approval-attention) */
  | { type: 'attention' }
  /** 앱 메뉴 항목의 역할(시험·진단용, 카드 20261123-qa-followups Q5) */
  | { type: 'menu' }
  /** 화면 모드 상태(시험·진단용, 카드 20261123-theme-mode) */
  | { type: 'theme' }
  /** 시험용: 앱 메뉴 항목을 사람이 누른 것처럼 누른다(id가 있는 항목만, 카드 20261123-theme-mode) */
  | { type: 'clickMenu'; id: string }
  /** 시험용: 마지막으로 띄운 팝업 메뉴(북마크 막대·테마 버튼)에서 이름 경로로 항목을 누른다(카드 20261127-bookmark-folders) */
  | { type: 'clickPopup'; path: string[] }
  /** 앱 안 업데이트 상태(시험·진단용, 카드 20261123-update-notice) */
  | { type: 'update' }
  /** 시험용: 세션의 활성 탭에 사람 입력(OS 입력 경로: 마우스 누르기·떼기, 글자 하나)을 보낸다(카드 20261122-agent-input-lock) */
  | { type: 'simulateHumanInput'; sessionId: string; x: number; y: number; text: string }
  /** 개발자도구가 열린 탭과 창 UI에 열렸는지(시험·진단용, 카드 20261127-page-devtools) */
  | { type: 'pageTools' }
  /** 시험용: 지금 보이는 탭의 (x, y)를 사람이 오른쪽 클릭한 것처럼 보내고(OS 입력 경로) 뜬 메뉴를 돌려준다 */
  | { type: 'contextMenu'; x: number; y: number }
  /** 시험용: 클립보드 글자 */
  | { type: 'clipboard' }
  /** 시험용: 클립보드 그림 크기(없으면 0). clear면 먼저 비운다(작업 20261201-capture) */
  | { type: 'clipboardImage'; clear?: boolean }
  /** 찾기 상태(시험·진단용, 카드 20261128-find-zoom): 찾는 중인지, 이번 실행에서 찾기를 한 탭 종류 */
  | { type: 'findState' }
  /** 앱 메뉴 항목의 지금 이름(시험·진단용, 작업 20261201-recording: 녹화 시작/녹화 중지) */
  | { type: 'menuItem'; id: string }
  /** 시험용: 보이는 내 탭에 키 하나를 사람 입력 길(sendInputEvent)로 넣는다(작업 20261202-shortcuts K2) */
  | { type: 'humanKey'; key: string; target: 'tab' | 'ui' }
  /** 시험용: 사람이 끄는 길을 흉내 낸다. menu는 ⌘Q·메뉴 종료(app.quit), window는 창 닫기(K7) */
  | { type: 'humanQuit'; via: 'menu' | 'window' }
  /** 인쇄를 부른 탭 종류(시험·진단용, K5) */
  | { type: 'printState' }
  /** 종료 전 확인을 띄운 횟수와 마지막 문구(시험·진단용, K7) */
  | { type: 'quitPrompts' }
  /** 잠든 채 시작한 세션을 패널에 보인다(탭은 없다, 작업 20261203-session-sleep S1) */
  | { type: 'addSleepingSession'; sessionId: string; label?: string }
  /** 세션을 잠재운다: 잠재워도 되면(sleepGuard) 탭 묶음을 닫고 패널에 잠듦으로 남긴다(S3·S5). onlyCheck면 잠재우지 않고 막혔는지만 답한다 */
  | { type: 'sleepSession'; sessionId: string; onlyCheck?: boolean }
  /** 세션의 마지막 에이전트 활동 시각(ms). 패널에 보인다(S6) */
  | { type: 'sessionActivity'; sessionId: string; at: number }
  /** 세션의 실제 잠듦 상태(런처의 요청이 실패한 뒤 맞추려고 묻는다) */
  | { type: 'sessionState'; sessionId: string };

export type LauncherToBrowser = LauncherCommand & { rid?: number };

/** OS 창. 사람 창 말고는 없어야 한다(spec-embedded-sessions E1). other는 그 밖의 창이 생겼을 때 드러내려는 것 */
export type WindowInfo = { kind: 'human' | 'other' };
/** 창 내용 좌표의 사각형 */
export interface Rect { x: number; y: number; width: number; height: number }

/** 브라우저 main → 런처 알림·응답 */
export type BrowserReply =
  | { type: 'ready' }
  | { type: 'windows'; windows: WindowInfo[] }
  | { type: 'sessions'; sessionIds: string[] }
  /** view: 사람 탭을 보는 중이면 human, 세션을 보는 중이면 session(그 세션에 탭이 없으면 targetId 없음) */
  | { type: 'shownTab'; view: 'human' | 'session'; sessionId?: string; targetId?: string; exposed: Rect[]; content: { width: number; height: number }; focusedSession: string | null; focusedUi: boolean; windowFocused: boolean; offscreenFocusCount: number; windowFullScreen: boolean; htmlFullscreen?: number; viewBounds?: Rect; focusedContentsId?: number }
  /** badge: Dock 배지에 보인 승인 카드 수(같은 요청은 한 카드로 묶인다), notices: 띄운 승인 알림 수(새 카드마다·답한 뒤 남은 카드) */
  | { type: 'attention'; badge: number; notices: number; bounces: number; noticeFailures: number; /** 사람 창에 승인 카드 목록을 보낸 횟수 */ approvalUpdates: number }
  /** roles: 앱 메뉴 항목 역할(소문자) */
  | { type: 'menu'; roles: string[] }
  /** source: nativeTheme.themeSource, dark: 지금 어두운 색을 쓰는지, menuChecked: 메뉴 "보기 > 모양"에서 체크된 모드 */
  | { type: 'theme'; source: 'system' | 'light' | 'dark'; dark: boolean; menuChecked: string | null }
  /** state: none | latest | checkFailed | available | downloading | installing | failed (src/browser/update.ts UpdateState) */
  | { type: 'update'; state: string; version?: string; reason?: string }
  /** open: 개발자도구가 열린 탭(shown: 지금 보이는 탭인지), ui: 사람 창 UI에 열렸는지(늘 false여야 한다), frontends: 브라우저 안 개발자도구 화면(devtools://) 수 */
  | { type: 'pageTools'; open: { view: 'human' | 'session'; sessionId?: string; shown: boolean }[]; ui: boolean; frontends: number }
  /** 뜬 팝업 메뉴 항목(구분선은 label '-') */
  | { type: 'popup'; items: { label: string; enabled: boolean }[] }
  | { type: 'clipboard'; text: string }
  | { type: 'clipboardImage'; width: number; height: number }
  | { type: 'menuItem'; label: string; enabled: boolean }
  | { type: 'printState'; printed: ('human' | 'session')[] }
  | { type: 'quitPrompts'; count: number; text: string }
  /** sleepSession의 답: slept가 false면 잠재우지 않았다(reason: 보는 중·허용 대기·없는 세션) */
  | { type: 'sleepResult'; slept: boolean; reason?: string }
  | { type: 'sessionState'; state: 'awake' | 'asleep' | 'none' }
  /**
   * active: 찾는 탭이 있는지(닫으면 false), searched: findInPage를 부른 탭이 어느 묶음에 있는지(사람 탭 묶음이면 human,
   * 세션 묶음이면 session, 차례대로 같은 것은 한 번), cleared: 찾던 탭에 stopFindInPage('clearSelection')를 부른 횟수
   */
  | { type: 'findState'; active: boolean; searched: ('human' | 'session' | 'other')[]; cleared: number }
  | { type: 'sessionCreated'; sessionId: string; targetId: string }
  | { type: 'tabCreated'; targetId: string }
  | { type: 'done' }
  | { type: 'error'; message: string }
  // 아래는 요청 없이 오는 알림(rid 없음). 에이전트 탭의 소유권은 이것으로만 정한다(design.md)
  | { type: 'tabAdded'; sessionId: string; targetId: string }
  | { type: 'tabRemoved'; sessionId: string; targetId: string }
  | { type: 'sessionClosed'; sessionId: string }
  /** 사람이 지켜보기 패널에서 멈추기를 눌렀다(R11) */
  | { type: 'stopRequested'; sessionId: string }
  /** 사람이 패널에서 세션 이름을 바꿨다. 브라우저는 빈 이름이면 보내지 않는다(이름 지우기는 없다). label이 없으면 런처는 이름을 지운다 */
  | { type: 'sessionLabel'; sessionId: string; label?: string }
  /** 사람이 패널에서 "쉬는 세션 모두 잠재우기"를 눌렀다(S6) */
  | { type: 'sleepRequested' };

export type BrowserToLauncher = BrowserReply & { rid?: number };
