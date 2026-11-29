# ADR-0012: 직접 만든 확장은 공유 세션에 읽고, 에이전트에게서는 확장 실행 문맥을 숨긴다
상태: 승인 · 날짜: 2026-11-29 · 작업: 20261128-ext-hiding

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
3. **확장 문맥 숨김(D-9, F-CP-10):** 런처가 막는다.
   - 런처가 세션 탭(page)마다 따로 CDP 세션을 붙여 `Runtime.enable`로 모든 실행 문맥을 기록한다(에이전트가 page에 붙기 전에). 출처가 `chrome-extension://`이면 숨길 문맥이다. 에이전트 세션에 온 문맥 생성도 기록한다.
   - 에이전트에게 주지 않는 이벤트: 숨길 문맥의 `Runtime.executionContextCreated/Destroyed`·`consoleAPICalled`·`exceptionThrown`·`bindingCalled`·`inspectRequested`, 확장 스크립트의 `Debugger.scriptParsed/scriptFailedToParse`, 확장 주소·확장 객체를 담은 `Log.entryAdded`. `Debugger.paused`는 확장 프레임을 뺀다(남는 프레임이 없으면 주지 않는다).
   - 거부하는 명령: `contextId`·`executionContextId`·`uniqueContextId`·`objectId`·`promiseObjectId`·`arguments[].objectId`가 **보인 문맥이 아닌 것**(숨긴 문맥, 런처가 모르는 문맥, 형식이 다른 객체 id)을 가리키면, 그리고 `Runtime.addBinding`의 `executionContextName`이 숨긴 문맥 이름이면 `-32000 "agent-browser: 확장 프로그램의 실행 문맥은 쓸 수 없다"`. `--log-blocked`에 남는다. `Page.createIsolatedWorld`로 에이전트가 만든 문맥은 쓸 수 있다.
   - 두 가정을 E2E로 고정했다: 같은 대상의 다른 CDP 세션도 같은 문맥 id를 본다, 객체 id 가운데 수 = 문맥 id(`tests/e2e/extensionHiding.spec.ts`). Chromium이 이 형식을 바꾸면 이 시험이 먼저 깨진다.
   - 거부 목록이 아니라 "보인 문맥만 허용"으로 한 이유: 새 매개변수·추측한 id가 기본으로 막힌다.

## 결과
- 확장이 바꾼 DOM은 에이전트 페이지에도 보인다. 확장 코드가 에이전트 탭에서 하는 일(페이지 읽기 등)은 막지 않는다(RK-15 수용: 사람이 직접 만든 확장만이라는 전제).
- 세션 탭마다 런처 CDP 세션이 하나씩 더 붙는다(Runtime 이벤트를 받는 비용).
- 다른 프로세스 iframe(OOPIF) 대상은 런처가 따로 붙지 않는다. 그 문맥은 에이전트 세션에 온 것만 알고, 모르는 id는 거부된다(에이전트가 그 대상에서 Runtime을 켜지 않고 문맥 id를 쓰면 막힌다).
- macOS에서 실제 확장 폴더 추가는 회사 PC 확인표 0.4.0으로 본다.
