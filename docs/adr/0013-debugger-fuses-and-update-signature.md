# ADR-0013: 묶은 앱은 디버거 퓨즈를 끄고 런처의 SIGUSR1을 막으며, 앱 안 업데이트는 이 Mac의 ed25519 키 서명을 확인한 dmg만 설치한다. 쿠키 암호화는 미룬다
상태: 승인 · 날짜: 2026-12-02 · 작업: 20261202-hardening (정본 docs/spec-hardening.md)

## 맥락
- 2026-12-02 점검(`docs/audit/20261202-browser-audit.md`)에서 세 가지를 찾았다.
  - 쿠키가 평문으로 저장된다.
  - 퓨즈를 하나도 설정하지 않았다(Electron 보안 점검표 19번).
  - 업데이트 dmg를 확인 없이 설치한다.
- 런처는 `ELECTRON_RUN_AS_NODE`로 앱 실행 파일을 Node로 돌리고, 브라우저의 원본 CDP(모든 탭·쿠키)를 쥔다(ADR-0002).
- Release dmg는 CI(`release.yml`)가 만든다. 앱 서명은 임시 서명(`identity: "-"`)이다.

## 결정
1. **퓨즈(`package.json` `build.electronFuses`):**
   - `nodeCliInspect`·`nodeOptions` 끔
   - `runAsNode` 켬(런처가 쓴다)
   - `cookieEncryption` 끔(결정 4)
   - electron-builder 26이 묶을 때 바꾼다. 새 의존성은 없다.
2. **런처 SIGUSR1:** Node 모드에서는 `nodeCliInspect` 퓨즈를 꺼도 SIGUSR1이 디버거(127.0.0.1:9229)를 켠다(2026-12-02 묶은 앱으로 확인). 그래서 `src/launcher/cli.ts`가 가장 먼저 불러오는 `blockInspectSignal.ts`에서 SIGUSR1 처리기를 단다(다른 모듈을 적재하는 사이에도 막는다). 처리기가 있으면 Node가 디버거를 켜지 않는다(확인).
   - 브라우저 main(Electron 모드)은 퓨즈가 꺼져 있으면 SIGUSR1의 기본 동작으로 꺼진다. 디버거는 열리지 않는다.
3. **업데이트 서명:**
   - 서명 대상은 `agent-browser-update\nversion=<버전>\nsha256=<dmg SHA-256 hex>\n` 글이고, ed25519로 서명해 base64로 쓴다. 파일 이름은 `<dmg 이름>.sig`이다. 버전을 묶어, 옛 버전에 정상 서명한 dmg를 새 버전 이름으로 다시 올려도 통과하지 못한다(되돌리기 공격, 자체 코드 리뷰 지적).
   - 비밀 키는 릴리스하는 Mac의 `~/.config/agent-browser/update-signing-key.pem`(0600)에만 둔다. 공개 키는 `src/browser/updateSignature.ts`에 넣는다.
   - CI가 Release를 올린 뒤 사람이 이 Mac에서 `scripts/update-signing.mjs sign`으로 `.sig`를 만들어 올린다(`docs/setup.md`).
   - 서명 전 바꿔치기 막기(사람 결정 2026-12-02): CI가 dmg 지문(`dmg SHA-256: …`)을 실행 기록과 요약에 남긴다. 서명 명령은 `--sha256 <그 지문>`이 없거나 받은 dmg와 다르면 서명하지 않는다. 계정으로 워크플로까지 고쳐 지문을 가짜로 만드는 것은 알려진 한계다(커밋 흔적이 남는다).
   - 앱은 서명 파일이 없으면 dmg를 받지 않고, 서명이 맞지 않으면 받은 dmg를 지운다. 둘 다 설치 스크립트를 띄우지 않고 앱을 끄지 않는다. 이유는 한국어로 패널에 보인다.
   - 서명을 dmg 전체가 아니라 해시를 적은 글에 하는 이유: Node의 ed25519는 스트림 서명을 받지 않는다. dmg(약 120MB)를 메모리에 다 올리지 않으려고 해시를 스트림으로 구한다.
   - 공개 키를 바꾸는 환경 변수 `AGENT_BROWSER_UPDATE_PUBLIC_KEY`는 개발 실행(`!app.isPackaged`, 시험)만 읽는다.
   - 사람 선택(2026-12-02): GitHub이 주는 지문만 확인하면 계정이 털렸을 때 막지 못하므로 이 Mac의 키를 쓴다.
4. **쿠키 암호화는 미룬다(개선 과제 K6):**
   - 확인한 것: 켠 빌드가 키체인 항목("Agent Browser Safe Storage")을 만든 뒤 다시 묶은 빌드를 켜면, macOS가 Mac 로그인 암호를 묻는 키체인 접근 창을 띄우고 쿠키 읽기가 멈췄다. 임시 서명은 빌드마다 달라서 업데이트마다 같은 일이 생긴다.
   - 사람 선택: 처음에는 "이 Mac 자체 서명 인증서로 늘 같게 서명"을 골랐다. 그 뒤 dmg를 CI가 만든다는 것이 드러나 인증서를 CI에 넘기는 결정이 더 생겼다. 그래서 "나눠서 진행"으로 바꿨다.
   - 한 번 켜면 되돌릴 수 없으므로(Electron 문서) 시험(H1)이 끔을 지킨다.
   - 확인용으로 켰던 빌드에서 H2(쿠키 파일에 평문 없음, 다시 켜도 로그인 유지)와 H3(평문 프로필에서 올려도 로그인 유지)가 통과하는 것은 봤다. 다음 작업에서 다시 시험한다.

## 결과
- 처음 설치(`gh release download` → `install-mac.sh --from-dmg`)는 서명을 확인하지 않는다(개선 과제 K1).
- 사람이 서명을 덧붙이기 전에 업데이트를 누르면 "서명이 없어 설치하지 않았습니다"가 보인다. 이 버전 전에 깐 앱(서명 확인 없음)은 지금처럼 설치한다.
- 비밀 키를 잃으면 새 키를 넣은 버전을 사람이 손으로 다시 깔아야 한다.
- 알려진 한계(사람 결정): 같은 사용자 권한으로 앱 파일·키체인·시험용 환경 변수(`AGENT_BROWSER_UPDATE_INSTALLER`)를 바꾸는 것, `ELECTRON_RUN_AS_NODE`, 정식 서명·공증이 없는 것.
