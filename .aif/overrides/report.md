<!-- 이 프로젝트에서 report 단계를 바꿀 내용. 고정 항목(core/lifecycle.md)은 바꿀 수 없다. -->

## 규칙과 이력을 나눈다
규칙 파일은 `CLAUDE.md`, `.claude/rules/`, `.aif/overrides/`, `.aif/plan-questions.md`이다. 앞으로 지킬 것만 둔다.
1. 작업 내역·원인·날짜·작업 번호는 이 PC의 `docs/aif/rule-history.md`에만 적는다.
2. 규칙은 다음 세 가지가 모두 맞을 때만 더한다. 아니면 이력에만 남긴다.
   - 다른 작업에서도 다시 생길 일이다.
   - 시험이나 코드로 막을 수 없다. 막을 수 있으면 시험을 만든다.
   - 있는 규칙에 없다. 비슷한 줄이 있으면 새 줄 대신 그 줄을 고친다.
3. 규칙은 한 줄로, 할 일만 쓴다.
4. `aif report`가 `.aif/plan-questions.md` 끝에 출처가 붙은 줄을 덧붙이면, 그 줄을 이력으로 옮기고 필요한 질문만 있는 줄에 합친다.
5. `npx vitest run scripts/rule-files.test.ts`가 통과한 뒤 커밋한다.
