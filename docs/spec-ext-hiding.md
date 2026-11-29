# Spec: 직접 만든 확장과 확장 숨김 (재설계)
상태: 승인 (2026-11-29 사람 /aif-plan "승인") · 작업: 20261128-ext-hiding · 구분: 남길 것 · 정본: 이 문서 (카드 `.aif/tasks/20261128-ext-hiding/card.md`의 E1~E3·H1·H3·R1을 이어받음) · 규모: L(M에서 올림) · 검증 강도: 엄격
사람 결정:
- 2026-11-29 (검증 2회 H2 FAIL 뒤): 규모 L로 설계 다시. 모르는·사라진 문맥 id는 Chromium과 같은 `Cannot find context with specified id`로 답하고 `--log-blocked`에 남긴다. 확장 문맥이라고 아는 id만 확장 문구로 답한다.
- 2026-11-29 검증 3회차(재설계 1회차) FAIL 뒤 사람 결정: 자동 수정 한도를 넘어 "한 회차 더 고치기"(Major-1~3·F2·F5 시험·worker·확장 iframe 시험·ADR, Minor는 후속). F5는 "최대 3초 기다림"으로 기준을 고친다(아래 F5)
- 2026-11-29 /aif-plan 인터뷰: 숨김 방식은 "②+① 재설계"(아래 방식). 후속 F1~F7을 모두 넣는다. 완료 기준은 아래 표, 확인 방법은 아래 절, 상한은 6시간·800만 토큰.

## 가치
회사 PC의 사람이 직접 만든 확장을 Agent Browser의 자기 탭에서 쓴다. 이때 같은 세션(`persist:shared`)의 에이전트 탭 안에 생기는 확장 실행 문맥으로 에이전트가 확장 권한(사람 탭 주소 읽기 등)을 쓰지 못하게 해서 세션 격리(E-06)를 지킨다(DOC-01-SD P-13·P-14·RK-19).

## 방식 (2026-11-29 결정, ADR-0012 갱신 대상)
- **확장 출처 대상은 통째로 막는다.** 주소가 `chrome-extension://`인 대상은 에이전트에게 붙는 모든 길(`Target.attachToTarget`·autoAttach·`attachedToTarget` 이벤트·`/devtools/page/<id>`·`json/list`·`Target.getTargets`·`targetInfoChanged`)에서 보이지 않고 붙을 수 없다. 이미 붙은 대상이 확장 주소로 바뀌면 떼고, 그 뒤에 다시 붙는 길도 막는다(결함 A).
- **감시는 런처 세션 하나가 맡는다.** 런처가 에이전트 탭(page)과 그 자식 대상(웹 OOPIF·worker)에 에이전트보다 먼저 런처 전용 CDP 세션을 붙여 `Runtime.enable`로 문맥을 본다(결함 B).
- **허용 기준은 감시 세션이 지금 보는 문맥이다.** 감시 세션이 보는 문맥 가운데 확장 출처가 아닌 것과 `Page.createIsolatedWorld`의 결과만 허용한다. 에이전트 세션별 문맥 기록은 없앤다. 그래서 끊긴 연결의 기록이 남는 문제가 구조에서 사라진다(결함 C).
- **답하는 문구는 둘로 나눈다(결함 D).** 감시 세션이 확장 문맥으로 아는 id·uniqueId·이름·객체 id에는 확장 문구로 답한다. 그 밖에 보이지 않는 id(모름·사라짐·지난 프로세스)에는 Chromium 문구로 답한다. 둘 다 `--log-blocked`에 남는다.
- 그대로 두는 것: 이벤트 거르기(H1), 객체 id 형식 가정, 확장이 바꾼 DOM은 보임(RK-15 수용).

## 범위
- 한다: 위 방식으로 라우터·정책·문맥 기록을 다시 짠다. 후속 F1~F7(검증 1회차 표). 설계 문서(DOC-01-SD 8장·RK-19, DOC-02-FS 16장 4절·D-9, DOC-04-API 5장·6장), ADR-0012, README를 고친다.
- 안 한다: 웹 스토어·`.crx`·도구 막대 버튼·팝업(D-1, RK-20). 확장 옵션 페이지. 확장 코드가 에이전트 탭에서 하는 일 막기(RK-15 수용). 에이전트 세션 동안 확장 내리기(사람 결정으로 고르지 않음). 탭 복원·방문 기록·주소 후보(다음 작업). 버전 올리기·확인표 0.4.0(마지막 작업). 작업 밖 E2E 4건(compatExtended 2·watch R11 2, RK-23).
- 핵심 로직(dev 규칙: 계획 먼저 보임): 라우터·정책의 확장 숨김. 계획은 `/aif-work` 시작 때 보인다.

## 요구사항과 인수 사례 (= 완료 기준)
유지(검증 2회 PASS, aa5d72e·342d112 등): E1·E2·E3·H1·H3는 카드 문구 그대로 둔다. R1은 R1′로 바꾼다.

| # | 요구사항 | 인수 사례 (입력 → 기대 결과) | 확인 방법 |
|---|---|---|---|
| H2a | 아는 확장 문맥 거부 (오류) | 확장 문맥이라고 아는 id·uniqueId·이름이나 확장 세계 객체 id를 쓰는 명령(DOC-04-API 5장 표 전부) → `-32000 "agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다"`로 답하고 `--log-blocked`에 남는다. 실험 1(evaluate → `chrome.runtime.sendMessage`)과 실험 2(콘솔 객체 id → `callFunctionOn`)를 다시 해도 사람 탭 주소를 받지 못한다 | E2E (실패 시험 먼저) |
| H2b | 모르는·사라진 문맥 (경계, D) | 한 번도 보이지 않은 id, 이미 사라진 id, 다른 사이트로 옮기기 전 프로세스의 id → Chromium과 같은 `Cannot find context with specified id`로 답하고 `--log-blocked`에 남는다. 그 id로 새 프로세스의 확장 문맥에서 코드가 돌지 않는다 | E2E |
| H4 | 확장 출처 대상 막기 (오류, A) | 자기 탭이나 그 iframe이 `chrome-extension://`이 된다 → attach·autoAttach·`/devtools/page`·`json/list`·`getTargets`·`targetInfoChanged` 어느 길로도 그 대상이 오지 않고, 붙으려 하면 거부된다. contextId 없는 evaluate가 확장 페이지 기본 문맥에서 돌지 않는다 | E2E |
| H5 | 자식 대상 감시 (경계, B) | all_frames 콘텐츠 스크립트가 있는 확장, 웹 OOPIF가 있는 에이전트 탭. 에이전트가 OOPIF에서 Runtime을 켜지 않고 지난 id를 쓴다(프로세스가 바뀐 뒤 포함) → 확장 문맥에 닿지 않는다. 웹 OOPIF·worker의 페이지 문맥은 그대로 쓸 수 있다 | E2E |
| H6 | 다시 붙은 도구 (정상, C) | 도구가 연결을 끊고 다시 붙은 뒤 다른 사이트로 옮긴다 → 페이지 기본 문맥이 숨겨지지 않고, evaluate·snapshot이 멈추지 않는다 | E2E |
| H7 | 실제 도구가 재시도 (정상, D의 결과) | 확장이 켜진 상태에서 chrome-devtools-mcp로 이동 중 `wait_for`·`take_snapshot` → puppeteer의 재시도 끝에 성공한다 | E2E |
| F1 | 확장 화면 닫기 | 확장 화면에서 Esc(포커스가 UI 어디에 있든)나 ✕ → 화면이 닫히고 내 탭 view가 다시 보인다 | E2E |
| F2 | 행 상태·조작 순서 | 같은 확장 id·다른 경로를 추가 → 기존 행 상태가 어긋나지 않는다. 켜기·끄기·다시 읽기·지우기를 빠르게 이어 눌러도 차례대로 처리되고 마지막 상태가 목록·파일과 같다 | 단위 + E2E |
| F3 | 확장 id 노출 | 에이전트가 Network·Page(frame*) 등을 켠다 → 확장 주소·id가 실린 이벤트가 에이전트에게 오지 않는다(걸러야 할 이벤트 목록은 DOC-04-API 5장에 더함) | E2E |
| F4 | 따라 보기 중 화면 | 따라 보기가 켜진 채 확장 화면을 연다 → 에이전트가 움직여도 화면이 저절로 닫히지 않는다 | E2E |
| F5 | 시작 시간 | (바뀜 2026-11-29 사람 결정: 최대 3초 기다림) 켤 때 확장 읽기는 최대 3초(`EXTENSION_START_WAIT_MS`)만 기다리고 사람 창을 띄운다. 3초 안에 읽힌 확장은 첫 내 탭에서 돈다(E2). 더 느린 확장이 있어도 앱 시작(런처 ready)이 막히지 않고, 그 확장은 읽기가 끝난 뒤 연 페이지부터 돈다 | 단위 + E2E |
| F6 | 확장 프레임만 있는 멈춤 | 확장 스크립트에서만 `Debugger.paused`가 난다 → 에이전트 탭이 멈춘 채 남지 않는다(런처가 이어 가게 하거나 그 멈춤이 생기지 않게 함, 방식은 설계에서 정함) | E2E |
| F7 | 화면 문구 | 확장 화면 안내 문구가 실제와 맞는다(에이전트는 확장 문맥을 쓸 수 없지만 페이지와 콘텐츠 스크립트 사이 postMessage는 막지 않음) | 화면·대조 |
| R1′ | 기록 | ADR-0012(상태: 승인, 새 방식), DOC-01-SD·DOC-02-FS 16장 4절·DOC-04-API 5·6장, README, `docs/spec.md` 범위 줄이 새 방식과 같다 | 파일 대조 |

## 확인 방법
- 기존 시험은 모두 남긴다. 기대값을 바꾸는 것은 `extensionHiding.spec.ts`의 "런처가 모르는 id → 확장 문구" 하나뿐이고, H2b의 Chromium 문구로 바꾼다. 시험은 지우지 않는다. 가정 ①(두 세션이 같은 문맥 id를 본다)과 ②(객체 id 가운데 수 = 문맥 id) 시험은 새 방식도 기대므로 그대로 둔다.
- 새 기준(H2a·H2b·H4~H7·F1~F7)은 실패 시험을 먼저 쓰고 FAIL을 본 뒤에 고친다.
- 이 Mac에서 `npm run lint`와 `npm test`가 모두 통과해야 한다. 작업 밖 E2E 4건(compatExtended 2·watch R11 2)은 main `9e61722`와 같은 환경에서 비교해 같으면 뺀다.
- 검증: `/code-review`(diff)와 새 reviewer(이 문서 경로와 변경 범위만 넘김). 자동 고침은 2회까지(config).
- 사람 확인: macOS에서 실제 확장 폴더 추가는 확인표 0.4.0(마지막 작업)에서 본다.
- 플랫폼: macOS arm64(배포 대상), Linux는 CI E2E. 새 OS 권한·서명은 필요 없다.

## 제약
- 기술·환경: Electron 45.3.2. 원본 CDP는 런처만 쥔다(ADR-0002). `Target.createTarget` 미지원 우회 등 기존 프록시 규칙은 그대로 둔다.
- 보안·권한: 허용 목록 방식(보인 것만 허용)을 유지한다. 새 매개변수나 추측한 id는 기본으로 막힌다.

## 상한 (완료 기준이 아니다)
- 시간: 6시간(실작업, `aif` 이벤트 간격 기준). 1.5배(9시간)를 넘으면 멈추고 묻는다.
- 토큰: 800만(input+output+캐시 쓰기, 캐시 읽기 제외). 1.5배(1,200만)를 넘으면 멈추고 묻는다.

## 위험
- 닿는 곳: 보안 경계(세션 격리 E-06)와 공개 계약(에이전트가 받는 CDP 응답·오류 문구). 실제 데이터·결제·인프라에는 닿지 않는다.
- 되돌리는 방법: v0.4는 아직 배포 전이다. 브랜치 `feat/v04-extensions`에만 쌓고 Release를 만들지 않는다. 문제가 나면 그 커밋을 되돌린다. 확장을 하나도 등록하지 않은 사용자는 확장 문맥이 없어서 바뀌는 동작이 없어야 한다(기존 E2E가 그대로 통과하는 것으로 확인).

## 확인 필요
| 추정 항목 | 영향 주는 곳 | 누가 확인 |
|---|---|---|
| 런처 감시 세션이 자식 대상에 `setAutoAttach(waitForDebuggerOnStart)`로 먼저 붙어도, 에이전트 쪽 autoAttach·`runIfWaitingForDebugger`와 부딪히지 않는다(두 클라이언트가 기다리게 할 때 대상이 언제 풀리는가) | H5 방식 전체 | `/aif-work` 첫 실패 시험(실험). 틀리면 멈추고 방식을 다시 정해 보고 |
| 감시 세션이 자식 대상의 문맥을 에이전트보다 먼저(또는 같은 순서로) 받는다 — 에이전트 명령이 감시 기록보다 먼저 도착하는 틈이 없다 | H2b·H5 판정 | 같은 실험 |
| puppeteer(chrome-devtools-mcp)가 `Cannot find context with specified id` 문구로 재시도를 판단한다(검증 2회차가 node_modules에서 본 위치) | H7 | 첫 실패 시험 |
| F6을 "런처가 이어 가기"로 할지 "확장 스크립트에서 멈추지 않게"로 할지 | F6 | 설계 단계(ADR-0012에 적음) |

## 참고
- 검증 보고: `.aif/tasks/20261128-ext-hiding/verify-1.md`(후속 F1~F7), `verify-2.md`(결함 A~D)
- 설계 문서 사본: `.aif/tasks/20261128-ext-hiding/ab-docs/`(01 SD v2.6, 02 FS v2.5 16장, 04 API v2.3 5장)
- 코드: `src/launcher/cdp/contexts.ts`·`router.ts`·`connection.ts`·`policy.ts`, `tests/e2e/extensionHiding.spec.ts`, `tests/fixtures/extension/`
