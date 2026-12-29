# ADR-0005: 허용 목록을 실제로 쓰는 명령으로 좁히고, xhr·fetch가 아닌 모든 POST를 묻는다
상태: 승인 · 날짜: 2026-11-14 · ADR-0004를 보완

## 맥락
통째로 연 Tracing 도메인이 다른 탭의 URL을 흘렸다. 관문이 `mainFrame`·`subFrame`만 봐서 `<object>`·`<embed>`의 POST가 빠져나갔다.

## 결정 (사람 결정)
1. **허용 목록은 메서드 단위다.** chrome-devtools-mcp와 Playwright가 실제로 보내는 명령만 열고, 확장 호환 테스트가 목록을 지킨다. Tracing·Memory처럼 프로세스 전체에 닿는 도메인은 막는다.
2. **에이전트 탭의 POST는 xhr(fetch 포함)와 ping(sendBeacon)만 빼고 모두 묻는다.** 뺀 것은 알려진 한계다.
3. **요청 바꾸기를 막는다.** `Fetch.continueRequest`의 url 변경을 막고, `Network.continueInterceptedRequest`·`setRequestInterception`은 목록에서 뺀다.
4. **막힌 명령을 남긴다.** `onBlocked`와 `--log-blocked`로 찾아 이유와 함께 더한다.

## 결과
검증되지 않은 명령은 닫혀 있다. 성능 트레이스처럼 덜 쓰는 기능은 막힐 수 있다.
