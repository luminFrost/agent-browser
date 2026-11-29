# Progress
갱신: 2026-11-29 · 작업 20261128-ext-hiding (규모 M → **L**) · 단계: 기획 다시(재설계)
덮어쓴다. 기록이 아니라 현재 상태다.

## 지금 상태
- 배포: v0.3.0 Release. v0.3 닫기는 회사 PC 확인표 0.3.0의 13장을 기다린다.
- 브랜치 `feat/v04-extensions`(main `9e61722`에서, PR 없음):
  - aa5d72e·342d112: 직접 만든 확장 읽기·화면(SCR-18). 검증 2회 모두 E1~E3 PASS
  - 4913b9d·d8af14c: 확장 실행 문맥 숨김(대상마다 문맥을 기록하는 방식). 검증 1·2회 모두 **H2 FAIL**
  - b5e6a0f·ad75f66: ADR-0012, spec 범위 줄, README(R1 PASS)
- 검증 보고: `.aif/tasks/20261128-ext-hiding/verify-1.md`, `verify-2.md`(저장소 밖 작업 폴더)
- 확인 명령(d8af14c): lint 0 · 단위 370 중 360(Linux 정상 10 실패) · E2E 159 중 155. 실패 4건(compatExtended 2·watch R11 2)은 **main에서도 같은 환경에서 실패** — 이 작업 밖, 원인 미확인

## 사람 결정 (2026-11-29, 검증 2회 연속 H2 FAIL 뒤 질문)
- "규모 L로 올려 설계 다시": 대상마다 문맥을 기록하는 방식을 다시 정한다(설계 문서·ADR부터)
- 거부 문구: 모르는·이미 사라진 문맥 id는 Chromium과 같은 `Cannot find context with specified id`로 답하고 `--log-blocked`에는 남긴다. 확장 문맥이라고 아는 id만 확장 문구 → **카드 H2 문구를 이대로 고친다**

## 재설계가 풀어야 할 것 (검증 2회차 남은 Major)
- A: 자기 탭이 `chrome-extension://`이 된 뒤 다시 붙기(attach·autoAttach·/devtools/page·json/list·getTargets에 주소 검사 없음)
- B: 감시 세션이 없는 웹 OOPIF·worker 대상의 지난 문맥 id(프로세스가 바뀌면 all_frames 콘텐츠 스크립트 문맥에 닿음)
- C: 끊긴 연결의 문맥 기록이 남음(release가 sessionTargets를 먼저 지움)
- D: 위 문구 결정
- 그 밖의 Minor·후속은 verify-1·2의 "후속" 표

## 다음 할 일
- 사람: `/aif-plan`(새 세션)으로 L 목표 문서를 만든다. 인터뷰에서 정할 것: 숨김 방식 후보(지금 방식 보강 / 대상 단위로 확장 출처면 통째로 막기 / 에이전트 세션 동안 확장 내리기), 완료 기준, 남길 시험
- 그 뒤 설계 문서(DOC-01·02·04)·ADR-0012 갱신 → /aif-work

## 막힌 것 · 결정 필요
- 위 L 기획(사람 /aif-plan)
