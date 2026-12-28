# 설치 절차 (Claude Code가 따라 한다)
arm64, macOS 13 이상, `claude`가 필요하다. 없거나 실패하면 멈추고 출력을 사람에게 보여 준다. 다른 설정과 프로필은 건드리지 않는다.

## 2-가. Release로 설치
```sh
rm -rf /tmp/agent-browser-release && mkdir /tmp/agent-browser-release
gh release download --repo luminFrost/agent-browser --dir /tmp/agent-browser-release --pattern 'Agent-Browser-*-arm64.dmg' --pattern 'install-mac.sh'
bash /tmp/agent-browser-release/install-mac.sh --from-dmg /tmp/agent-browser-release/Agent-Browser-*-arm64.dmg
```
`gh`가 없으면 사람에게 받아 달라고 한다.

## 2-나. 소스로 설치
`scripts/install-mac.sh` (Node 22 이상)

## 3. 확인
`claude mcp list`에 Connected. 사람에게 앱 열기(막히면 우클릭 → 열기), 로그인, `/mcp` 재연결을 부탁한다.

## 업데이트
```sh
defaults read "/Applications/Agent Browser.app/Contents/Info" CFBundleShortVersionString
gh release view --repo luminFrost/agent-browser
```
다르면 앱을 끄고 2-가를 다시 한다. 앱도 새 버전을 알리고 패널의 **업데이트** 버튼으로 바꾼다. 뒤이어 [확인표](company-pc-check.md)로 본다.

## Release 올리기
[release.md](release.md)

## 쓸 때
세션 탭은 사람 창 안에 있다. 로그인은 사람에게 맡긴다. 패널에서 멈추기를 누르면 끝난다.
