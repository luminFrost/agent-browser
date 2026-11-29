# 검증 보고: 직접 만든 확장과 확장 숨김 재설계 (20261128-ext-hiding, L·엄격) — 3회차(재설계 1회차)
날짜: 2026-11-29 · 판정 커밋: `69631bb` · 검증자: spec reviewer(aif:reviewer) 1, 코드 리뷰(agent-skills:code-reviewer) 1 — 둘 다 수행 과정을 보지 않음 · 정본 `docs/spec-ext-hiding.md`
결과: **FAIL** (`gate verify fail` 3번째 — 자동 수정 한도 2를 넘어 멈춤, 사람 결정 필요)

## 확인 명령 (69631bb에서 새로 실행, 이 Mac)
- `npm run build` → 0 · `npm run lint` → 0
- `npm test` → 종료 0: 단위 33파일 380/380, E2E 168/168 (4.1분)

## 기준별 판정
| 기준 | 판정 | 증거 |
|---|---|---|
| E1 | PASS | `humanWindow.ts` openScreen/closeScreen, extensions.spec "E1" 통과(69631bb 실행) |
| E2 | PASS | `main.ts` loadAll → 사람 창, `extensions.ts` allowFileAccess:false, extensions.spec "E2" 통과 |
| E3 | PASS | `extensions.ts` readExtensionList·오류 카드, extensions.test·extensions.spec "E3" 통과 |
| H1 | PASS | `contexts.ts` filterContextEvent, extensionHiding.spec "H1"(확장이 실제로 돈 것 먼저 확인) 통과 |
| H3 | PASS | policy 허용 목록·isAgentNavigable, extensionHiding.spec "H3" 통과. 제어 API에 확장 경로 없음은 코드 대조 |
| H2a | PASS | `contexts.ts` checkContextUse, `connection.ts` refuse, extensionHiding.spec "H2" 9가지 시도 통과 |
| H2b | PASS | `connection.ts` refuseLikeChromium, extensionHiding.spec "H2b"가 원본 Chromium 답과 7가지 대조 통과 |
| H4 | 확인 못 함(부분) | 탭 경로는 "H4" 통과. 확장 iframe 경로는 E2E "H2-확장 iframe"이 iframe 대상이 실제로 생겼는지 보지 않아 헛돌 수 있음(에이전트 탭의 will-frame-navigate가 먼저 막을 수 있음). 단위 시험만 확실 |
| H5 | 확인 못 함(부분) | 웹 OOPIF는 "H5" 통과(지난 id 재현 → 막힘). 기준의 "worker 페이지 문맥은 그대로"는 시험 없음 |
| H6 | PASS | 감시 세션만 기록(`router.ts` watchSession), "H6" 통과 |
| H7 | PASS | "H7" chrome-devtools-mcp wait_for·take_snapshot 통과, 확장 문구 거부 0건 |
| F1 | PASS | extensions.spec "F1"(UI 포커스·Esc·✕) 69631bb에서 통과. 코드 변경 없음(UI가 이미 포커스를 받음) |
| F2 | **FAIL** | 단위 시험만 있고 spec 확인 방법의 E2E가 없음. 켜진 확장과 같은 id·다른 경로는 기존 항목을 빼지 않아 실제 Electron에서 B 경로 코드가 돌 수 있음(확인 안 됨) |
| F3 | PASS(기준) / Major 지적 | "F3" 통과, 변이 M5로 시험이 잡는 것 확인. 다만 거르기가 너무 넓다(아래 Major-1) |
| F4 | PASS | `humanWindow.ts` mayFollow, extensions.spec "F4" 통과, 변이 M8로 확인 |
| F5 | **FAIL** | 기준 "ready가 확장 읽기를 기다리지 않는다"인데 구현은 최대 3초 기다림(`EXTENSION_START_WAIT_MS`). 3초를 넘기면 E2 순서가 깨지는 절충이 ADR에 없음. E2E 없음. **기준 두 문장이 서로 부딪힘(사람 결정 필요)** |
| F6 | PASS | `router.ts` Debugger.resume, "F6"(타이머가 도는지) 통과, 변이 M6로 확인 |
| F7 | 사람 확인 | 문구는 기준과 맞음(`index.html` .ext-warn). 문구 판정은 사람 몫 |
| R1′ | **FAIL** | ADR-0012 "결과" 절(38행)에 "OOPIF·worker 대상은 런처가 따로 붙지 않는다"가 남아 재설계와 반대. F5 3초 결정이 ADR에 없음. README·spec.md·설계 문서 사본은 맞음 |

## 검증자 지적 (이번 변경 안, Major → FAIL로 다룸)
| # | 지적 | 위치 | 출처 |
|---|---|---|---|
| Major-1 | 확장 주소 거르기가 이벤트 전체 글자 검색이라 웹 이벤트도 버림: 주소 쿼리에 `chrome-extension://`이 든 `Page.frameNavigated`(goto 시간 초과), 문구에 든 `javascriptDialogOpening`(대화상자 모름 → 멈춤), 같은 경우의 `Fetch.requestPaused`는 런처가 대신 이어 보내 에이전트의 가로채기를 건너뜀 | `contexts.ts` mentionsExtension, `router.ts` Fetch 이어 보내기 | 둘 다 |
| Major-2 | 주 프레임이 확장 주소로 *가기 시작*만 해도 세션을 빼앗고 에이전트에게 detachedFromTarget을 보내지 않음. 웹 페이지가 `location.href='chrome-extension://…'`만 해도(실제 이동은 막혀도) 도구의 Page가 영영 "이 연결의 세션이 아니다"가 됨 | `router.ts` frameStartedNavigating 처리, revokeSessions | 코드 리뷰(probe로 재현) |
| Major-3 | attach 사이에 확장 주소가 돼 withheld로 뗀 세션을 뒤이은 attach 응답이 다시 소유자로 정함 → 에이전트는 성공과 죽은 sessionId를 받고 기록이 남음 | `router.ts` onResponse | 코드 리뷰(probe로 재현) |
| 시험 빈틈 | F2·F5 E2E 없음, H5 worker 없음, 확장 iframe E2E 헛돌 가능 | 위 표 | reviewer |

## 후속 (Minor, 이번 FAIL 아님 — 고칠지는 사람이 정함)
| # | 지적 | 출처 |
|---|---|---|
| m1 | createIsolatedWorld 응답이 프로세스 교체 뒤에 오면 새 프로세스의 같은 id를 허용(좁은 경합). Cleared 세대 번호로 막기 | 둘 다 |
| m2 | 프로세스 교체 순간 객체 id(isolate가 바뀜)로 확장 세계에 닿는 좁은 틈. 객체 id의 isolate 앞부분 대조 | 코드 리뷰 |
| m3 | Cleared에서 hiddenIds를 바로 비워 늦게 온 확장 문맥 이벤트가 샐 수 있음 | 코드 리뷰 |
| m4 | 공유 자식(같은 출처 탭 둘의 worker 등) 감시가 먼저 붙은 탭과 함께 사라짐 | 코드 리뷰 |
| m5 | dropWatch가 자기 세션 것인지 보지 않고 지움, watchChildren 정리 누락(오래 사는 탭에서 쌓임) | 코드 리뷰 |
| m6 | 감시 시작 실패를 삼켜 그 탭의 문맥 명령이 영구 거부, 기록 없음 | 코드 리뷰 |
| m7 | 자식 감시가 에이전트보다 늦으면 정상 문맥이 잠깐 "Cannot find context"(재시도로 넘어감) | 코드 리뷰 |
| m8 | 문맥 없는 명령은 탭이 확장 주소로 커밋된 직후 틈에 확장 기본 문맥에서 돌 수 있음(지금 발동 길 없음) | reviewer |
| m9 | 에이전트 main world의 postMessage·externally_connectable로 확장 배경을 거치는 길은 막지 않음 → ADR에 남는 위험으로 적기 | 코드 리뷰 |
| m10 | 대상 모르는 세션 이벤트마다 새 기록 만들기·JSON 변환 2번(성능) | 코드 리뷰 |
| — | `Target.autoAttachRelated`가 페이지 세션에서 targetId 검사 없이 허용(이번 변경 밖) | reviewer |

## 테스트 품질 (핵심 로직, 도구 없음 → 일부러 깨뜨려 봄, 69631bb, 전부 되돌림)
| 변이 | 잡은 시험 |
|---|---|
| M1 모르는 문맥을 보임으로 | contexts.test, E2E H2b·H5 |
| M2 Cleared에 지금 문맥 안 비움 | contexts.test, E2E |
| M3 자식 감시 안 붙임 | E2E H5 |
| M4 attach에 확장 대상 검사 없음 | E2E H4 |
| M5 그 밖 이벤트 확장 주소 안 거름 | router.test, E2E F3·H4 |
| M6 확장 멈춤 resume 안 함 | router.test, E2E F6 |
| M7 확장 문구 대신 모름 문구 | contexts.test, E2E H2·H5 |
| M8 화면 연 동안도 따라 보기 | extensions E2E F4 |
| M9 확장 조작 줄 안 세움 | extensions.test |
9/9 잡힘. (검증자 둘이 작업 트리에서 본 `current.clear()` 삭제는 이 M2 변이가 돌던 중이었다. 되돌렸고 판정 커밋에는 없다.)

## 사람 확인 항목
- F7 안내 문구(확장 화면·README)가 읽기에 맞는가
- macOS에서 실제 확장 폴더 추가(확인표 0.4.0, 마지막 작업)
- 앱 변형 "상태별 스크린샷": 바뀐 화면은 문구뿐이라 이번에는 남기지 않음(확인 못 함)

## 멈춘 이유와 결정할 것
- 이 작업의 `gate verify fail`이 3번째(M 2회 + 이번)라 자동 수정 한도(2)를 넘었다. 이번 FAIL의 H2 계열(H2a·H2b)은 PASS로 바뀌었다.
- 원인 분류: 구현 빈틈(Major-1~3, F2), 시험 빈틈(F2·F5 E2E, H5 worker, 확장 iframe), 문서(R1′), **기준 문제(F5: "기다리지 않는다"와 "사람 탭 전에 읽는다"가 서로 부딪힘)**
