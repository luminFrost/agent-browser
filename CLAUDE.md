# 이 프로젝트
- 목적: 개발
- 구분: 남길 것
- 정본: docs/spec.md (결정 docs/adr/. 작업 기록은 공개하지 않고 이 PC의 docs에만 둔다)
- 설치·등록은 `docs/setup.md`, 설치 뒤 확인은 `docs/company-pc-check.md`를 따른다.

# 확인 명령
- 전체: `npm test` / E2E만: `npm run test:e2e` / 타입·린트: `npm run lint`
- 하나만: `npx vitest run <파일>`, `npm run build && npx playwright test <파일> -g <이름>`
- 묶기: `npm run dist`, 묶은 앱 확인: `npm run test:dist`(실제 창이 뜬다)
- macOS는 모두 통과해야 한다. Linux에서는 macOS 전용 단위(설치 스크립트 등)만 실패해도 된다.

# 규칙
- 원본 CDP는 런처만 쥔다. TCP 디버그 포트와 `_electron.launch`를 쓰지 않는다(ADR-0002).
- E2E는 `dist/`를 쓰므로 먼저 build한다.
- PR은 작업 단계와 상관없이 `.aif/overrides/deliver.md`의 차례로 올린다.

# 함정
- 런처가 브라우저를 띄울 때 `ELECTRON_RUN_AS_NODE`를 뺀다.
- 렌더러 `.ts`는 import 없이 `{ }`로 감싼다.
- 숨기거나 덮인 탭은 그려지지 않아 클릭·캡처가 멈춘다. 드러낸 1px을 덮지 않는다(ADR-0009).
- 사람 마우스와 CDP 마우스는 구별되지 않는다. 사람 입력 시험은 `simulateHumanInput`으로 한다.
- macOS는 거부된 위치 요청에 답이 없다. `permissions.query`로 확인한다.
- Linux에서 화면이 필요한 E2E는 `launch({ hidden: false })`로 띄운다.
