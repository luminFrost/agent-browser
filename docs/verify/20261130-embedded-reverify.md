# 검증: 20261130-embedded-reverify (1회차, 커밋 5b00670)
검증자: reviewer(새 서브에이전트, 쓰기 도구 없어 보고를 그대로 옮김) + `/code-review`(487541f..5b00670)

## 실행한 명령 (reviewer)
- `npm run lint` 0 · `npm test` 0(단위 372/372, E2E 177/177) · 관련 E2E 10개 파일 74 통과 · `npx playwright test -c playwright.realkeys.config.ts` 4/4(권한 오류 없음)
- 저장소 밖 스크래치 시험 RV-E6·RV-K4·RV-E3bg 통과

## 기준별 판정
| # | 판정 | 근거 |
|---|---|---|
| E1 | PASS | `tests/e2e/embedded.spec.ts:40-45` listWindows `[{kind:'human'}]`·sessionIds [A,B]·패널 DOM [A,B] |
| E2 | PASS | `embedded.spec.ts:47-86`, `:115-120`, V3 2번 |
| E3 잠금·분리 | PASS | `embedded.spec.ts:88-121`, `inputLock.spec.ts` A1·A2·A3·A6 |
| E3 포커스(ADR-0009 3-1) | PASS(직접 확인) | E2E `embedded.spec.ts:160-235`, K1·K2. 창이 앞에 없을 때 경로는 RV-E3bg: Finder 앞 → bringToFront → `{"off":1,"wf":false,"frontIsApp":false}`, 돌아와 실제 `zz` → `{"addr":"zz","agent":""}` |
| E4 | PASS | `embedded.spec.ts:237-272`, `compat.spec.ts:16`, `compatExtended.spec.ts:32-46` |
| E5 | PASS | 전체 통과(isolation R5·R6, formGate R12, downloadGate:56) |
| E6 | PASS(패널은 직접 확인) | `termination.spec.ts:42-59`, `attach.spec.ts:71-80`, RV-E6(패널 DOM에서 A 빠짐, "에이전트 세션 없음") |
| E7 | PASS | `embedded.spec.ts:274-287`, V3 1·3번 |
| E8 | PASS | `src/attach/guideDocs.test.ts:9-15`, `src/attach/attach.test.ts:101` |
| V1 | PASS | E1~E8 |
| V2 | **FAIL(Major)** | 아래 Major 1·2 |
| V3 | PASS(Minor) | 4상태 있음. CDP 앱 화면 캡처는 기준에 맞음 |
| V4 | 해당 없음 | src 변경 없음 |

## 이번 변경 안의 문제
**Major**
1. (reviewer) 창이 앞에 없을 때 미뤘다 돌리는 경로를 커밋된 시험이 macOS에서 돌리지 않는다: `embedded.spec.ts:227-233`은 `if (!before)`라 macOS(시작 때 앞에 있음)에서 건너뛰고, K3는 bringToFront가 없어 세션 탭이 포커스를 받지 않으며(RV-K4 offscreenFocusCount 0) 돌아온 뒤 키 입력도 보지 않는다
2. (code-review) K1·K2의 `agentGrabsFocus`가 세션 탭이 실제로 포커스를 받았는지 단언하지 않는다(고정 800ms 기다림 뒤 입력칸이 없으면 오류가 삼켜지고 헛통과)

**Minor(같이 고침)**
- (code-review) 문서의 실제 키 명령에 build가 없다(옛 dist로 시험) · spec 표가 V2 뒤 문단으로 끊김 · 옛 권한 이름("손쉬운 사용")이 config·spec에 남음 · `typeKeys`가 모든 오류를 권한 문제로 안내, 문자열 이스케이프 없음 · `embedded.spec.ts` 머리 주석의 E1 위치 · 고정 sleep
- (reviewer) realkeys 명령이 증거 스크린샷을 덮어씀 · V3 1·4번(내 탭)에 왼쪽 탭 사진 없음

**후속(고치지 않음, 사람이 정함)**
- E6 패널 DOM 단언이 커밋된 시험에 없음(reviewer 직접 확인으로 PASS) · 페이지 WebSocket 주소 만들기 중복(helper로)

## 1회차 뒤 고침 (수행 쪽 기록, 2회차 검증자가 다시 판정한다)
- K1·K2: 세션 탭이 실제로 포커스를 받았는지(`offscreenFocusCount` 늘어남)와 돌아온 포커스(`focusedSession` null)를 기다려 단언, 고정 sleep을 조건 기다림으로
- K4 새로: 다른 앱(Finder)이 앞 → 세션이 bringToFront로 포커스를 가져감 → 앱 창이 앞으로 오지 않음(frontPid, windowFocused false) → 사람이 앱으로 돌아와 실제 키 `qq` → 주소창에 들어가고 세션 탭엔 없음
- 일부러 깨뜨린 결과(`src/browser/humanWindow.ts`, 매번 되돌림):
  - 변이1 되돌림 끔(`restoreFocus()` 지움) → K1·K2 실패("포커스가 사람 쪽으로 돌아옴" 기다림 실패), K3·K4 통과
  - 변이2 미루기 끔(창이 앞에 없어도 바로 focus) → 4개 모두 통과
  - 변이3 돌아왔을 때 미룬 되돌림 안 함(`win.on('focus')` 지움) → 4개 모두 통과
  - 뜻: 이 Mac(macOS 27.2.1)에서는 다른 앱이 앞에 있는 동안 세션 탭이 포커스 이벤트를 받아도 실제 키 입력을 가져가지 못하고(변이1에서도 K4의 `qq`가 주소창으로 감), `webContents.focus()`가 창을 앞으로 끌어오지도 않았다. 미루기 장치가 막는 위험(ADR-0009 3-1, Linux에서 재현)은 이 Mac에서 사람에게 보이지 않아, 그 장치의 고장은 macOS 실제 키 시험으로 잡을 수 없다. 사람에게 보이는 약속(끌어오지 않음, 돌아와 친 키는 사람 쪽)은 K4가 본다
- `npm run test:realkeys`(build 포함) 추가, 상태별 화면은 `npm run screens:embedded`로만 증거 폴더에 쓰고 기본은 test-results(덮어쓰기 막음), 내 탭 상태 1·4에 왼쪽 탭 사진 더함
- 문서: spec 표 끊김 고침, 권한 이름을 "기기 제어 및 데이터 접근(macOS 26까지 손쉬운 사용)"으로 통일, `embedded.spec.ts` 머리 주석의 E1 위치, CLAUDE.md 명령
- 확인: `npm run lint` 0, `npm test` 0(단위 372/372, E2E 177/177), `npm run test:realkeys` 4/4

# 검증 2회차 (커밋 40a2521)
검증자: 새 reviewer + 새 `/code-review`(487541f..40a2521). 앞 회차 판정은 넘기지 않음

## 실행한 명령 (reviewer)
- `npm run lint` 0 · `npm test` 0(단위 372/372, E2E 177/177) · `npm run test:realkeys` 4/4(권한 오류 없음) · screens.spec 1/1(test-results에, 증거 폴더 그대로) · 끝에 `git status` 깨끗

## 기준별 판정
| # | 판정 | 근거 |
|---|---|---|
| E1 | PASS | `embedded.spec.ts:40` |
| E2 | PASS | `embedded.spec.ts:47`, `:71` |
| E3 | PASS | `:88`, `:123`, 포커스 `:160`·`:183`·`:202`·`:222`, `inputLock.spec.ts:32`·`:54`, K1~K4 |
| E4 | PASS | `embedded.spec.ts:237`, `attach.spec.ts:42` |
| E5 | PASS | 전체 통과 |
| E6 | PASS | `termination.spec.ts:42`, `watch.spec.ts:36`, `attach.spec.ts:71`, `embedded.spec.ts:145` |
| E7 | PASS | `embedded.spec.ts:274`, 화면 1·3 |
| E8 | PASS | `src/attach/guideDocs.test.ts`, `src/attach/attach.test.ts:101` |
| V1 | PASS | 위 |
| V2 | **FAIL(Major, 1회차와 같은 항목)** | 아래 |
| V3 | PASS | 7장, 4상태 |
| V4 | 해당 없음 | src 변경 없음 |

## Major (1회차에 이어 두 번째)
- 창이 앞에 없을 때 미뤘다 돌리는 코드(`src/browser/humanWindow.ts:216` 미루기, `:241` 돌아왔을 때 되돌림)가 망가져도 잡는 시험이 macOS에 없다. 복사본에서 미루기를 빼도(1.5초 더 기다린 뒤 frontPid를 보는 판 포함), 되돌림을 아예 빼도 K4는 통과. 이 Mac에서는 `webContents.focus()`가 창을 OS 앞으로 끌어오지 않고, 앱이 앞으로 오면 OS가 포커스를 창 UI로 돌려준다. ADR-0009 3-1의 근거 문장("macOS에서 창까지 앞으로 끌어온다")이 이 Mac에서 재현되지 않았다
- code-review의 "창 활성화가 늦게 와서 못 잡았을 수 있다"는 reviewer의 1.5초 기다림 판으로 아니라고 확인됨

## Minor (후속)
- K1~K4의 "세션 탭엔 안 들어간다"는 입력 막기(`agentSession.ts:73`) 때문에 늘 참 — 판별은 사람 쪽 값이 한다
- E6 붙이기 명령 끝남의 패널 DOM 단언 없음(세션 목록으로 봄) · `embedded.spec.ts:233` `if (!before)`
- (code-review) 한글 입력기가 켜져 있으면 `keystroke "abc"`가 한글로 들어갈 수 있음 · 권한 오류 판별의 'not allowed'가 넓음 · K1의 CDP focus가 `humanFocus`를 바꾸지 않을 수 있음 · screens의 고정 600ms·2번 왼쪽 탭 로딩 기다림 없음 · 1·4번 왼쪽 탭 사진이 같은 바이트(왼쪽에 실제로 보이는지는 창 UI 사진과 `shownTab`이 증명) · 페이지 연결 주소 중복

## 멈춤 (같은 항목 2회 연속 FAIL)
원인 분류: **설계·정보 문제**. 지키려는 위험이 이 Mac(macOS 27.2.1)에서는 사람에게 일어나지 않아 실제 키 시험으로는 그 코드의 고장을 볼 수 없다. 사람 결정을 받는다

## 2회차 뒤 고침 (사람 결정 "시험용 스위치로 지키기", 수행 쪽 기록 — 3회차 검증자가 다시 판정)
- 시험 먼저: `embedded.spec.ts` "E3: 창이 앞에 없으면 … 미뤘다가 … 되돌린다" — 스위치가 없을 때 실패("브라우저가 testWindowFocus에 30000ms 안에 답하지 않았다")
- 구현: 시험용 명령 `testWindowFocus`(`AGENT_BROWSER_TEST_FOCUS_OVERRIDE=1`일 때만, 아니면 오류로 거절) — 사람 창의 "앞에 있음" 값을 정해 두고, true로 바꾸면 실제 `win` focus 처리 길을 그대로 탄다. 진단 값 `shownTab.restorePending` 추가. 사람이 쓰는 앱 동작은 바뀌지 않음
- 일부러 깨뜨린 결과(새 시험): 변이2 미루기 끔 → 실패(`restorePending` Expected true / Received false), 변이3 돌아왔을 때 되돌림 안 함 → 실패("돌아오면 미룬 되돌림을 한다" 기다림), 변이1 tabFocused 되돌림 끔 → 이 시험은 통과(배치 뒤 되돌림 길이 같은 일을 함), 변이1은 K1·K2가 잡음
- ADR-0009 3-1에 "이 Mac에서는 창 끌어오기가 재현되지 않음, 그래서 스위치로 지킨다" 기록
- 확인: `npm run lint` 0, `npm test` 0(단위 372/372, E2E 178/178), `npm run test:realkeys` 4/4

# 검증 3회차 (커밋 8d5b17f) — PASS
검증자: 새 reviewer + 새 `/code-review`(487541f..8d5b17f). 앞 회차 판정은 넘기지 않음

## 실행한 명령 (reviewer)
- `npm run lint` 0 · `npm test` 0(단위 372/372, E2E 178/178) · `npm run test:realkeys` 4/4 · 끝에 `git status` 깨끗

## 기준별 판정
| # | 판정 | 근거 |
|---|---|---|
| E1 | PASS | `embedded.spec.ts:43`, `control.spec.ts:24` |
| E2 | PASS | `embedded.spec.ts:50`, `:74` |
| E3 | PASS | `:91`, `:126`, 포커스 `:163`·`:186`·`:205`·`:225`·`:240`, 전체 E2E(입력 막기 포함) |
| E4 | PASS | `embedded.spec.ts:261`, `attach.spec` A1·A3, `compatExtended.spec.ts:46` |
| E5 | PASS | isolation·formGate(R12)·downloadGate(R13, `:56`)·sharedState 포함 전체 통과 |
| E6 | PASS | `termination.spec.ts:31`·`:42`·`:61`·`:75`, `attach.spec` A3 가·나·다(5초), `embedded.spec.ts:148` |
| E7 | PASS | `embedded.spec.ts:298`, 화면 1·3 |
| E8 | PASS | `src/attach/attach.test.ts:101`, `README.md:40,114,127,131`, `docs/setup.md:113,117-118` |
| V1 | PASS | E1~E8을 이번 실행 출력으로 |
| V2 | PASS | K1 `abc`·K2 `xyz`·K3/K4 frontPid 그대로·`qq`가 주소창. 미뤘다 돌림 `embedded.spec.ts:240`: 복사본에서 미루기 지움 → `restorePending` Received false로 실패, 돌아왔을 때 되돌림 지움 → "돌아오면 미룬 되돌림을 한다"로 실패. 스위치는 환경 변수 없이 "testWindowFocus는 시험 전용이다"로 거절(`main.ts:333`, 실행 m4), 제어 HTTP로 열려 있지 않음 |
| V3 | PASS | 증거 폴더 7장, 4상태 |
| V4 | PASS | src 변경은 시험용 장치(스위치·진단 값). 스위치를 쓰지 않으면 `win.isFocused()` 그대로. 고치기 전 실패(m1·m2)·고친 뒤 통과 대비 |

## 후속 (Minor, 게이트 아님 — 사람이 정함)
- 시험용 환경 변수가 같은 워커의 뒤 spec 파일에도 남음(`embedded.spec.ts:9`, 그 명령을 보내는 곳이 없어 영향 없음)
- 스위치를 "실제 값"으로 되돌리는 값이 없음(`ipc.ts:11`, 시험마다 앱을 새로 띄워 지금은 영향 없음)
- 미뤄 둔 동안 `focusedSession`은 돌아올 곳을 보이게 되어 있어 그 단언은 늘 참(판별은 `restorePending`과 돌아온 뒤 단언) · `restorePending`이 `needsRestore()`와 합쳐지지 않은 날값
- E6 "패널에서 사라짐"을 패널 화면이 아니라 세션 목록으로 봄
- 고정 기다림(300ms, screens 600ms)·페이지 연결 주소 만들기 3곳 중복·K3가 늦은 활성화를 기다리지 않음·한글 입력기 켜짐 때 `keystroke` 한글 입력 가능·권한 오류 판별의 'not allowed'가 넓음
