# Progress
갱신: 2026-11-29 · 작업 20261129-ext-unload (M·엄격) · 단계: 전달(브랜치 push, PR은 v0.4 마지막 작업에서)
덮어쓴다. 기록이 아니라 현재 상태다.

## 지금 상태
- 배포: v0.3.0 Release. v0.3 닫기는 회사 PC 확인표 0.3.0의 13장을 기다린다.
- 브랜치 `feat/v04-extensions`(main `9e61722`에서, PR 없음 — v0.4 마지막 작업에서 연다)
  - 직접 만든 확장 읽기·화면(E1~E3, F1·F2·F4·F5·F7) — 20261128-ext-hiding
  - **에이전트 세션이 붙어 있는 동안 확장을 내린다**(정본 `docs/spec-ext-unload.md`, ADR-0012 "바꿈"). CDP 숨김 거르기는 지웠다. 검증 `docs/verify/20261129-ext-unload.md` 최종 PASS(U10은 사람 판정)
  - 20261128-ext-hiding(CDP로 숨기기)은 검증 5회 FAIL로 닫고 이 방식으로 바꿨다(`docs/verify/20261128-ext-hiding.md`)
- 확인 명령(59b8b28, 이 Mac): build·lint 0, 단위 360/360, E2E 168/169(실패 1건 bookmarks B2는 이 작업 밖 흔들림, 따로 5/5 통과). 그 뒤는 문서만 바뀜
- 흔들리는 E2E(이 작업 밖, 앱 시작 때 "사람 창 UI" 기다림 시간 초과): endpoint R3, bookmarks B2, follow F1·F2 첫 확인

## 다음 할 일
- 후속 Minor 9건(`docs/tasks.md` D4) 가운데 고칠 것을 사람이 정한다(확장이 내려진 채 남는 드문 길 등)
- 설계 문서 사본(`.aif/tasks/20261128-ext-hiding/ab-docs/`)을 원본에 반영(사람)
- v0.4 다음 작업: 탭 복원·방문 기록·주소 후보, 마지막에 버전·확인표 0.4.0(macOS 실제 확장 폴더 확인 포함)

## 막힌 것 · 결정 필요
- 없음
