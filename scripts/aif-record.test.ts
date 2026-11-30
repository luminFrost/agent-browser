// aif 기록 계산(작업 20261130-aif-record-fixes): 완료 기준 세기, 그만둔 작업의 시간 자르기, AI 시간 짝짓기.
// 임시 폴더에 가짜 프로젝트를 만들고 이 저장소의 aif.mjs로 기록을 만든 뒤 장부(ledger.csv)·분석(analysis.json) 값을 본다.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const AIF = join(ROOT, '.aif', 'framework', 'bin', 'aif.mjs');

interface Ev { ts: string; type: string; session_id?: string | null; data?: Record<string, unknown> }
const at = (hhmm: string) => `2026-11-20T${hhmm}:00.000+09:00`;

/** 가짜 프로젝트에 작업 하나를 만들고 기록을 만든다. 장부 행과 분석 결과를 돌려준다 */
function record(card: string, events: Ev[], extra: string[] = []): { row: Record<string, string>; analysis: { efficiency: { active_minutes: number; total_minutes: number; ai_minutes: number; phases: { phase: string; wall_minutes: number }[] } } } {
  const dir = mkdtempSync(join(tmpdir(), 'aif-rec-'));
  mkdirSync(join(dir, '.aif'), { recursive: true });
  copyFileSync(join(ROOT, '.aif', 'config.yaml'), join(dir, '.aif', 'config.yaml'));
  symlinkSync(join(ROOT, '.aif', 'framework'), join(dir, '.aif', 'framework'));
  const id = 'zz-case';
  const task = join(dir, '.aif', 'tasks', id);
  mkdirSync(task, { recursive: true });
  writeFileSync(join(task, 'card.md'), card);
  const all: Ev[] = [{ ts: at('10:00'), type: 'task.start', data: { route: 'light', size: 'S' } }, ...events];
  writeFileSync(join(task, 'events.jsonl'), all.map((e) => JSON.stringify({ task: id, route: 'light', phase: 'work', session_id: null, data: {}, ...e })).join('\n') + '\n');
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir, AIF_NOW: at('12:00') };
  execFileSync(process.execPath, [AIF, ...(extra.length ? extra : ['close', id])], { cwd: dir, env, stdio: 'ignore' });
  const [head, ...rows] = readFileSync(join(dir, 'docs', 'aif', 'ledger.csv'), 'utf8').trim().split('\n');
  const cols = head.split(',');
  const line = rows.find((r) => r.startsWith(id + ','))!;
  // 제목에 쉼표가 없는 가짜 카드만 쓰므로 단순 분할로 충분하다
  const row = Object.fromEntries(line.split(',').map((v, i) => [cols[i], v]));
  return { row, analysis: JSON.parse(readFileSync(join(task, 'analysis.json'), 'utf8')) };
}
const criteria = (card: string) => Number(record(card, [{ ts: at('10:05'), type: 'tool' }]).row.criteria);

describe('완료 기준 세기', () => {
  it('## 완료 기준 아래 ### 하위 절과 인수 사례 표를 모두 세고, 다른 절의 체크는 세지 않는다', () => {
    expect(criteria('# 카드\n\n## 완료 기준\n- [ ] 하나\n### 기능\n- [ ] 둘\n- [ ] 셋\n### 문서\n- [ ] 넷\n\n## 인수 사례\n| # | 사례 |\n|---|---|\n| U1 | a |\n| U2 | b |\n\n## 범위\n- [ ] 세지 않음\n')).toBe(6);
  });
  it('S 카드의 "완료 기준:" 줄과 같은 기준을 ## 절에 다시 적어도 한 번만 센다', () => {
    expect(criteria('# 카드\n완료 기준:\n- [ ] 가\n- [ ] 나\n- [ ] 다\n\n## 완료 기준\n- [ ] 가\n- [ ] 나\n- [ ] 다\n')).toBe(3);
  });
  it('### 완료 기준도 기준 절이다', () => {
    expect(criteria('# 카드\n\n## 목표\n설명\n### 완료 기준\n- [ ] 1\n- [ ] 2\n- [ ] 3\n- [ ] 4\n')).toBe(4);
  });
  it('"기준이 아니다"라고 밝힌 절은 따로 있든 기준 절 안에 있든 세지 않는다', () => {
    expect(criteria('# 카드\n\n## 완료 기준\n- [ ] 1\n- [ ] 2\n\n## 상한 (완료 기준이 아니다)\n- [ ] 30분\n')).toBe(2);
    expect(criteria('# 카드\n\n## 완료 기준\n- [ ] 1\n- [ ] 2\n- [ ] 3\n### 상한 (완료 기준이 아니다)\n- [ ] 시간\n- [ ] 토큰\n')).toBe(3);
  });
  it('기준 머리나 하위 절에 "제외"·"not"이 들어 있다는 것만으로 빼지 않는다', () => {
    expect(criteria('# 카드\n\n## 완료 기준 (문서 제외)\n- [ ] 1\n- [ ] 2\n')).toBe(2);
    expect(criteria('# 카드\n\n## Acceptance criteria (do not skip)\n- [ ] 1\n### 로그인하지 않은 경우\n- [ ] 2\n')).toBe(2);
  });
  it('검증 결과 표에 같은 번호(R1)가 다시 나와도 한 번만 센다', () => {
    expect(criteria('# 카드\n\n## 요구사항과 인수 사례\n| # | x |\n|---|---|\n| R1 | a |\n| R2 | a |\n### 검증\n| R1 | PASS |\n')).toBe(2);
  });
  it('CRLF 줄바꿈 문서도 센다', () => {
    expect(criteria('# 카드\r\n\r\n## 요구사항과 인수 사례\r\n| R1 | a |\r\n| R2 | a |\r\n- [ ] 셋\r\n')).toBe(3);
  });
  it('코드 블록(``` · ~~~ · ````) 안의 줄은 머리·체크·표·"완료 기준:" 어느 것으로도 세지 않는다', () => {
    expect(criteria('# 카드\n\n## 완료 기준\n- [ ] 1\n```md\n# 설치\n- [ ] 예시\n| R9 | 예시 |\n```\n- [ ] 2\n')).toBe(2);
    expect(criteria('# 카드\n\n## 완료 기준\n- [ ] 1\n~~~\n```\n- [ ] 예시\n~~~\n- [ ] 2\n````\n```\n## 가짜\n````\n- [ ] 3\n')).toBe(3);
    expect(criteria('# 카드\n\n## 범위\n```\n완료 기준:\n- [ ] 예시\n```\n- [ ] 범위 항목\n')).toBe(0);
  });
});

describe('그만둔 작업과 AI 시간', () => {
  it('그만둔 시각 뒤에 남은 이벤트(단계 포함)는 시간에 넣지 않는다', () => {
    const evs: Ev[] = [{ ts: at('10:01'), type: 'phase', data: { to: 'work' } }];
    for (let m = 2; m < 30; m += 3) evs.push({ ts: at(`10:${String(m).padStart(2, '0')}`), type: 'tool' });
    evs.push({ ts: at('11:00'), type: 'phase', data: { to: 'verify' } });
    for (let m = 1; m < 50; m += 3) evs.push({ ts: at(`11:${String(m).padStart(2, '0')}`), type: 'tool' });
    const { analysis } = record('# 카드\n', evs, ['task', 'abandon', 'zz-case', '--at', at('10:30')]);
    expect(analysis.efficiency.total_minutes).toBe(30);
    expect(analysis.efficiency.phases.map((p) => p.phase)).toEqual(['work']);
  });
  it('AI 시간은 같은 세션의 바로 다음 턴까지다(같은 밀리초의 턴, 다른 세션의 턴에 이어 붙이지 않는다)', () => {
    const evs: Ev[] = [];
    // 세션 A: 10:01 프롬프트 → 같은 시각 턴(0분). 10:10 프롬프트 → 10:14 턴(4분)
    evs.push({ ts: at('10:01'), type: 'prompt', session_id: 'A', data: { text: 'a1' } }, { ts: at('10:01'), type: 'turn', session_id: 'A' });
    for (const m of ['10', '11', '12', '13']) evs.push({ ts: at(`10:${m}`), type: 'tool', session_id: 'A' });
    evs.push({ ts: at('10:10'), type: 'prompt', session_id: 'A', data: { text: 'a2' } }, { ts: at('10:14'), type: 'turn', session_id: 'A' });
    // 세션 B의 턴이 A의 두 번째 프롬프트 사이에 끼어도 A의 짝이 아니다
    evs.push({ ts: at('10:11'), type: 'turn', session_id: 'B' });
    const { analysis } = record('# 카드\n', evs);
    expect(analysis.efficiency.ai_minutes).toBe(4);
  });
  it('그만둘 때 턴 기록이 없으면 그 프롬프트의 AI 시간은 그만둔 시각까지다', () => {
    const evs: Ev[] = [{ ts: at('10:05'), type: 'prompt', session_id: 'A', data: { text: 'x' } }];
    for (let m = 6; m <= 20; m += 2) evs.push({ ts: at(`10:${String(m).padStart(2, '0')}`), type: 'tool', session_id: 'A' });
    const { analysis } = record('# 카드\n', evs, ['task', 'abandon', 'zz-case', '--at', at('10:20')]);
    expect(analysis.efficiency.ai_minutes).toBe(15);
  });
});
