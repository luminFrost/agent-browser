# ADR-0002: 런처가 `--remote-debugging-pipe`로 브라우저의 CDP를 쥔다
상태: 승인 · 날짜: 2026-11-14

## 맥락
내부 CDP를 TCP 포트로 열면 같은 기기의 다른 프로세스가 프록시(ADR-0001)를 건너뛰어 사람 탭에 붙을 수 있다. 시험해 보니 파이프(fd 3·4)와 Node `ipc`(fd 5)가 함께 동작했고 열린 TCP 포트가 없었다.

## 결정
- 두 프로세스로 나눈다. **런처**(Node)는 브라우저를 띄우고 파이프를 쥐며, 제어 서버와 세션별 CDP 프록시를 연다. **브라우저**(Electron main)는 사람 창과 관문을 맡고 포트를 열지 않는다.
- 런처는 라이브러리 `startApp(options)`이다. E2E는 테스트 프로세스가 직접 불러 런처가 된다.
- Playwright `_electron.launch`는 디버그 포트를 열어 쓰지 않는다. Playwright는 실행기와 `connectOverCDP`로만 쓴다.
- Electron은 `Target.createTarget`을 지원하지 않는다. 프록시가 가로채 앱이 탭을 만든다.
- 두 프로세스는 `ipc` 채널로 말한다. TCP를 쓰지 않는다.

## 결과
프록시를 건너뛸 길은 같은 사용자 권한으로 프로세스 메모리를 보는 것뿐이며, 이번 위협 범위 밖이다.
