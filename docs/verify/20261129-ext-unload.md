# 검증 보고: 에이전트 세션 동안 확장 내리기 (20261129-ext-unload, M·엄격) — 1회차
날짜: 2026-11-29 · 판정 커밋: `5457550` · 검증자: reviewer 1, 코드 리뷰 1(수행 과정을 보지 않음)

## 확인 명령 (5457550, 이 Mac)
build 0 · lint 0 · `npm test` 종료 0: 단위 32파일 358/358, E2E 168/168

| 기준 | 판정 | 증거 |
|---|---|---|
| U1 | PASS | main.ts suspend → createAgentSession 순서, E2E extensionUnload "U1" 통과(위 실행) |
| U2 | PASS | resumeExtensionsIfIdle(세션 0·만드는 중 0), E2E "U2·U3" 통과 |
| U3 | **FAIL(시험)** | 알림 시험이 `hidden` 속성 변화만 봐 두 번째 알림을 못 잡음(reviewer Major) |
| U4 | PASS | extensions.ts hold, 단위 "U4"·E2E "U4" 통과 |
| U5 | PASS | 같은 줄에서 loadAll 뒤 suspend, 단위·E2E "U5" 통과 |
| U6 | PASS | 실패면 오류·알림·console.error, 단위·E2E "U6" 통과 |
| U7 | PASS(기록 보강 필요) | 막기 코드·router 단위 시험, E2E H3·H4(바뀜)·H2-확장 iframe 통과. H4·H2-확장 iframe을 고친 사람 승인이 spec에 없음(reviewer Major) |
| U8 | PASS | contexts.ts 없음, 참조 없음(두 검증자 grep), compat·compatExtended·attach E2E 통과 |
| U9 | PASS | extensions.spec E1~E3·F1·F2·F4·F5, follow.spec 통과 |
| U10 | **FAIL** | README.md:125에 "확장은 에이전트 탭을 포함한 모든 탭에서 돈다"가 남아 새 문장과 모순 |

## Major (이번 변경 안)
- 코드 리뷰: suspend가 앞선 느린 읽기·resume 뒤에서 30초(런처 응답 제한)를 넘기면 런처는 실패로 거두고 closeSession을 보내지만 브라우저에는 아직 세션이 없어 무시되고, 그 뒤 세션이 만들어져 유령 세션이 남고 확장이 계속 내려진 채 남음
- reviewer: U3 알림 시험 결함, H4·H2-확장 iframe 시험 변경의 승인 기록 없음

## 후속 (Minor)
같은 id 다른 폴더를 내려 둔 동안 더하면 두 줄(hold가 id를 모름) · resume 때 읽기 실패가 enabled를 꺼 저장될 수 있음 · 일부만 내린 뒤 실패 되돌리기 시험 없음 · createAgentSession 동기 예외 때 creatingSessions 누수 · 확장 id·chrome.storage 유지 시험 없음 · ADR-0012 결정 3의 "E2E로 고정"·SD 8장 행·extensions.ts 주석이 낡음 · U1 시험이 "첫 탭 전"과 "이동 전"을 구별 못 함

---

# 2회차 — FAIL
날짜: 2026-11-29 · 판정 커밋: `a13726f` · 검증자: 새 reviewer 1, 새 코드 리뷰 1

## 확인 명령 (a13726f, 이 Mac)
build 0 · lint 0 · `npm test` 종료 1: 단위 358/358, E2E 168/169. 실패 1건 `endpoint.spec` R3(앱 시작 때 "사람 창 UI" 기다림 시간 초과). 이번 작업은 endpoint 시험·코드를 바꾸지 않았고(`git diff 9f3c57e..a13726f`에 없음) 따로 5번 돌려 5/5 통과 → 흔들리는 시험, 이 작업 밖

| 기준 | 판정 | 증거 |
|---|---|---|
| U1~U9 | PASS | reviewer 코드·시험 대조 + 위 E2E 실행(U2-취소 포함 extensionUnload 6건, extensions·extensionHiding·compat·follow 통과) |
| U10 | **FAIL(2회 연속)** | README.md:171 "확장 숨김 … 거부된다", :192 "확장은 에이전트 탭에서도 돈다"가 새 방식과 반대. ADR-0012 "결과"가 지운 감시 세션을 아직 적음, 제목도 옛 방식 |

## Major (이번 변경 안)
- 코드 리뷰: suspend가 Electron에 실제로 읽힌 확장이 아니라 목록의 `loaded` 줄만 내린다. 끄기 때 `removeExtension` 예외가 삼켜지면 목록은 꺼짐인데 Electron에는 남아, suspend가 0을 돌려주고 세션이 만들어져 확장이 에이전트 탭에서 돈다(가짜 loader로 재현). Electron에 읽힌 목록(getAllExtensions)을 기준으로 내리고 비었는지 확인해야 함

## 후속 (Minor)
세션 중 같은 id 다른 폴더 두 줄 · resume 실패가 enabled를 꺼 저장 · suspend 되돌리기 실패 · createAgentSession 동기 예외 때 creatingSessions 남음 · closed 콜백 예외 때 resume 안 불림 · 앞선 loadExtension이 끝나지 않으면 세션 만들기가 막힘 · extensionHiding 시험이 늘 확장이 내려진 채 돌아 목록 막기는 단위 시험만 확인 · 세션 끝날 때 탭 닫힘 전 다시 읽기 시작

## 멈춘 이유
U10이 2회 연속 FAIL(규칙상 멈춤). 원인: 기록 문제(README·ADR의 옛 문장을 다 찾지 못함). 코드 Major 1건은 작은 수정

---

# 3회차 (사람 결정 "둘만 고치고 마지막 검증") — FAIL
날짜: 2026-11-29 · 판정 커밋: `59b8b28` · 검증자: 새 reviewer 1, 새 코드 리뷰 1

## 확인 명령 (59b8b28, 이 Mac)
build 0 · lint 0 · `npm test` 종료 1: 단위 360/360, E2E 168/169. 실패 1건 `bookmarks.spec` B2(앱 시작 때 "사람 창 UI" 기다림 시간 초과). 이번 작업은 bookmarks 시험·코드를 바꾸지 않았고 따로 5번 돌려 5/5 통과 → 흔들리는 시험, 이 작업 밖

| 기준 | 판정 | 증거 |
|---|---|---|
| U1~U9 | PASS | reviewer 시험·코드 대조 + 위 E2E 실행(extensionUnload 6건·extensions·extensionHiding·compat·follow 통과) |
| U10 | **FAIL(3회 연속)** | ADR-0012 "## 결정"의 결정 3(15~23행 "확장 문맥 숨김… 런처가 막는다")이 기록 표시 없이 현재형으로 남음. 상태 줄과 한 줄(19행)만 지웠다고 함. README·spec.md·설계 문서 사본의 정한 세 절은 맞음 |

## 코드 리뷰: Critical·Major 없음 (세션 중 확장이 에이전트 탭에서 도는 길 없음)

## 후속 (Minor)
| # | 지적 | 출처 |
|---|---|---|
| m1 | suspend 뒤 createAgentSession 등이 동기 예외를 내면 creatingSessions에 id가 남아 확장이 앱 재시작까지 내려진 채(try/finally) | 코드 리뷰 |
| m2 | resume 때 읽기 실패가 메모리의 enabled를 꺼 그 실행 동안 계속 내려진 채 | 코드 리뷰 |
| m3 | removeExtension이 실제로 뺀 뒤 예외를 내면 되돌리기가 다시 읽지 않아 카드는 "켜짐"인데 내려짐 | 코드 리뷰 |
| m4 | 내려 둔 동안 같은 id 다른 폴더를 더하면 두 줄(hold가 id를 모름) | 둘 다 |
| m5 | "내려 둡니다" 알림이 취소 확인보다 먼저 뜸, `human.toast`가 await 뒤 undefined일 수 있음 | 코드 리뷰 |
| m6 | 세션 닫힐 때 탭이 다 없어지기 전에 다시 읽기 시작(런처 범위는 이미 거둬짐, 위험 낮음) | 둘 다 |
| m7 | H7 제목 "확장이 켜진 채", router.test F3 흔적 시험이 실제와 맞지 않음 | reviewer |
| m8 | 설계 문서 사본의 다른 곳(SD P-14·8장, FS F-CP-10·D-9, API 6장)에 옛 숨김 문장 | reviewer(변경 밖) |
| m9 | U6 launcher.log 기록·U3 다시 읽은 뒤 카드 "켜짐"을 시험이 직접 보지 않음 | reviewer |

## 멈춘 이유
사람이 정한 마지막 회차가 FAIL, U10 3회 연속 FAIL. 원인: 기록 문제(ADR-0012 안의 옛 결정 3에 기록 표시가 없음). 코드·보안 경계 쪽 Critical·Major는 없음

---

# 최종 판정 — PASS (2026-11-29)
- 3회차 뒤 사람 결정 "표시 붙이고 내가 확인": ADR-0012 결정 3에 지움·기록 표시(커밋 `302325a`, 문서 한 줄, lint 0)
- U10: **PASS (사람 판정, 2026-11-29 — ADR-0012 15행을 보고 "U10 통과")**
- U1~U9: PASS(3회차 판정, 커밋 `59b8b28`: 단위 360/360, E2E 168/169 — 실패 1건은 이 작업 밖 흔들리는 bookmarks B2, 따로 5/5 통과)
- 코드 리뷰 Critical·Major 없음. 후속 Minor 9건은 `docs/tasks.md` D4
