# Design: agent-browser CDP 중계
spec: docs/spec.md · 코드로 알 수 없는 결정만 적는다 · ADR 0001~0006

## 구조
- **브라우저 수준 명령은 흉내 낸다.** 파이프 하나를 함께 쓰므로 `setAutoAttach` 등을 넘기면 사람 창까지 멈춘다. 상태는 연결마다 둔다.
- **탭 주인은 브라우저 main이 정한다.** `tabAdded`·`tabRemoved`로만 범위가 바뀐다.
- **page와 짝 `tab` 대상을 함께 넣는다.** puppeteer가 tab을 거쳐 page에 붙는다.
- **메서드 단위 허용 목록**은 `src/launcher/cdp/policy.ts`에 있다. 막힌 것은 `--log-blocked`로 찾는다.

## 규칙
- `getTargets`·attach·close는 자기 탭만. 목록에 없으면 오류.
- `createTarget`은 about:blank로 만들고 붙인 뒤 이동한다. 첫 요청을 놓치지 않는다.
- `setDownloadBehavior`는 넘기지 않는다. 요청의 url·method·본문 변경과 Set-Cookie 응답은 막는다.
- 이동은 http·https·about:blank·data·blob만. 정책과 브라우저가 두 겹으로 막는다.
- 이벤트는 sessionId의 주인 연결에만 보낸다. 런처 요청은 음수 id다.
- Host가 127.0.0.1·localhost가 아니면 거부한다.

## 오류
막힌 명령은 -32000으로 답하고 연결을 유지한다. 잘못된 JSON·id는 1008로 끊는다. 끊기면 그 연결의 세션을 detach한다.
