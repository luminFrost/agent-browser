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
