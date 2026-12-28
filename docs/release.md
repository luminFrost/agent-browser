# Release 올리기
1. `package.json`과 lock의 버전을 올려 main에 합치고 `v<버전>` 태그를 올린다. CI가 시험 뒤 dmg를 올린다.
2. 같은 버전으로 다시 올리지 않는다. dmg 없는 Release만 남았으면 `gh release delete v<버전> --repo luminFrost/agent-browser --yes` 뒤 다시 돌린다.
3. 사람이 이 Mac에서 서명한다. 서명 전에는 앱이 알리지 않는다.
```sh
export GH_REPO=luminFrost/agent-browser
D=$(mktemp -d); F=$D/Agent-Browser-<버전>-arm64.dmg
gh release download v<버전> -D $D -p '*.dmg'
TAG_SHA=$(gh api repos/luminFrost/agent-browser/commits/v<버전> --jq .sha)
RUN=$(gh run list -w release.yml --commit "$TAG_SHA" --status success -L 1 --json databaseId --jq '.[0].databaseId')
SHA=$(gh run view $RUN --log | grep -oE 'dmg SHA-256: [0-9a-f]{64}' | head -1 | cut -d' ' -f3)
node scripts/update-signing.mjs sign $F --sha256 "$SHA"
gh release upload v<버전> $D/Agent-Browser-<버전>-arm64.dmg.sig
```
지문이 다르면 서명하지 않는다. 키 `~/.config/agent-browser/update-signing-key.pem`은 저장소에 올리지 않는다. 처음 한 번 `node scripts/update-signing.mjs keygen`.
