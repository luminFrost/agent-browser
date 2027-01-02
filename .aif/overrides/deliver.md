<!-- 이 프로젝트에서 deliver 단계를 바꿀 내용을 쓴다. 비워 두면 스타터 그대로. 고정 항목(core/lifecycle.md)은 바꿀 수 없다. -->

## PR을 올리는 차례
1. `.aif/overrides/work.md`의 확인 명령을 본다. 종료 코드가 0이 아니면 멈춘다.
2. `git fetch` 뒤 `git merge-tree --write-tree origin/main HEAD`로 충돌을 본다. 있으면 해결하고 1부터 다시 한다.
3. 사람에게 물어 승인을 받은 뒤 브랜치를 올리고 PR을 연다.
4. `gh pr checks <번호> --watch`가 통과하고 `gh pr view <번호> --json mergeStateStatus`가 CLEAN인지 본다. 아니면 병합을 부탁하지 않고, 고친 뒤 1부터 다시 한다.
5. 병합은 사람이 한다.
