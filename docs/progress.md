# Progress
갱신: 2026-12-01 · 작업: 20261201-recording(L) · 단계: 수행 끝 → 검증 대기
덮어쓴다. 기록이 아니라 현재 상태다.

## 지금 상태
- 정본 `docs/spec-recording.md`, 결정 `docs/adr/0012-tab-recording.md`, 작업 `docs/tasks.md` V1~V6 완료, 수행 쪽 기록 `docs/verify/20261201-recording.md`.
- 브랜치 feat/recording(푸시 안 함). 녹화 E2E 11/11(macOS), 단위 369/369, lint 0. 전체 E2E 실패 1은 기존 흔들림(follow F1·F2).

## 다음 할 일
1. 새 세션에서 `/aif:verify`: 완료 기준 R1~R7 독립 판정, 상태별 화면(녹화 중 표시·저장 알림·실패 알림), 묶은 앱(`npm run dist`)에서 ⇧⌘R 때 macOS 권한 창이 뜨지 않는지(Q2), R7은 Linux CI.
2. 그 뒤 `/aif:deliver`(PR).

## 막힌 것 · 결정 필요
- 없음. 후속 후보는 수행 쪽 기록의 "후속".
