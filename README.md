<p align="center">
  <img src="docs/images/logo.svg" width="88" alt="Agent Browser 로고">
</p>

<h1 align="center">Agent Browser</h1>

<p align="center">
  <b>Claude Code 세션 여러 개가 내 브라우저 하나를, 내 로그인 그대로 나눠 쓴다.</b><br>
  창은 하나, 세션은 여럿. 에이전트는 자기 탭만 보고, 위험한 동작은 사람이 허락한다.
</p>

<p align="center">
  <a href="#빠른-시작">빠른 시작</a> ·
  <a href="#쓰는-법">쓰는 법</a> ·
  <a href="#동작-방식">동작 방식</a> ·
  <a href="#안전-장치">안전 장치</a> ·
  <a href="#문서">문서</a> ·
  <a href="#개발">개발</a>
</p>

<p align="center">
  <img alt="macOS Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-111?logo=apple&logoColor=white">
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-chrome--devtools--mcp-5b4fe0">
  <img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-ready-d97757">
  <a href="https://github.com/luminFrost/agent-browser/releases/latest"><img alt="최신 Release" src="https://img.shields.io/github/v/release/luminFrost/agent-browser?color=2b2f77&label=release"></a>
  <img alt="license" src="https://img.shields.io/badge/license-UNLICENSED-lightgrey">
</p>

<p align="center">
  <img src="docs/images/readme-viewing.png" width="860" alt="사람 창 안에서 에이전트 세션의 탭을 보는 화면. 오른쪽 패널에 세션 두 개가 있고, 선택한 세션의 운영 대시보드 탭이 왼쪽에 읽기 전용으로 보인다">
  <br><sub>오른쪽 패널에서 세션을 고르면 그 세션의 탭이 왼쪽에 읽기 전용으로 보인다. 화면 속 페이지는 예시다.</sub>
</p>

---

## 왜 Agent Browser인가

- **로그인 그대로.** 에이전트 탭은 사람 탭과 쿠키를 함께 쓴다. 회사 계정에 한 번 로그인하면 Claude도 그 화면에서 일한다.
- **창 하나.** 세션마다 창이 새로 뜨지 않는다. 모든 세션은 사람 창 안에 탭 묶음으로 있고, 오른쪽 패널이 목록이다.
- **세션끼리 격리.** 에이전트는 자기 세션의 탭만 보고 다룬다. 사람의 탭이나 다른 세션의 탭은 보이지도 않는다.
- **사람이 최종 승인.** 에이전트 탭의 폼 제출(POST)과 다운로드는 사람이 허용해야 진행된다.
- **지켜보기와 멈추기.** "따라 보기"를 켜 두면 에이전트가 움직이는 화면이 자동으로 뜬다. "보기"로 골라 보고, "멈추기"로 그 세션을 바로 끊는다.
- **붙이기는 한 줄.** `claude mcp add`로 한 번 등록하면 모든 프로젝트의 Claude Code가 쓴다. 앱이 꺼져 있으면 알아서 켠다.

## 빠른 시작

소스는 필요 없다. 앱을 설치하고 Claude Code에 한 줄로 연결한다. Apple Silicon Mac과 Claude Code만 있으면 된다.

**1. 내려받기:** [최신 Release](https://github.com/luminFrost/agent-browser/releases/latest)에서 `Agent-Browser-<버전>-arm64.dmg`를 받는다.

**2. 설치:** dmg를 열어 **Agent Browser**를 **응용 프로그램(Applications)** 폴더로 끌어 놓는다.

**3. 처음 열기:** 서명하지 않은 앱이라 처음 한 번은 막힌다. Finder에서 **우클릭 → 열기**를 누르거나, 시스템 설정 → 개인정보 보호 및 보안 → **그래도 열기**를 누른다. 회사 정책이 서명 없는 앱을 막으면 IT 담당과 상의한다.

**4. Claude Code에 연결(한 번만):** 터미널에서 실행한다. 사용자 범위라 모든 프로젝트의 Claude Code가 쓴다.

```sh
claude mcp add --scope user agent-browser -- "/Applications/Agent Browser.app/Contents/Resources/agent-browser-mcp"
```

**5. 로그인:** 사람 창에서 회사 계정에 로그인해 둔다. 에이전트 탭도 이 로그인을 함께 쓴다.

> Claude Code에게 통째로 맡겨도 된다. 아무 폴더에서 Claude Code를 열고 이렇게 말한다.
> `https://github.com/luminFrost/agent-browser/blob/main/docs/setup.md 대로 agent-browser 설치해 줘`

### 업데이트

**새 버전이 있는지 확인**

```sh
defaults read "/Applications/Agent Browser.app/Contents/Info" CFBundleShortVersionString   # 설치된 버전
```

이 숫자를 [최신 Release](https://github.com/luminFrost/agent-browser/releases/latest)의 버전(맨 위 배지에도 보인다)과 비교한다. 더 높으면 새 버전이다. Release 노트에 무엇이 바뀌었는지(합친 PR 목록)가 나온다. 새 버전이 나올 때 알림을 받으려면 GitHub 저장소에서 **Watch → Custom → Releases**를 켠다.

**업데이트하기**

1. 앱을 끈다.
2. 새 Release의 dmg로 2번을 다시 한다(덮어쓰기). 로그인 정보는 그대로 남는다.
3. MCP는 다시 등록하지 않아도 된다(경로가 같다). Claude Code에서 `/mcp`로 다시 연결한다.

> 업데이트한 뒤 Mac에서만 볼 수 있는 동작(최소화·Cmd+H, 다른 앱 포커스, 승인 알림)은 [`docs/verify/20261206-company-pc-check-0.6.0.md`](docs/verify/20261206-company-pc-check-0.6.0.md) 확인표로 확인한다.

> **v0.2.4부터는 앱이 알려 준다.** 앱을 켤 때와 1시간마다 최신 Release를 확인해(v0.2.6부터 메뉴 **Agent Browser > 업데이트 확인…**으로 바로 확인할 수도 있다), 새 버전이면 패널 맨 위에 "새 버전 x.y.z"와 **업데이트** 버튼을 보인다. 누르면 dmg를 받아 서명을 확인한 뒤(서명 확인이 들어간 다음 버전부터. 서명이 없거나 맞지 않으면 설치하지 않는다) 같은 자리의 앱을 바꾸고 다시 켠다(에이전트 세션은 끊기니 Claude Code에서 `/mcp`로 다시 연결). 회사망이 GitHub를 막으면 줄이 안 보일 뿐 앱은 그대로다. 끄려면 앱을 끄고 `~/Library/Application Support/agent-browser/settings.json`에 `"updateCheck": false`를 넣는다(ADR-0010).
>
> Claude Code에게 "agent-browser 업데이트 확인해 줘"라고 해도 된다. [`docs/setup.md`](docs/setup.md)의 "업데이트" 절차대로 버전을 비교하고, 새 버전이면 설치까지 한다.

<details>
<summary>소스로 빌드해서 설치하기 (개발자용)</summary>

Node 22 이상이 있는 Mac에서:

```sh
git clone https://github.com/luminFrost/agent-browser.git && cd agent-browser
scripts/install-mac.sh          # npm ci → npm run dist → 앱 복사 → claude mcp add
```

지우는 방법은 [`docs/setup.md`](docs/setup.md)의 "지우기"에 있다.

</details>

## 쓰는 법

Claude Code에 이렇게 시키면 된다.

> agent-browser로 사내 지원센터의 열린 티켓 목록을 열고 긴급한 것만 정리해 줘

| 내 탭으로 일하는 중 | 세션을 골라 지켜보는 중 |
|---|---|
| <img src="docs/images/readme-own.png" width="420" alt="내 탭에서 사내 위키를 보는 화면. 오른쪽 패널에 에이전트 세션 두 개가 있다"> | <img src="docs/images/readme-viewing.png" width="420" alt="패널에서 고른 세션의 탭이 왼쪽에 읽기 전용으로 보이는 화면"> |
| 에이전트 세션은 패널에 보이고, 내 화면은 그대로다 | "세션 ○○ 보는 중" 표시와 함께 주소창·이동 버튼이 잠긴다 |

- Claude Code 세션이 시작되면(MCP 서버가 뜰 때) 오른쪽 패널에 그 세션이 **잠듦**으로 생긴다. 탭은 아직 없고, Claude가 처음 브라우저 도구를 쓸 때 사람 창 안에 탭이 열린다(새 창은 뜨지 않는다).
- **잠듦**(작업 20261203-session-sleep): Claude가 30분 동안 브라우저 명령을 보내지 않으면 그 세션의 탭을 닫고 **잠듦**으로 둔다(메모리를 돌려받는다). Claude가 다시 쓰면 `/mcp` 다시 연결 없이 빈 탭으로 깨어난다. 열려 있던 페이지는 사라지지만 로그인은 사람과 함께 쓰므로 남는다. 사람이 **보기**로 보고 있거나 허용을 기다리는 폼 제출·다운로드가 있는 세션은 잠재우지 않는다. 패널 세션 줄에 깨어 있음/잠듦과 마지막 활동 시각이 보이고, **쉬는 세션 모두 잠재우기**로 바로 잠재울 수 있다(같은 예외).
- **세션 이름:** 패널에는 세션마다 이름이 보인다. 기본은 Claude Code를 연 프로젝트 폴더 이름이고(같은 이름이면 ` 2`, ` 3`), 이름 옆 **✎**로 바꿀 수 있다(Enter 저장, Esc 취소). 처음부터 정하려면 MCP를 등록할 때 환경 값을 준다(`--env`는 서버 이름 바로 앞에 두지 않는다):

  ```sh
  claude mcp add --env AGENT_BROWSER_LABEL=<이름> --scope user agent-browser -- "/Applications/Agent Browser.app/Contents/Resources/agent-browser-mcp"
  ```
- **따라 보기**(패널 위 스위치, 처음엔 켜져 있다): 에이전트가 새 세션을 열거나 페이지를 옮기면 그 세션 화면이 자동으로 왼쪽에 뜬다. 내 일을 할 때는 끄거나 **내 탭으로**를 누른다(누르면 따라 보기가 꺼진다). 값은 앱을 다시 켜도 남는다. 승인을 기다리는 세션을 보는 동안은 다른 세션이 움직이거나 새 승인을 요청해도 화면을 옮기지 않는다(새 승인 카드는 승인 줄·알림으로 알린다. 이미 있는 카드와 같은 요청은 그 카드의 개수만 는다).
- **테마**(주소창 줄 오른쪽 끝 버튼 ◐/☀/☾, 메뉴 **보기 > 테마**): Chrome처럼 **시스템 설정**(macOS 설정을 따름, 처음 값) · **라이트** · **다크**. 다크면 사람 창이 Chrome 어두운 색이 되고, 어두운 모드를 지원하는 웹 페이지도 어둡게 보인다. 값은 앱을 다시 켜도 남는다.
- **탭 단축키**(v0.2.7, Chrome과 같다): 새 탭 ⌘T · 탭 닫기 ⌘W · 닫은 탭 다시 열기 ⇧⌘T · 탭 복제 ⇧⌘K · 주소창 ⌘L · 새로고침 ⌘R · 뒤로/앞으로 ⌘[ ⌘] · 다음/이전 탭 ⌃Tab ⌃⇧Tab · 1~8번째 탭 ⌘1~⌘8 · 마지막 탭 ⌘9 · 창 닫기 ⇧⌘W. 메뉴 **파일**·**탭**·**보기**에도 있다.
- **단축키 정리**(작업 20261202-shortcuts, Chrome·Safari와 같게):
  - 캐시 무시 새로고침 ⇧⌘R
  - 로딩 멈추기 Esc·⌘.(로딩 중에는 새로고침 버튼이 ✕)
  - 주소창 Esc는 원래 주소로 되돌림
  - 다음/이전 탭 ⌘⌥→ ⌘⌥←·⇧⌘] ⇧⌘[(macOS만)
  - 인쇄·PDF 저장 ⌘P
  - 창 전체 화면 ⌃⌘F
  - 녹화는 ⌥⇧⌘R로 옮김
  - 에이전트 세션이 돌거나 녹화 중일 때 ⌘Q·창 닫기로 끄면 한 번 묻는다(Claude Code 쪽 끄기·업데이트·OS 종료·종료 신호, Dock에서 종료는 묻지 않는다)
- **북마크**(v0.2.8, v0.2.9에서 Chrome 폴더 직접 가져오기 대신 파일 가져오기·내보내기): 주소창 줄 ☆ 또는 ⌘D로 지금 페이지를 북마크(다시 누르면 지움). 주소창 줄 아래 북마크 막대에서 누르면 지금 탭, ⌘클릭·가운데 클릭은 새 탭, 오른쪽 클릭은 메뉴(열기·새 탭·폴더로 이동·이름 바꾸기·새 폴더·삭제). 메뉴 **북마크** 아래에도 같은 목록. 다른 브라우저 북마크는 그 브라우저에서 "북마크 내보내기"로 만든 HTML 파일을 메뉴 **북마크 > 파일에서 가져오기…**로 고르면 폴더째 들어온다(http·https만, 이미 있는 주소는 건너뜀). **파일로 내보내기…**는 같은 형식으로 저장한다(다른 PC로 옮기기·백업). 프로필 폴더의 `bookmarks.json`에 남는다. v0.2.10부터 막대에 사이트 아이콘이 보이고, 막대 빈 곳·북마크를 오른쪽 클릭하면 **새 폴더…**·**폴더로 이동**·**이름 바꾸기…**가 있다(메뉴 **북마크 > 새 폴더…**도). 마우스를 올리면 이름과 주소가 보인다.
- **페이지 도구**(v0.3.0, 꼭 필요한 Chrome 기능만, ADR-0011): **보기 > 개발자도구**(⌥⌘I)는 지금 보이는 탭의 개발자도구를 별도 창으로 연다(세션을 보는 중이면 그 세션 탭, 보기를 끝내면 닫힘). 내 탭을 오른쪽 클릭하면 링크·이미지·입력 칸에 맞는 메뉴와 **검사**, 세션을 보는 중에는 **화면 캡처**와 **검사**만 나오고 페이지는 오른쪽 클릭을 받지 않는다. ⌘F는 북마크 줄 오른쪽에 찾기 막대(Enter·⌘G 다음, ⇧Enter·⇧⌘G 이전, Esc 닫기). ⌘+·⌘−·⌘0은 50~300% 확대·축소로, 사이트마다 프로필 폴더의 `zoom.json`에 남는다. 확대는 사람 탭 문서에만 넣어 같은 사이트를 연 에이전트 탭은 100% 그대로다. 찾기·확대는 내 탭에만 한다.
- **화면 캡처**(작업 20261201-capture): **보기 > 화면 캡처**(⇧⌘S)나 페이지 빈 곳 오른쪽 클릭 > **화면 캡처**로 지금 보이는 탭(내 탭, 또는 보는 중인 세션 탭)의 보이는 부분을 찍는다. 다운로드 폴더에 `Agent Browser 캡처 <날짜 시각>.png`로 저장하고(같은 초면 ` (2)`를 붙여 덮어쓰지 않음) 클립보드에도 넣은 뒤, 패널에 파일 이름을 알린다. 저장이나 클립보드 복사가 실패하면 그 이유를 알린다. Claude는 이미 있는 `take_screenshot`으로 자기 세션 탭을 찍는다.
- **녹화**(작업 20261201-recording, ADR-0012): **보기 > 녹화 시작**(⌥⇧⌘R, 작업 20261202-shortcuts에서 ⇧⌘R에서 옮김)으로 지금 보이는 내 탭의 화면과 그 탭 소리(마이크 아님)를 MP4(H.264·AAC)로 녹화한다. 녹화 중에는 탭 막대에 빨간 표시와 경과 시간, 녹화하는 탭 제목 앞에 빨간 점이 보이고, 다른 탭이나 세션을 봐도 그 탭을 계속 찍는다. **녹화 중지**(같은 메뉴·⌥⇧⌘R), 그 탭 닫기, 앱 종료 때 다운로드 폴더의 `Agent Browser 녹화 <날짜 시각>.mp4`(덮어쓰지 않음)에 녹화하는 동안 이어 쓰고, 끝나면 패널에 파일 이름을 알린다(앱을 끄며 저장할 때는 창이 닫혀 알림이 없다). 디스크가 차거나 앱이 갑자기 꺼져도 쓴 데까지는 그 파일에 남아 재생된다. 시작하자마자 멈춰 녹화된 것이 없으면 파일을 남기지 않고 그렇게 알린다. 한 번에 하나만, 세션 탭은 녹화하지 않는다. 움직이는 화면은 1시간에 약 2GB. 참석자 동의는 사람이 챙긴다. Linux용 Electron은 MP4 녹화를 지원하지 않아 그 이유만 알린다.
- **사이트 권한**(작업 20261203-site-permissions): 내 탭에서 사이트가 마이크·카메라·화면 공유를 쓰려 하면 북마크 줄 자리에 "허용 / 허용 안 함" 띠가 뜬다. 고른 답은 사이트마다 앱을 끌 때까지 기억한다(화면 공유는 매번 묻고, 허용하면 macOS 고르기 창에서 화면이나 창을 고른다). 사이트의 복사 버튼과 전체 화면(Esc로 나감)은 묻지 않고 된다. 처음 쓸 때 macOS가 이 앱의 마이크·카메라·화면 기록 허용을 한 번 묻는다. 에이전트 탭은 모두 거부하고(전체 화면만 그 탭 안에서), 위치·알림은 지금처럼 거부한다.
- **사내 인증**(작업 20261204-http-auth): 내 탭에서 아이디·비밀번호를 요구하는 사이트(HTTP 기본 인증)나 회사 프록시를 열면 북마크 줄 자리에 입력 띠가 뜬다(요청한 주소, 암호화되지 않은 연결이면 경고). 틀리면 다시 묻고 취소·Esc면 401 페이지. 비밀번호는 저장하지 않고 앱을 켠 동안만 기억한다. 에이전트 탭은 묻지 않는다(다만 사람이 로그인한 뒤에는 에이전트 탭도 그 인증으로 같은 사이트를 연다 — 쿠키 공유와 같은 알려진 한계. 에이전트에게 가는 네트워크 기록에서는 인증 값을 가리지만, 받은 요청 헤더를 화면에 그대로 보여 주는 점검용 페이지가 있는 사이트에서는 에이전트가 그 값을 읽을 수 있다. 반대로 에이전트가 자기 계정 정보를 넣으면 내 탭도 그 계정으로 로그인된 상태가 될 수 있다). 띠가 떠 있는 동안에는 따라 보기가 화면을 옮기지 않고, 페이지가 띄운 새 탭은 뒤쪽에 열린다. 윈도우 계정 자동 로그인(통합 인증)은 아직 없다.
- 패널에서 **보기**를 누르면 왼쪽에 그 세션의 탭이 보인다. 보는 동안 주소창·이동 버튼은 잠기고 페이지를 누르거나 쳐도 에이전트 페이지에 닿지 않는다(휠 스크롤은 된다). **내 탭으로**를 누르면 돌아온다. 에이전트가 다른 탭으로 옮겨 가면(`select_page`) 보는 화면도 그 탭으로 바뀐다.
- **멈추기**를 누르면 그 세션이 바로 끝난다.
- Claude는 붙을 때 MCP 안내로 쓸 때 알아야 할 것(자기 세션의 탭만 보임, 사람 승인, 막힌 도구)을 받는다.
- 앱이 꺼져 있으면 붙이기 명령이 앱을 켠다. 15초 안에 못 켜면 Claude Code에 MCP 연결 실패로 보인다.
- Claude Code 세션이 끝나면 그 세션은 5초 안에 패널에서 사라진다. 강제 종료돼도 같다. 그 세션을 보던 중이면 내 탭으로 돌아온다.
- 사람이 패널에서 그 세션의 **멈추기**를 누르면 그 세션은 더 이상 브라우저를 쓰지 못한다. 다시 쓰려면 Claude Code에서 `/mcp`로 다시 연결한다.

## 동작 방식

```mermaid
flowchart LR
  subgraph CC["Claude Code"]
    A["세션 A"]
    B["세션 B"]
  end
  subgraph APP["Agent Browser 앱"]
    L["런처<br/>원본 CDP를 혼자 쥔다(pipe)"]
    P["CDP 프록시<br/>세션 범위 · 정책 · 승인"]
    subgraph W["사람 창 (창은 이것 하나)"]
      H["내 탭"]
      SA["세션 A 탭 묶음"]
      SB["세션 B 탭 묶음"]
      PN["오른쪽 패널<br/>보기 · 멈추기 · 승인"]
    end
  end
  A -- "MCP (붙이기 명령 + chrome-devtools-mcp)" --> P
  B -- "MCP" --> P
  P --> L
  L -- "--remote-debugging-pipe" --> W
```

- **런처만 원본 CDP를 쥔다.** 브라우저는 `--remote-debugging-pipe`로만 열리고 브라우저 자체의 TCP 디버그 포트는 없다([ADR-0002](docs/adr/0002-launcher-pipe.md)). 세션마다 받는 `browserUrl`은 그 세션 범위로 걸러진 프록시이고, 추측할 수 없는 비밀 경로가 붙는다([ADR-0003](docs/adr/0003-gates-and-secret-path.md)).
- **세션 = 사람 창 안의 탭 묶음.** 세션의 탭은 사람 탭과 같은 자리에 놓이고, 한 번에 하나(내 탭 또는 고른 세션)만 보인다([ADR-0009](docs/adr/0009-sessions-in-human-window.md)).
- **보이지 않아도 일한다.** 화면에 없는 세션도 계속 그려져서 에이전트의 이동·클릭·스크린샷이 멈추지 않는다.

## 안전 장치

| 장치 | 무엇을 막나 |
|---|---|
| **세션 범위** | 세션은 자기 탭만 보고 다룬다. 사람 탭·다른 세션의 탭은 목록에도 없다. |
| **사람 승인** | 에이전트 탭의 폼 제출(POST)·다운로드는 패널에서 허용/거부를 누를 때까지 기다린다. 같은 세션·같은 사이트(프로토콜·호스트·포트)·같은 종류(다운로드는 같은 파일 이름)의 요청은 카드 하나로 묶어 "3건"처럼 보이고, 누를 때 보인 요청들에 한 번에 답한다(출처를 알 수 없는 다운로드는 묶지 않는다). 새 카드가 생기거나, 답한 뒤 그사이 낀 요청이 카드에 남으면 macOS 알림·Dock 아이콘 튀기기로 알리고 Dock 배지에 카드 수를 보인다(알림은 서명 문제로 막힐 수 있어 Dock도 함께 쓴다). 요청마다 10분 동안 답이 없으면 거부한다(`AGENT_BROWSER_APPROVAL_TIMEOUT_MS`로 바꾼다). 에이전트 탭이 다른 화면으로 넘어가 브라우저가 버린 폼 제출과, 취소되거나 끊긴 채 이어 받지 못한 다운로드는 카드에서 저절로 빠진다. |
| **막힌 도구** | 브라우저 전체에 닿는 기능(창 크기, 성능 트레이스, lighthouse, 힙 스냅샷, 화면 녹화)은 막는다. 화면 크기는 `emulate`로 바꾼다. |
| **디버그 포트 없음** | 브라우저의 디버그 포트를 열지 않는다. 바깥에서는 세션별 비밀 경로가 붙은 프록시 주소로만 닿는다. |
| **키보드 보호** | 화면에 없는 에이전트 탭이 키보드 포커스를 가져가면 사람이 쓰던 자리로 돌려준다. 사람이 치던 글자가 에이전트 페이지로 새지 않는다. |
| **외부 전송 끔** | 앱에 넣은 chrome-devtools-mcp는 Google 사용 통계와 CrUX(방문 URL 조회)를 끈 채 돈다. |
| **읽기 전용 보기** | 세션을 지켜보는 동안 주소·이동·새 탭·닫기 명령은 잠긴다(main 쪽에서도 막는다). 에이전트 탭 페이지에는 사람의 클릭·키 입력이 닿지 않고, 에이전트의 CDP 입력만 닿는다. |

<details>
<summary>그냥 Chrome에 원격 디버깅을 켜고 쓰는 것과 무엇이 다른가</summary>

| | 원격 디버깅 Chrome | Agent Browser |
|---|---|---|
| 접속 | 브라우저가 TCP 디버그 포트를 연다 | 브라우저 포트 없음, 런처만 pipe로 접속하고 세션은 비밀 경로 프록시로 |
| 에이전트가 보는 탭 | 브라우저의 모든 탭 | 자기 세션의 탭만 |
| 여러 세션 | 서로의 탭을 보고 건드린다 | 세션마다 격리된 탭 묶음 |
| 폼 제출·다운로드 | 바로 실행 | 사람이 허용해야 진행 |
| 지켜보기 | 창을 직접 찾아야 한다 | 패널에서 세션을 골라 본다 |

</details>

## 알려진 한계

- **서명 없음.** 처음 열 때 우클릭 → 열기가 필요하다. 회사 정책에 따라 아예 안 열릴 수 있다.
- **쿠키는 디스크에 평문으로 저장된다.** 로그인 쿠키 파일(`~/Library/Application Support/agent-browser/Partitions/shared/Cookies`)을 같은 Mac의 다른 프로그램이 읽을 수 있다. 쿠키 암호화는 임시 서명 때문에 업데이트마다 키체인 암호 창이 떠서 아직 켜지 않았다(개선 과제 K6, [ADR-0013](docs/adr/0013-debugger-fuses-and-update-signature.md)).
- **승인은 보조 장치.** `fetch`·XHR로 보내는 요청은 묻지 않는다([ADR-0005](docs/adr/0005-narrow-allowlist-and-gate-all-posts.md)). 에이전트는 사람과 같은 계정으로 움직이고, 실제 계정에서 한 행동은 되돌릴 수 없다.
- **보는 중 휠 스크롤은 막지 못한다.** 세션을 지켜보는 동안 페이지 클릭·키 입력은 에이전트 페이지에 닿지 않지만, 휠로 스크롤하면 에이전트 페이지의 스크롤 위치가 바뀐다([ADR-0009](docs/adr/0009-sessions-in-human-window.md) 결과).
- **창 하나에 묶인다.** 사람 창을 최소화하거나 숨기면 세션 탭의 그리기도 영향을 받을 수 있다(macOS 확인 중).

## 문서

| 문서 | 내용 |
|---|---|
| [`docs/spec.md`](docs/spec.md) | 앱 동작의 정본 |
| [`docs/spec-embedded-sessions.md`](docs/spec-embedded-sessions.md) | 세션을 사람 창 안에 두는 설계 |
| [`docs/spec-claude-attach.md`](docs/spec-claude-attach.md) | Claude Code 붙이기 |
| [`docs/spec-mac-app.md`](docs/spec-mac-app.md) | 묶은 Mac 앱 |
| [`docs/spec-company-setup.md`](docs/spec-company-setup.md) · [`docs/setup.md`](docs/setup.md) | 다른 PC 설치(Claude가 따라 하는 절차) |
| [`docs/adr/`](docs/adr/) | 설계 결정 기록 |

## 개발

```sh
npm install
npm test            # build → Vitest → Playwright E2E (단위가 실패해도 E2E까지 돈다)
npm run test:e2e    # build → Playwright E2E만
npm run lint        # eslint + tsc
npm run dist        # release/Agent-Browser-<버전>-arm64.dmg
npm run test:dist   # 묶은 앱 확인(실제 창이 뜬다)
```

Linux에서는 macOS 전용 단위 시험(설치 스크립트 등)이 실패하는 것이 정상이다. 화면이 필요한 E2E는 `xvfb-run`과 `AB_TEST_SHOW=1`로 창을 띄워 돌린다(CI와 같다).

**릴리스:** `package.json`(과 lock)의 버전을 올려 main에 합친 뒤 `git tag v<버전> && git push origin v<버전>`. GitHub Actions(macOS arm64)가 시험을 통과하면 dmg와 `install-mac.sh`를 Release에 올린다([`.github/workflows/release.yml`](.github/workflows/release.yml)). Actions 화면의 Run workflow로도 된다.

<details>
<summary>제어 API로 직접 붙이기</summary>

프로필 폴더(`~/Library/Application Support/agent-browser`)의 `control.json`에 적힌 포트와 토큰을 쓴다. 모든 요청에 `Authorization: Bearer <token>` 헤더가 필요하다.

| 요청 | 결과 |
|---|---|
| `POST /sessions?label=<이름>` | `{id, browserUrl, label}` (이름은 없어도 된다) |
| `POST /sessions?hold=1` | 첫 줄로 같은 정보를 주고, 연결이 끊기면 그 세션을 닫는다 |
| `GET /sessions` | 살아 있는 세션 목록 `{sessions: [{id, label}]}` (browserUrl은 주지 않는다) |
| `DELETE /sessions/<id>` | 세션을 닫는다 |

</details>

## 라이선스

사내용이며 공개 라이선스는 없다(`UNLICENSED`).
