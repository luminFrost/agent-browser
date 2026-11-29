# ADR-0012: 직접 만든 확장은 공유 세션에 읽고, 에이전트 세션이 붙어 있는 동안은 내린다(처음 결정: 확장 실행 문맥을 숨긴다 → 2026-11-29 "바꿈")
상태: 승인(2026-11-29 바꿈: 결정 3과 "재설계" 2~5의 CDP 숨김을 지우고 "에이전트 세션 동안 확장 내리기"로 — 아래 "바꿈", 정본 `docs/spec-ext-unload.md`. 결정 1·2·4와 재설계 1·6은 그대로) · 날짜: 2026-11-29 · 작업: 20261128-ext-hiding → 20261129-ext-unload

## 맥락
- ADR-0011로 v0.4에 "사람이 직접 만든 확장만" 들어온다(F-BR-12, DOC-10-PLN X-01). 확장은 로그인을 공유하는 `persist:shared` 세션에 읽어야 사람 탭에서 돈다.
- 같은 세션이라 확장 콘텐츠 스크립트는 에이전트 탭에서도 돈다(RK-15). 실험(11-28, Linux, Electron 45.3.2):
  1. 에이전트가 `Runtime.enable`로 확장 실행 문맥(`chrome-extension://` 출처)을 받고, 그 `contextId`로 `chrome.runtime.sendMessage`를 불러 확장 배경이 돌려준 **사람 탭 주소**를 받았다.
  2. 확장 콘솔 이벤트의 객체 id(`<n>.<문맥 id>.<n>`)로 `Runtime.callFunctionOn`을 부르면 확장 세계에서 돈다.
  3. 확장 서비스 워커는 에이전트의 `json/list`·`Target.getTargets`에 나오지 않고, `chrome-extension://` 이동은 이미 막혀 있다(ADR-0006).
- 그대로 두면 확장 권한(`tabs` 등)이 세션 격리(E-06)를 뚫는 길이 된다(RK-19).

## 결정
1. **읽기(D-1·D-12):** 사람이 메뉴 "창 > 확장 프로그램…"의 화면(SCR-18)에서 고른 압축 푼 폴더만 `persist:shared`에 `loadExtension(경로, { allowFileAccess: false })`로 읽는다. 목록은 프로필 폴더 `extensions.json`. 사람 탭을 만들기 전에 켜진 항목을 읽는다. 웹 스토어·`.crx`·도구 막대 버튼·팝업은 없다. 에이전트 CDP로는 등록할 수 없다(`Extensions.*`는 허용 목록 밖).
2. **화면 방식(D-12):** 확장 화면은 새 창이나 새 view가 아니라 사람 창 UI가 내용 자리에 그린다. 그동안 내 탭 view를 숨긴다(tab view는 UI 위에 쌓이므로). 세션을 보는 중이면 내 탭으로 돌아와 연다.
3. ~~**확장 문맥 숨김(D-9, F-CP-10):** 런처가 막는다.~~ **(지움 2026-11-29, 아래는 기록 — 지금은 위 "바꿈": 에이전트 세션 동안 확장을 내린다)**
   - 런처가 세션 탭(page)마다 따로 CDP 세션을 붙여 `Runtime.enable`로 모든 실행 문맥을 기록한다(에이전트가 page에 붙기 전에). 출처가 `chrome-extension://`이면 숨길 문맥이다. 에이전트 세션에 온 문맥 생성도 기록한다.
   - 에이전트에게 주지 않는 이벤트: 숨길 문맥의 `Runtime.executionContextCreated/Destroyed`·`consoleAPICalled`·`exceptionThrown`·`bindingCalled`·`inspectRequested`, 확장 스크립트의 `Debugger.scriptParsed/scriptFailedToParse`, 확장 주소·확장 객체를 담은 `Log.entryAdded`. `Debugger.paused`는 확장 프레임을 뺀다(남는 프레임이 없으면 주지 않는다).
   - 거부하는 명령: `contextId`·`executionContextId`·`uniqueContextId`·`objectId`·`promiseObjectId`·`arguments[].objectId`가 **보인 문맥이 아닌 것**(숨긴 문맥, 런처가 모르는 문맥, 형식이 다른 객체 id)을 가리키면, 그리고 `Runtime.addBinding`의 `executionContextName`이 숨긴 문맥 이름이면 `-32000 "agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다"`. `--log-blocked`에 남는다. `Page.createIsolatedWorld`로 에이전트가 만든 문맥은 쓸 수 있다.
   - (지움 20261129-ext-unload: 아래 시험은 지웠다) 두 가정을 E2E로 고정했다: 같은 대상의 다른 CDP 세션도 같은 문맥 id를 본다, 객체 id 가운데 수 = 문맥 id(`tests/e2e/extensionHiding.spec.ts`). Chromium이 이 형식을 바꾸면 이 시험이 먼저 깨진다.
   - 거부 목록이 아니라 "보인 문맥만 허용"으로 한 이유: 새 매개변수·추측한 id가 기본으로 막힌다.
   - **숫자 문맥 id는 렌더러 프로세스마다 새로 매겨진다**(다른 사이트로 옮기면 겹친다, 검증 1회차). 그래서 기록은 출처(런처 감시 세션·에이전트 세션)마다 두고 그 출처의 `executionContextsCleared`로 비운다. 문맥이 사라지면(`Destroyed`) 보인 id만 지우고 숨긴 id는 Cleared까지 남긴다. 감시하는 탭은 감시 세션이 지금 보는 문맥만 허용한다. `Runtime.evaluate`·`Runtime.callFunctionOn`의 숫자 id는 감시 세션이 본 `uniqueContextId`(프로세스를 넘어 유일)로 바꿔 넘긴다. 지난 프로세스의 id로 보낸 명령이 새 프로세스의 확장 문맥에서 돌지 않게 하려는 것이다.
4. **확장 출처 자식 대상(D-9):** 에이전트 탭 안의 `chrome-extension://` iframe은 별도 대상(OOPIF)이고, 그 기본 문맥이 확장 페이지 자체다. 그래서 `Target.attachedToTarget`의 대상 주소가 `chrome-extension://`이면 에이전트에게 주지 않고 런처가 뗀다. 이미 준 대상의 주소가 나중에 확장 출처로 바뀌면(`targetInfoChanged`) 그 세션을 빼앗아 뗀다. 에이전트 탭의 프레임 이동 막기(`will-frame-navigate`, ADR-0006)와 겹쳐 두 겹으로 막는다.

## 바꿈: 에이전트 세션 동안 확장 내리기 (2026-11-29, 작업 20261129-ext-unload)
- **왜:** CDP 흐름에서 확장의 흔적만 골라 숨기는 방식(결정 3, 재설계 2~5)은 검증 5회 동안 회차마다 새 틈이 나왔다(문맥·객체·스크립트 id, 스택, 주소 칸, 붙는 순서, `blob:chrome-extension://` 같은 주소 꼴 — `docs/verify/20261128-ext-hiding.md`). 사람 결정: 확장 문맥이 에이전트 탭에 **생기지 않게** 한다.
- **결정:** 에이전트 세션을 만들 때 그 첫 탭을 만들기 전에 켜진 확장을 모두 내리고(`removeExtension`), 마지막 세션이 끝나면 다시 읽는다. 만드는 중인 세션이 있으면 다시 읽지 않는다. 내리지 못하면 세션을 만들지 않는다(사람 창 알림, 기록). 내릴 때 알림 한 번, 확장 화면 카드 "에이전트 세션 중 내려 둠". 세션 중 사람의 켜기·더하기·다시 읽기는 목록·파일에만 반영하고 끝난 뒤 읽는다. 사람 탭은 새로고침하지 않는다(이미 들어간 콘텐츠 스크립트는 확장 API가 끊긴 채 바꾼 화면만 남는다).
- **지운 것:** 런처 감시 세션, 문맥 기록·판정(`src/launcher/cdp/contexts.ts`), 이벤트 거르기, Chromium 같은 거부 문구, 확장 멈춤 resume·가로채기 이어 보내기. 그 시험(사람 승인): extensionHiding E2E 9개, `contexts.test.ts`, router 단위 4건.
- **남긴 것:** 결정 1·2(읽기·화면), 결정 4와 재설계 1(확장 주소 대상은 목록·붙기·`/devtools/page`·discover에 없음, 커밋 때 빼앗기·알림, 숨긴 attach 응답), 에이전트 이동·iframe 막기(ADR-0006), `Extensions.*` 거부, 재설계 6(켤 때 최대 3초).
- **대가:** Claude가 붙어 있는 동안 사람도 확장을 쓰지 못한다. 위 "받아들인 위험"(CR-2)은 확장이 내려져 있어 이제 확장 페이지가 없으므로 해당하지 않는다.
- **드러난 것:** 감시 세션을 지우자 따라 보기가 막 만든 탭의 주소 `''`→`about:blank`를 이동으로 봐 다른 세션으로 옮겼다(follow.spec F1·F2). 빈 주소를 `about:blank`로 보게 고쳤다.

## 재설계 (2026-11-29, 검증 2회 연속 H2 FAIL 뒤, 사람 결정 "규모 L로 설계 다시" · "②+① 재설계") — 2~5는 위 "바꿈"으로 지웠다(기록으로 둔다)
위 결정 3의 "출처(런처 감시 세션·에이전트 세션)마다 기록"과 결정 4를 아래로 바꾼다. 1·2와 이벤트 거르기 목록은 그대로다.
- **왜:** 대상마다 여러 출처의 기록을 맞추는 방식은 가장자리가 회차마다 새로 나왔다. 감시 세션이 없는 웹 OOPIF·worker의 지난 id가 새 프로세스의 콘텐츠 스크립트 문맥에 닿았다(B, E2E로 재현: 사람 탭 주소가 샘). 끊긴 연결의 기록이 남아 새 페이지 문맥을 숨겼다(C, 재현). 확장 주소가 된 자기 탭에 다시 붙는 길이 열려 있었다(A). 모르는 id에 확장 문구로 답해 puppeteer가 재시도하지 않았다(D).
- **고른 것과 버린 것:** ② 확장 출처 대상만 통째로 막기는 콘텐츠 스크립트 문맥이 웹 페이지 대상 *안*에 있어 RK-19가 남는다. ③ 에이전트 세션 동안 확장 내리기는 가장 확실하지만 Claude가 붙어 있는 동안 사람도 확장을 못 쓴다. 그래서 ②와 ①(보강)을 합쳤다.
1. **확장 주소 대상은 에이전트에게 없다.** 주소가 `chrome-extension://`인 대상은 자기 탭이어도 `json/list`·`Target.getTargets`·`getTargetInfo`·attach·autoAttach 흉내·`/devtools/page/<id>`·discover에서 빠지고 붙을 수 없다. 이미 준 세션은 주 프레임이 확장 주소로 **커밋될 때**(`Page.frameNavigated`, 또는 `targetInfoChanged`) 빼앗고, 에이전트에게 `Target.detachedFromTarget`을 알린다(자식 세션이면 부모 세션으로). 가기 시작(`frameStartedNavigating`)만으로는 빼앗지 않는다: 막힌 이동일 수 있다(검증 3회차 Major-2). discover 연결에는 `targetDestroyed`로 보인다. 붙는 사이에 확장 주소가 된 대상의 `attachedToTarget`은 주지 않고 뗀다. 그 뒤 오는 attach 응답은 성공으로 주지 않고 `-32000 "agent-browser: 확장 프로그램 페이지인 탭에는 붙을 수 없다"`로 답한다(응답이 먼저 와 성공을 받았으면 `detachedFromTarget`으로 알린다, 검증 3회차 Major-3).
2. **기록은 대상마다 하나, 런처 감시 세션만 채운다.** 런처는 세션 탭(page)에 붙어 `Runtime.enable`하고, 그 감시 세션이 `Target.setAutoAttach(waitForDebuggerOnStart: false)`로 자식 대상(웹 OOPIF·worker)에도 감시 세션을 붙인다(자식의 자식도). 에이전트 세션의 이벤트는 거르기만 하고 기록하지 않는다. 그래서 연결이 끊겨도 남는 기록이 없다.
3. **허용 기준은 감시 세션이 지금 보는 문맥이다.** 그 가운데 확장 출처가 아닌 것과, 에이전트의 `Page.createIsolatedWorld` 응답 id(감시의 생김 이벤트보다 먼저 와도 쓰게)만 넘긴다. `executionContextsCleared`로 비운다.
4. **답을 둘로 나눈다(사람 결정 D).** 감시 세션이 확장 문맥으로 아는 id·uniqueId·이름·객체 id → `-32000 "agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다"`. 그 밖에 보이지 않는 것 → 원본 Chromium과 같은 오류: 보통 `Cannot find context with specified id`, `DOM.resolveNode`는 `Node with given id does not belong to the document`, `Runtime.addBinding`은 `Cannot find execution context with given executionContextId`, 형식이 틀린 객체 id는 `Invalid remote object id`. 이 문구들은 E2E가 원본 Chromium의 답과 대조한다(`extensionHiding.spec` H2b). 둘 다 `--log-blocked`에 남는다.
5. **주소 칸이 확장 주소인 그 밖의 이벤트(Network·Page frame* 등)는 주지 않는다**(F3). 주소 칸(`url`·`documentURL`·`securityOrigin`·`origin`·`frameURL`·`scriptURL`)이 `chrome-extension://`로 *시작*할 때만이다. 쿼리·대화상자 문구·헤더에 그 글자가 든 웹 이벤트는 그대로 준다(검증 3회차 Major-1). 페이지 문맥의 이벤트(콘솔·예외·Network 요청 등)는 스택에 확장 프레임이 섞이거나 initiator가 확장이어도 통째로 버리지 않고 그 프레임·주소만 빼고 준다. 통째로 버리면 도구가 짝 맞춘 이벤트(요청과 가로채기)를 잃어 멈춘다(검증 4회차 CR-8). 숨긴 스크립트 id는 `executionContextsCleared`에서 비운다(scriptId도 프로세스마다 다시 매겨진다, CR-7). 감시 세션은 콘솔·예외 객체를 쓰지 않으므로 1초씩 모아 `Runtime.releaseObjectGroup('console')`로 놓는다(CR-11). 그렇게 주지 않은 `Fetch.requestPaused`·`authRequired`는 런처가 이어 보낸다. 확장 프레임만 있는 `Debugger.paused`는 주지 않고 런처가 `Debugger.resume`한다(F6). `Runtime.releaseObject`는 코드를 돌리지도 값을 읽지도 않으므로 모르는 문맥이면 Chromium에 넘긴다(확장 문맥이면 거부). Playwright가 이동 뒤 지난 객체를 놓는다(compatExtended에서 발견).
- **받아들인 위험(2026-11-29 사람 결정, 검증 4회차 CR-2):** 탭(또는 자식 OOPIF)이 확장 주소로 커밋된 뒤 런처가 빼앗기 전의 짧은 틈에, 문맥을 가리키지 않는 명령(contextId 없는 `Runtime.evaluate`, 미리 등록한 `Page.addScriptToEvaluateOnNewDocument` 등)은 확장 페이지 기본 문맥에서 돌 수 있고, 빼앗기 전 요청의 응답은 그대로 간다. 그 상태를 만드는 알려진 길이 없다(위 "확인한 것": tabs.update가 옮기지 않음, 에이전트 이동·iframe은 탭이 막음). 길이 생기면 감시 세션이 확장 출처 기본 문맥 생김을 보는 즉시 빼앗고 문맥 없는 명령도 거부하도록 바꾼다.
6. **켤 때 확장 읽기는 최대 3초 기다린다**(2026-11-29 사람 결정, 검증 1회차 F5·3회차). 보통 확장은 첫 내 탭에서 돌고(E2), 느린 확장이 있어도 앱 시작(런처 ready 30초)이 막히지 않는다. 3초를 넘긴 확장은 읽기가 끝난 뒤 연 페이지부터 돈다(`EXTENSION_START_WAIT_MS`).
- **확인한 것(이 Mac, Electron 45, E2E):** 런처가 `waitForDebuggerOnStart: false`로 자식에 함께 붙어도 에이전트의 `waitForDebuggerOnStart: true`·`runIfWaitingForDebugger`가 그대로 돈다. Electron의 `chrome.tabs.update`는 `{url}`에 성공으로 답하지만 탭을 옮기지 않았다(웹 주소도). 에이전트의 이동·팝업은 탭의 이동 막기에 걸린다(ADR-0006). 그래서 A는 지금 알려진 발동 길이 없고, 막기는 두 겹째 장치다(시험은 런처가 원본 CDP로 탭을 옮겨 본다). 자식 iframe 대상은 `Target.getTargets`에 나오지 않는다. 에이전트 탭에는 확장 iframe이 생기지 않았다(에이전트의 iframe도, 런처가 원본 CDP로 그 프레임을 옮겨도). 그래서 라우터의 확장 iframe 숨기기도 두 겹째 장치이고 단위 시험이 본다. 켤 때 확장 읽기 지연은 시험용 `AGENT_BROWSER_EXTENSION_LOAD_DELAY_MS`로 흉내 낸다(F5 E2E).

## 결과 (2026-11-29 "바꿈" 뒤)
- 에이전트 세션이 하나라도 있으면 확장이 내려져, 에이전트 탭에는 확장 실행 문맥·콘텐츠 스크립트가 없다. 런처는 확장 문맥을 숨기거나 거르지 않는다(감시 세션 없음, 세션 탭마다 더 붙는 CDP 세션 없음).
- Claude가 붙어 있는 동안 사람도 확장을 쓰지 못한다. 세션이 끝나면 다시 켜지고, 이미 열린 사람 탭은 새로고침해야 다시 돈다.
- 내리기는 목록이 아니라 Electron에 실제로 읽힌 확장(`getAllExtensions`)을 기준으로 하고, 내린 뒤 비었는지 확인한다. 남으면 세션을 만들지 않는다(검증 2회차).
- 확장 페이지(`chrome-extension://`) 대상 막기(목록·붙기·빼앗기)는 두 겹째로 남는다. 세션 중에는 확장 페이지가 없어 E2E는 그 상태를 만들 수 없고, router 단위 시험이 본다.
- macOS에서 실제 확장 폴더 추가는 회사 PC 확인표 0.4.0으로 본다.

## 결과 (처음 결정과 재설계 때, 기록 — 지금은 위가 맞다)
- 확장이 바꾼 DOM은 에이전트 페이지에도 보인다. 확장 코드가 에이전트 탭에서 하는 일(페이지 읽기 등)은 막지 않는다(RK-15 수용: 사람이 직접 만든 확장만이라는 전제).
- 세션 탭마다 런처 CDP 세션이 하나씩 더 붙는다(Runtime 이벤트를 받는 비용).
- (바뀜, 재설계 2항) ~~다른 프로세스 웹 iframe(OOPIF)·worker 대상은 런처가 따로 붙지 않는다~~ → 런처 감시 세션이 autoAttach로 자식 대상에도 붙는다. 그래서 에이전트가 그 대상에서 Runtime을 켜지 않아도 감시 세션이 본 문맥을 쓸 수 있다.
- `DOM.resolveNode`·`Runtime.addBinding`은 uniqueContextId를 받지 않아 숫자 id 그대로 넘긴다. 프로세스가 바뀌는 순간에 지난 id로 보낸 명령이 새 확장 문맥에 닿는 틈은 남는다. 다만 얻는 것은 확장 세계의 객체 id(이후 명령은 감시 세션이 숨긴 문맥으로 기록해 거부)나 바인딩 노출(호출 이벤트는 걸러짐)뿐이다.
- macOS에서 실제 확장 폴더 추가는 회사 PC 확인표 0.4.0으로 본다.
