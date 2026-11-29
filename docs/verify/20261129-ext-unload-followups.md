# 검증 보고: 확장 내리기 후속 9건 (20261129-ext-unload-followups, M·엄격) — 1회차
날짜: 2026-11-29 · 판정 커밋: `9181bf1` · 검증자: reviewer 1, 코드 리뷰 1(수행 과정을 보지 않음)

## 확인 명령 (9181bf1, 이 Mac)
build 0 · lint 0 · `npm test` 종료 0: 단위 363/363, E2E 172/172

| 기준 | 판정 | 증거 |
|---|---|---|
| C1 | PASS | main.ts createAgentSession try/catch, E2E "C1" 통과 |
| C2 | **FAIL** | resume 길은 고쳤지만 사람의 "다시 읽기" 실패는 `fail`이 enabled를 꺼 저장함(코드 리뷰 Major, 재현) |
| C3 | **FAIL** | 되돌리기 읽기가 실패하면 enabled가 꺼져 다음 조작 때 저장됨(코드 리뷰 Major, 재현) |
| C4 | **FAIL** | 남는 줄이 꺼짐·오류이면 지운 줄의 확장이 Electron에 남아 카드 "꺼짐"인데 돎(두 검증자 Major, 재현) |
| C5 | **FAIL** | 거둔 세션은 고쳤지만 "내려 둡니다" 알림이 탭 묶음 만들기(실패할 수 있음)보다 앞에 있음(두 검증자) |
| C6 | **FAIL** | 닫히는 중인 세션을 기록하지 않아, 늦게 닫히는 A와 빨리 닫히는 B가 있으면 A 탭이 살아 있을 때 다시 읽음(코드 리뷰 Major) |
| T1 | PASS | 제목만 바뀌고 본문 그대로(reviewer 1ef73ed 대조) |
| T2 | PASS | E2E "U2·U3" 카드 "켜짐", "T2" 런처 기록 통과 |
| D1 | PASS | 설계 문서 사본 다섯 곳 "바꿈 11-29" 표시(reviewer 대조) |

## 후속 (Minor)
만들다 만 탭 묶음 정리(createAgentSession 안 예외) · 탭 없어짐 2초 상한 넘으면 기록 없음 · 시작 때 loadAll은 같은 id 두 줄을 합치지 않음 · C6 E2E 표본이 비결정적 · C1 시험은 createAgentSession 앞에서만 주입 · 같은 id를 다른 폴더로 다시 읽으면 Electron이 쥔 경로와 카드 경로가 다를 수 있음(세션 밖 add도 같음)
