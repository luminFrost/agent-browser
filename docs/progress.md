# Progress
갱신: 2026-12-01 · 작업: 20261201-recording(L) · 단계: 수행 중
덮어쓴다. 기록이 아니라 현재 상태다.

## 지금 상태
- 정본 `docs/spec-recording.md`, 결정 `docs/adr/0012-tab-recording.md`, 작업 목록 `docs/tasks.md` V1~V6.
- 커밋됨: 스파이크·결정 문서(5ac5a68), stampedName 구조 변경(bd2ff8f), V1·V2 녹화 상태·파일(63d7df4, 단위 19), V3 메뉴(e542730).
- 커밋 안 됨(작업 폴더에 있음, lint·build 통과): V4 E2E `tests/e2e/recording.spec.ts`·`tests/e2e/mp4.ts`·시험 페이지 `/rec`, V5 연결 `src/browser/recorder.ts`·`preload/recorder.ts`·`renderer/recorder/*`·main.ts·humanWindow.ts·사람 창 UI(빨간 표시·경과·탭 빨간 점, 어두운 모드 #f28b82)·ipc `menuItem`.
- E2E R1은 통과(6.2초). R2~R6은 아직 돌리지 않았다.

## 다음 할 일
1. `npm run build && npx playwright test tests/e2e/recording.spec.ts` 로 R2~R6을 돌려 고친다. 통과하면 V4·V5를 커밋하고 tasks.md에 체크한다.
2. `npm test`(macOS 전체), 자체 검사(.aif/overrides/work.md: /code-review, 깨뜨려 보기 표, 기준 표 다시 읽기).
3. V6: README·docs/spec.md 범위 가리킴, 상태별 화면(녹화 중·저장 알림·실패 알림), 묶은 앱에서 macOS 권한 창 없이 녹화되는지(Q2, `npm run test:dist`).
4. `aif task gate work pass` → 새 세션에서 `/aif:verify`.

## 막힌 것 · 결정 필요
- 없음. (R4 무음 트랙, R7 Linux는 MP4 불가 알림 — 사람 결정 반영됨)
