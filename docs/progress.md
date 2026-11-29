# Progress
갱신: 2026-11-29 · 작업 20261128-ext-hiding (규모 L, 검증 엄격) · 단계: 검증 5회 FAIL → 사람 결정 "확장 내리기로 다시 기획"(새 /aif-plan 대기)
덮어쓴다. 기록이 아니라 현재 상태다.

## 지금 상태
- 배포: v0.3.0 Release. v0.3 닫기는 회사 PC 확인표 0.3.0의 13장을 기다린다.
- 브랜치 `feat/v04-extensions`(main `9e61722`에서, PR 없음). 정본 `docs/spec-ext-hiding.md`(승인 2026-11-29), 작업 목록 `docs/tasks.md` X1~X7 모두 끝
  - aa5d72e·342d112: 확장 읽기·화면(E1~E3, 검증 2회 PASS)
  - cd90cac: 재설계(X1~X3) — 대상마다 런처 감시 세션 하나(자식 대상까지), 확장 주소 대상 막기, 모르는 문맥은 원본 Chromium과 같은 오류
  - 9dd6ac4(X4 F3·F6), 37ffd7f(X5 H7), bb87749(X6 F1·F2·F4·F5·F7), 그 뒤 X7 기록(ADR-0012 승인, 설계 문서 사본, spec.md)
- 확인 명령(이 Mac, X7 커밋 전 작업 트리): `npm run lint` 0 · `npm test` 종료 0 — 단위 380/380, E2E 168/168
- 설계 문서 사본(`.aif/tasks/20261128-ext-hiding/ab-docs/` 01·02·04)에 "재설계" 단락과 변경 이력을 넣었다(SD v2.7·FS v2.6·API v2.4). **원본 설계 문서 저장소에 옮기는 것은 사람 몫**

## 수행 중 알게 된 것
- Electron 45의 `chrome.tabs.update({url})`는 성공으로 답하지만 탭을 옮기지 않는다(웹 주소도). 그래서 결함 A(자기 탭이 확장 주소가 됨)는 지금 알려진 발동 길이 없고 막기는 두 겹째. H4 시험은 런처가 원본 CDP로 탭을 옮겨 본다
- 자식 iframe 대상은 `Target.getTargets`에 나오지 않는다(attachedToTarget으로만)
- 런처(waitForDebuggerOnStart 끔)와 에이전트(켬)가 같은 자식에 함께 붙어도 에이전트의 runIfWaitingForDebugger로 풀린다(확인 필요 1·2 해소, H5)
- Playwright는 이동 뒤 지난 객체를 놓는다(`Runtime.releaseObject`) → 모르는 문맥이면 Chromium에 넘김(compatExtended에서 발견)
- 이 Mac에서는 compatExtended 2건도 통과(Linux에서 main도 실패하던 4건, RK-23과 다름). cli S2는 한 번 흔들림(다시 돌리면 통과)
- F1은 이 Mac에서 UI가 이미 포커스를 받아 코드 변경 없이 시험만 더했다. F3 E2E는 X3의 거르기가 들어간 뒤에 써서 실패를 보지 못했다(라우터 단위 시험이 같## 다음 할 일
- 사람 결정(2026-11-29): 확장 숨김(CDP 거르기)을 끝내고 "에이전트 세션이 붙어 있는 동안 확장을 내린다"로 다시 기획. 새 세션에서 `/aif-plan`
  - 남길 것: 확장 읽기·화면·목록(E1~E3, F2·F5·F1·F4·F7), 에이전트 쪽 길 없음(H3), 확장 주소 대상 막기(H4 부분)는 새 기획에서 남길지 정함
  - 정할 것(인터뷰): 언제 내리고 다시 읽나(세션 생김·끝남, 사람 탭에 이미 들어간 콘텐츠 스크립트 처리), 사람에게 어떻게 알리나, CDP 숨김 코드(contexts·감시 세션)를 지울지
  - 근거: `docs/verify/20261128-ext-hiding.md` 3~5회차(회차마다 새 틈: 설계 문제)
- 사람: 설계 문서 사본을 원본에 반영, 확인표 0.4.0에서 macOS 실제 확장

## 막힌 것 · 결정 필요
- 새 /aif-plan(사람)
