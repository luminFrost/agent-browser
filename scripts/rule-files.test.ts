// 규칙 파일에는 앞으로 지킬 것만 둔다. 작업 내역·이유·날짜는 이력 문서에 따로 적는다.
// 작업을 끝낼 때 도구나 사람이 규칙 파일에 내역을 덧붙이면 여기서 실패한다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const LIMIT = 1000;
const tracked = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const RULES = tracked.filter((f) => f === 'CLAUDE.md' || /^\.claude\/rules\//.test(f) || /^\.aif\/(overrides\/|plan-questions\.md$)/.test(f));

/** 작업 내역으로 보는 글: 날짜, 작업·개선·PR 번호, 앱 버전, 검증 회차, 출처, 누가 정했는지 */
const HISTORY = /\b20\d{2}-\d{2}-\d{2}\b|\b20\d{6}-[a-z]|\bI-0\d{2}\b|\bPR ?#\d|\bv\d+\.\d+|\d+(?:[~·]\d+)?회차|출처:|사람 결정|FAIL(?:함|했|\))/;
const historyLines = (text: string) => text.split('\n').filter((l) => HISTORY.test(l));

describe('규칙과 이력 나누기', () => {
  it('검사가 덧붙은 작업 내역을 모두 잡고, 규칙 문장은 잡지 않는다', () => {
    for (const line of [
      '- 어느 브랜치로 전달하나? (출처: 20261208-public-cleanup, 기획 누락)',
      '- 경계는 허용 목록으로 시작한다(검증 1회차 FAIL).',
      '- 이것이 없어 검증 1~3회차가 막혔다',
      '- 표를 먼저 적는다 (같은 기준이 5회 FAIL)',
      '## 자체 검사 (2026-11-30 사람 결정)',
      '- 개선 I-016을 반영',
      '- PR #31에서 바뀜',
      '- v0.2.8부터 바뀜',
    ]) expect(historyLines(line), line).toHaveLength(1);
    for (const line of ['- 같은 기준이 두 번 FAIL하면 사람에게 묻는다.', '- TCP 디버그 포트를 쓰지 않는다(ADR-0002).', '- 닫힌 작업을 고친 커밋에는 `Task: <ID>`를 붙인다.']) {
      expect(historyLines(line), line).toEqual([]);
    }
  });

  it('규칙 파일에 작업 내역이 없다', () => {
    expect(RULES, '전제: 규칙 파일을 찾았다').toEqual(expect.arrayContaining(['CLAUDE.md', '.claude/rules/aif/dev.md', '.aif/plan-questions.md', '.aif/overrides/work.md']));
    for (const f of RULES) expect(historyLines(readFileSync(join(ROOT, f), 'utf8')), `${f}: 내역은 이력 문서로 옮긴다`).toEqual([]);
  });

  it(`공개 문서와 규칙 파일은 하나에 ${LIMIT}자를 넘지 않는다`, () => {
    const over = tracked.map((f) => [f, [...readFileSync(join(ROOT, f), 'utf8')].length] as const).filter(([, n]) => n > LIMIT);
    expect(over, '덧붙이지 말고 있는 줄에 합치거나 필요 없는 줄을 뺀다').toEqual([]);
  });
});
