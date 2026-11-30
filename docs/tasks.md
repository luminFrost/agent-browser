# Tasks: agent-browser
spec: docs/spec.md · 작업 하나 = 리뷰 가능한 크기, 커밋 하나 · ADR: docs/adr/

확인 명령(T1 이후): `npm test` (Vitest 단위 + Playwright E2E), `npm run lint` (ESLint + tsc --noEmit), `npm run build`

| # | 작업 | 파일 | 인수 사례 (spec R#) | 확인 명령 | 상태 |
|---|---|---|---|---|---|
| T0 | 스파이크: 남은 확인 필요 3건을 작게 시험한다. ① 내부 CDP 포트 우회 막기(ADR-0001 전제) ② 경로에 비밀값이 붙은 URL을 chrome-devtools-mcp·Playwright가 받는지 ③ 에이전트 창의 최상위 POST·다운로드를 요청 전에 붙잡고 창을 구분할 수 있는지. 결과는 ADR로 남긴다. 코드는 `spike/`에 두고 남기지 않는다 | `spike/**`(커밋 안 함), `docs/adr/0002~` | R3·R4·R10·R12·R13의 가능 여부 | 스파이크 출력 | [x] 모두 가능 (ADR-0002·0003) |
| T1 | 뼈대: package.json, tsconfig, ESLint, Vitest, Playwright, Electron 실행. `.aif/config.yaml` commands 채우기 | `package.json`, `tsconfig.json`, `eslint.config.*`, `vitest.config.*`, `playwright.config.*`, `src/launcher/index.ts`, `src/browser/main.ts` | (구조 커밋) | `npm test`, `npm run lint`, `npm run build` | [x] |
| T2 | 사람 창: 주소창·탭·뒤로/앞으로/새로고침, 로딩 표시와 오류 페이지, 권한 요청 기본 거부 | `src/browser/humanWindow.ts`, `src/browser/renderer/human/**` | R1(앱 실행 → 사람 창 1개) | `npm test` | [x] |
| T3 | 제어 서버: 토큰 파일(0600), `POST /sessions`, 127.0.0.1 바인딩, 토큰 없음/틀림 → 401. 세션 생성 시 에이전트 창 1개 생성 | `src/launcher/control/**`, `src/launcher/config.ts` | R1(세션 → 창 1개), R3(앞부분), R10(토큰·바인딩) | `npm test` | [x] |
| T4 | 세션 CDP 엔드포인트: 세션별 포트 + 비밀 경로, `/json/version`·`/json/list`·WebSocket 중계(ADR-0001 프록시) | `src/launcher/cdp/sessionEndpoint.ts`, `src/launcher/cdp/relay.ts` | R3, R10(없는 세션·비밀 경로 없음 → 거부) | `npm test` | [x] |
| T5 | 탭 격리 필터: 목록·`Target.getTargets`·`setDiscoverTargets` 이벤트 거르기, 남의 targetId attach 거부, `createTarget`·팝업이 세션 창에 생기게 | `src/launcher/cdp/filter.ts` | R5, R6 | `npm test` | [x] |
| T6 | 공유 상태 보호: 브라우저 전체에 영향을 주는 명령 차단 목록 | `src/launcher/cdp/filter.ts` | R7 | `npm test` | [x] |
| T7 | 기존 도구 호환 E2E: chrome-devtools-mcp navigate·snapshot, Playwright `connectOverCDP` 열기·클릭 | `tests/e2e/compat.spec.ts` | R4 | `npm test` | [x] |
| T8 | 로그인 공유: 로컬 테스트 서버 로그인 → 세션 탭에서 로그인 상태, 재시작 후 유지 | `tests/fixtures/server.ts`, `tests/e2e/login.spec.ts` | R2 | `npm test` | [x] |
| T9 | 동시 세션: A·B 동시 navigate | `tests/e2e/concurrency.spec.ts` | R8 | `npm test` | [x] |
| T10 | 종료: 멈추기·창 닫기 → 연결 끊김, browserUrl 응답 없음, B는 유지 | `src/launcher/sessions.ts`, `src/browser/sessionWindows.ts` | R9 | `npm test` | [x] |
| T11 | 지켜보기: 사람 창의 세션 목록·탭 URL·멈추기 버튼, 빈 상태 문구, 상태별 스크린샷 | `src/browser/renderer/human/sessions*` | R11 | `npm test` + 스크린샷 | [x] |
| T12 | 폼 제출 관문: 에이전트 창의 최상위 POST를 붙잡고 사람 창에 허용/거부, 거부 시 차단 오류 페이지, GET은 묻지 않음 | `src/browser/gate/**` | R12 | `npm test` | [x] |
| T13 | 다운로드 관문: 에이전트 창의 다운로드 허용/거부, 사람 창 다운로드는 묻지 않음 | `src/browser/gate/**` | R13 | `npm test` | [x] |

T0 결과에 따라 T4·T12·T13의 방식이 바뀔 수 있다. 완료 기준을 지킬 수 없다고 나오면 진행하지 않고 spec 수정·ADR·재승인을 거친다.

## 20261115-cleanup-five (정본 `docs/spec-cleanup-five.md`)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| K1 | 브라우저 인자 이름 공유 상수로(구조 커밋) | `src/shared/constants.ts`, `src/launcher/app.ts`, `src/browser/main.ts` | C3 | `npm run lint`, grep | [x] |
| K2 | launcher.log 1MB 넘으면 .1로 교체 | `src/app/logRotate.ts`(+test), `src/app/entry.ts` | C2 | `npx vitest run src/app/logRotate.test.ts` | [x] |
| K3 | 준비 전 실패 때 대기 타이머 정리 | `src/launcher/app.ts`, `tests/e2e/*` | C4 | `npm test` | [x] |
| K4 | 끄는 중 다시 열기 + 잘못된 설정 테스트 보강 | `src/app/entry.ts`, `src/launcher/cli.ts`, `tests/dist/packaged.spec.ts` | C1, C5 | `npm run test:dist` | [x] |

## 20261115-start-fixes (정본 `docs/spec-start-fixes.md`)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| F1 | 시작 판단을 Electron 없는 모듈로 떼어 냄(구조 커밋, 동작 그대로) | `src/app/startDecision.ts`(+test), `src/app/entry.ts` | (기반) | `npx vitest run src/app/startDecision.test.ts`, `npm run lint` | [x] |
| F2 | 기록 교체 실패해도 시작 | `src/app/logRotate.ts`(+test) | D4 | `npx vitest run src/app/logRotate.test.ts` | [x] |
| F3 | 꺼지는 순간 다시 열기(자물쇠 사라짐·ESRCH) | `src/app/startDecision.ts`(+test), `src/app/entry.ts` | D1 | `npx vitest run src/app/startDecision.test.ts` | [x] |
| F4 | 신호 받음 표시로 고정 대기 없앰 | `src/app/launcherLock.ts`, `src/launcher/cli.ts`, `src/app/startDecision.ts`(+test), `tests/dist/packaged.spec.ts` | D2 | 단위 + `npm run test:dist` | [x] |
| F5 | 15초 실패 알림(오류 창 + 기록 + 종료 코드 1) | `src/app/startDecision.ts`(+test), `src/app/entry.ts` | D3 | `npx vitest run src/app/startDecision.test.ts` | [x] |

## 20261115-claude-attach (정본 `docs/spec-claude-attach.md`)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| G1 | 세션 닫기 API(`DELETE /sessions/<id>`)와 붙잡기(`POST /sessions?hold=1`: 연결이 끊기면 세션을 닫음) | `src/launcher/control/server.ts`(+test), `src/launcher/app.ts` | A4, A3(다) | `npx vitest run src/launcher/control`, `npm test` | [x] |
| G2 | 붙이기 명령: 앱 찾기·켜기(15초), 붙잡은 세션, 함께 넣은 chrome-devtools-mcp 띄우기, 끝날 때 닫기 | `src/attach/attach.ts`(+test), `src/attach/cli.ts` | A1, A3, A5, A7 | `npx vitest run src/attach` | [x] |
| G3 | 앱에 묶기(chrome-devtools-mcp를 dependencies로, `Contents/Resources/agent-browser-mcp`) + 묶은 앱 E2E | `package.json`, `resources/agent-browser-mcp`, `tests/dist/packaged.spec.ts` | A1, A2, A3, A5, A6 | `npm run test:dist` | [x] |
| G4 | 사용 안내 | `README.md` | A8 | 원문 확인 | [x] |

## 20261115-company-setup (정본 `docs/spec-company-setup.md`)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| H1 | 붙이기 명령이 initialize 응답에 agent-browser 사용 안내를 덧붙임 | `src/attach/attach.ts`(+test), `src/attach/cli.ts`, `tests/e2e/attach.spec.ts`, `tests/e2e/mcpClient.ts` | B5 | `npx vitest run src/attach`, `npm test` | [x] |
| H2 | 설치 스크립트(빌드·dmg 경로, 사전 확인) | `scripts/install-mac.sh`, `scripts/install-mac.test.ts` | B2, B3, B4 | `npx vitest run scripts` | [x] |
| H3 | Claude용 설치 문서·CLAUDE.md 한 줄·README·Release 절차 | `docs/setup.md`, `CLAUDE.md`, `README.md` | B1, B6, B7 | 원문 확인 | [x] |
| H4 | 올리면 안 될 것 | `.gitignore` | B8 | `git check-ignore`, `git grep` | [x] |

## 20261119-embedded-sessions (정본 `docs/spec-embedded-sessions.md`)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| I1 | 실패하는 E2E: 창 하나·세션 보기·잠김·숨김 동작·종료·빈 상태 + 기존 "에이전트 창" 기대를 새 동작으로 갱신 | `tests/e2e/embedded.spec.ts`(새), `tests/e2e/control.spec.ts`, `tests/e2e/termination.spec.ts`, `tests/e2e/attach.spec.ts`, `tests/e2e/helpers.ts` | E1~E7 | `npm run build && npx playwright test tests/e2e/embedded.spec.ts` | [x] |
| I2 | 세션 탭을 사람 창 안에 둔다(별도 창 없음), 보기 대상 전환, 보이지 않는 세션도 그려지게 활성 탭을 창 구석에 비켜 두기 | `src/browser/tabStrip.ts`, `src/browser/agentSession.ts`(agentWindow.ts 대체), `src/browser/humanWindow.ts`, `src/browser/main.ts`, `src/shared/ipc.ts`, `src/shared/tabState.ts`, `src/launcher/app.ts`(listSessions), 사람 창 렌더러·preload | E1~E7 | `npm test` | [x] |
| I3 | 안내 문구·문서·결정 기록 | `src/attach/attach.ts`(+test), `README.md`, `docs/setup.md`, `docs/spec.md`(R1·R9·R11 가리킴), `docs/adr/0009-sessions-in-human-window.md`, `tests/dist/packaged.spec.ts`(창 수 기대) | E8 | `npx vitest run src/attach`, 원문 확인 | [x] |

## 20261128-ext-hiding (정본 `docs/spec-ext-hiding.md`, L)
E1~E3·H1·H3는 aa5d72e·342d112·4913b9d에서 끝남(검증 2회 PASS). 아래는 재설계(2026-11-29 승인).
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| X1 | 실패 E2E 먼저: H2b(모르는·사라진·지난 프로세스 id → Chromium 문구), H4(확장이 자기 탭을 chrome-extension://로 옮김 → 다시 붙는 모든 길 막힘), H5(all_frames 콘텐츠 스크립트 + 웹 OOPIF, Runtime 끈 채 지난 id), H6(끊고 다시 붙은 뒤 다른 사이트). 시험 고정물에 all_frames·이동 신호 추가. 확인 필요 1·2(런처·에이전트 함께 autoAttach, 감시가 먼저 문맥을 받음)도 같은 시험에서 본다 | `tests/e2e/extensionHiding.spec.ts`, `tests/fixtures/extension/**`, `tests/fixtures/server.ts` | H2b·H4·H5·H6 (FAIL을 봄) | `npm run build && npx playwright test tests/e2e/extensionHiding.spec.ts` | [x] |
| X2 | 문맥 기록을 "대상마다 런처 감시 세션 하나"로(단위 먼저): 에이전트 세션 출처 기록 없앰, 아는 확장 → 확장 문구 / 그 밖 → `Cannot find context with specified id`, 감시가 자식 대상(OOPIF·worker)에도 붙음(autoAttach, waitForDebuggerOnStart 끔), release 순서 | `src/launcher/cdp/contexts.ts`(+test), `router.ts`(+test), `connection.ts`, `types.ts` | H2a·H2b·H5·H6 | `npx vitest run src/launcher/cdp`, 위 E2E | [x] |
| X3 | 확장 출처 대상 막기: attach·autoAttach 흉내·attachedToTarget·/devtools/page·json/list·getTargets·getTargetInfo·discover(targetInfoChanged → targetDestroyed) | `router.ts`, `connection.ts`, `endpoint.ts`(+test) | H4 | 위 E2E, 단위 | [x] |
| X4 | 이벤트 더 거르기와 멈춤: Network·Page frame* 이벤트의 확장 주소(F3), 확장 프레임만 있는 Debugger.paused(F6) | `contexts.ts`(+test), `router.ts` | F3·F6 | 단위 + E2E | [x] |
| X5 | 실제 도구: chrome-devtools-mcp로 확장 켠 채 이동 중 wait_for·take_snapshot 성공 | `tests/e2e/extensionHiding.spec.ts` | H7 | E2E | [x] |
| X6 | 화면·시작 후속: Esc·✕ 닫기 E2E(F1), 행 상태·조작 줄 세우기(F2), 따라 보기 중 화면 유지(F4), 런처 ready가 확장 읽기를 기다리지 않음(F5), 화면 문구(F7) | `src/browser/extensions.ts`(+test), `main.ts`, `humanWindow.ts`, `renderer/human/**`, `tests/e2e/extensions.spec.ts` | F1·F2·F4·F5·F7 | 단위 + E2E | [x] (F1은 시험만 더함: 이 Mac에서 UI가 이미 포커스를 받는다) |
| X7 | 기록: ADR-0012 승인(새 방식), 설계 문서 사본(SD·FS 16장 4절·API 5·6장), README, spec.md 범위 줄, progress | `docs/adr/0012-*.md`, `.aif/tasks/20261128-ext-hiding/ab-docs/*`, `README.md`, `docs/spec.md` | R1′ | 파일 대조, `npm run lint`, `npm test` | [x] |

## 20261129-ext-unload (정본 `docs/spec-ext-unload.md`, M)
| # | 작업 | 바꿀 파일 | 인수 사례 | 확인 명령 | 완료 |
|---|---|---|---|---|---|
| D1 | 세션 동안 확장 내리기(실패 시험 먼저): ExtensionManager suspend·resume, 세션 만들기 전 내리기·실패면 거부, 마지막 세션 뒤 다시 읽기, 알림·카드 | `src/browser/extensions.ts`(+test), `main.ts`, `shared/tabState.ts`, `renderer/human/human.ts`, `tests/e2e/extensionUnload.spec.ts` | U1~U6 | 단위 + `extensionUnload.spec` | [x] |
| D2 | CDP 숨김 거르기 지우기(감시 세션·문맥 기록·이벤트 거르기), 승인된 시험 지우기·고치기. 확장 주소 대상 막기는 남김 | `src/launcher/cdp/contexts.ts`(삭제), `router.ts`, `connection.ts`, 시험 | U7·U8 | `npm test` | [x] (드러난 경합 고침: 따라 보기가 막 만든 탭의 빈 주소→about:blank를 이동으로 봄) |
| D3 | 기록: ADR-0012 결정 3·4, README, spec.md, 설계 문서 사본 | 문서 | U10 | 대조 | [x] (확장 화면 안내 문구도 새 방식으로) |
| D4 | 후속(Minor, 사람이 정함): 검증 3회차 m1~m9 — 동기 예외 때 creatingSessions 누수, resume 실패가 enabled를 끔, 실제로 뺀 뒤 예외 때 카드 어긋남, 내려 둔 동안 같은 id 두 줄, 알림이 취소 확인보다 먼저, 닫힘 전 다시 읽기, 낡은 시험 제목, 설계 문서 사본 다른 곳의 옛 문장, 기록·카드 시험 공백 | `src/browser/main.ts`, `extensions.ts`, 시험, 설계 문서 사본 | — | — | [x] 20261129-ext-unload-followups(`docs/spec-ext-unload-followups.md`) |
| D5 | 후속(20261129-ext-unload-followups 검증 4회차): 같은 확장 두 폴더가 모두 읽히면 카드는 먼저 폴더·실제는 나중 폴더(세션 밖 add도 같음, Electron 실제 동작 확인 필요) · 2초 넘게 안 없어지는 탭 · 끝나기 직전 닫은 탭은 기다리지 않음 · 켤 때 잠깐 실패가 꺼짐으로 저장(loadAll) · id 없는 꺼진 줄과 같은 사본 두 줄 · 꺼진 카드 "다시 읽기" 무반응 · tabsGone 연결 시험 · 묶은 앱에 시험용 분기 · `agent.ready` 중 닫힌 세션 알림 · API 진단 상태 목록에 suspended | `src/browser/extensions.ts`, `main.ts`, `agentSession.ts`, 시험, 설계 문서 사본 | — | — | [ ] 후속 |
| D6 | 흔들리는 E2E 원인 조사(I-028): endpoint R3·R10, bookmarks B2, follow F1·F2, embedded E3 — 전체 실행에서만 가끔 실패, 앱 시작 "사람 창 UI" 기다림·OS 포커스와 관련 | `tests/e2e/helpers.ts`, 해당 spec | — | 전체 `npm test` 여러 번 | [ ] |

## 가벼운 경로 작업 (정본은 카드 `.aif/tasks/<ID>/card.md`, 기록은 `docs/aif/tasks/`)
| 작업 | 내용 | PR | 상태 |
|---|---|---|---|
| 20261119-release-ci | GitHub Actions(macOS arm64)가 dmg를 만들어 Release에 올린다. README 빠른 시작을 dmg 설치로 | #2~#5 | 머지, v0.2.0·v0.2.1 |
| 20261120-follow-agents | 따라 보기(기본 켬): 에이전트가 움직이면 그 세션을 보인다 | #6 | 머지 |
| 20261120-session-labels | 세션 이름: 프로젝트 폴더 이름 자동, `AGENT_BROWSER_LABEL`, 패널 ✎ | #11 | 머지 |
| 20261122-human-ui-guard | 사람 창 UI가 다른 페이지가 되거나 새 창을 열지 않게, 명령은 UI 파일 프레임에서만 | #12 | 머지, v0.2.2 |
| 20261122-pr-ci | PR마다 Linux(lint·build·E2E)와 macOS(lint·단위) | #13 | 머지, v0.2.2 |
| 20261122-approval-attention | 승인 요청 알림·Dock 배지·Dock 튀기기, 10분 뒤 자동 거부 | #14 | 머지, v0.2.2 |
| 20261122-release-v022 | v0.2.2, 회사 PC 확인표 | #15 | 머지, v0.2.2 |
| 20261122-followups-1115 | 11/15 후속 7건 | #15 | 머지, v0.2.2 |
| 20261122-agent-input-lock | 에이전트 탭에 사람 마우스·키가 닿지 않게(보는 중, 구석 1px), endpoint R3 간헐 실패 | #16 | 머지, v0.2.2 |
| 20261122-start-signal | 앱이 다 뜨기 전에 끄면 브라우저가 남는 결함 | #17 | 머지, v0.2.2 |
| 20261123-qa-followups | 프로젝트 산출물 5단계 QA 후속: 이름 입력 한도, 승인 대기 화면 지키기, bringToFront로 고른 탭 보이기, 차단 탭 제목, 앱 메뉴, package main, npm test가 E2E까지, --log-blocked 시험, v0.2.3 확인표 | #21 | 머지, v0.2.3 |
| 20261123-theme-mode | Chrome처럼 화면 모드(기기·밝게·어둡게, 기본 기기), 어두운 모드 대비(UI-F7) | #24 | 머지, Release 전 |
| 20261123-update-notice | 앱 안 업데이트 알림·한 번 눌러 업데이트(ADR-0010), v0.2.4 | #27 | 머지, v0.2.4 |
| 20261123-theme-toolbar | 테마 선택을 주소창 줄 버튼으로(시스템 설정·라이트·다크), v0.2.5 | #28 | 머지, v0.2.5(이 Mac 앱 안 업데이트로 확인) |
| 20261123-update-check-now | 메뉴 "업데이트 확인…", 자동 묻기 1시간, v0.2.6 | #29 | 머지, v0.2.6(이 Mac에서 업데이트 확인) |
| 20261125-tab-usability | 탭·글자·+ 버튼·주소창 크기, Chrome 탭 단축키, v0.2.7 | #30 | 머지, v0.2.7(이 Mac에서 확인) |
| 20261125-bookmarks | 북마크(별표·⌘D, 막대, 메뉴), v0.2.8 · v0.2.9에서 Chrome 가져오기 뺌(사람 결정) | #31 #32 | 머지, v0.2.8(이 Mac 확인) |
| 20261125-bookmark-file | 북마크 HTML 파일 가져오기·내보내기, v0.2.9 | #33 #34 | 머지, v0.2.9(이 Mac 내보내기 확인) |
| 20261127-bookmark-folders | 북마크 아이콘·폴더·마우스 올림, 테마 버튼 셀렉트 → 메뉴, v0.2.10 | #35 | 머지, v0.2.10 |
| 20261127-page-devtools | 2차 v0.3: 개발자도구(보는 세션 탭 포함)·오른쪽 클릭 메뉴, ADR-0011 | — | 진행 |
| 20261128-find-zoom | 2차 v0.3: 페이지 안 찾기·확대·축소(CSS, zoom.json), v0.3.0 | — | 진행 |
