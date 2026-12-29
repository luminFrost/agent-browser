# Agent Browser
여러 Claude Code 세션이 내 브라우저를 내 로그인 그대로 나눠 쓴다. 세션은 사람 창 안에서 자기 탭만 본다.

![세션 보기](docs/images/readme-viewing.png)

## 빠른 시작
Apple Silicon Mac용.
1. [최신 Release](https://github.com/luminFrost/agent-browser/releases/latest)의 dmg를 설치하고 우클릭 → 열기로 연다.
2. Claude Code에 연결한다.
```sh
claude mcp add --scope user agent-browser -- "/Applications/Agent Browser.app/Contents/Resources/agent-browser-mcp"
```
3. 앱에서 로그인한다.

업데이트: 1시간마다 확인하고 **업데이트** 버튼을 보인다. 메뉴: **업데이트 확인…**. 끄기: `settings.json`의 `"updateCheck": false` 또는 `AGENT_BROWSER_UPDATE_CHECK=off`. 알림: Watch → Releases.
```sh
defaults read "/Applications/Agent Browser.app/Contents/Info" CFBundleShortVersionString
```

## 쓰는 법
"agent-browser로 example.com 열어 줘"
- 패널에서 보기·멈추기·폼 제출과 다운로드 승인을 한다.
- 북마크는 **파일에서 가져오기…**, **파일로 내보내기…**로 옮긴다.
- 한계: `fetch` 전송은 묻지 않는다. 쿠키는 평문으로 저장된다.

## 문서·개발
[설치](docs/setup.md) · [확인표](docs/company-pc-check.md) · [설계](docs/spec.md)
`npm install`, `npm test`, `npm run test:e2e`. Linux에서는 macOS 전용 시험이 실패한다.
