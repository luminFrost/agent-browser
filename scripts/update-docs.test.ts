// 카드 20261123-update-notice U4: 앱 안 업데이트를 사람·Claude가 문서로 알 수 있는지(검증 2회차: 문서를 지워도 시험이 통과하던 빈틈)
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');

// 옛 확인표는 공개하지 않으므로(공개 저장소 정리 2026-12-08) 지금 확인표로 같은 내용을 확인한다
describe('앱 안 업데이트 문서 (U4)', () => {
  it('ADR-0010이 있고 끄는 법 두 가지(설정 파일·환경 변수), 1시간 간격과 "업데이트 확인…" 메뉴를 적고 6시간은 남기지 않는다', () => {
    expect(existsSync(join(ROOT, 'docs', 'adr', '0010-in-app-update.md'))).toBe(true);
    const adr = read('docs', 'adr', '0010-in-app-update.md');
    expect(adr).toContain('"updateCheck": false');
    expect(adr).toContain('AGENT_BROWSER_UPDATE_CHECK=off');
    expect(adr).toContain('1시간');
    expect(adr).toContain('업데이트 확인…');
    expect(adr).not.toContain('6시간');
  });
  it('README가 업데이트 버튼과 끄는 법 두 가지(설정 파일·환경 변수)를 적는다', () => {
    const readme = read('README.md');
    expect(readme).toContain('**업데이트**');
    expect(readme).toContain('"updateCheck": false');
    expect(readme).toContain('AGENT_BROWSER_UPDATE_CHECK=off');
  });
  it('setup.md가 앱 안 업데이트(패널의 업데이트 버튼)를 가리킨다', () => {
    expect(read('docs', 'setup.md')).toMatch(/새 버전을 알리고 패널의 \*\*업데이트\*\* 버튼/);
  });
  it('회사 PC 확인표에 12장(테마·업데이트·업데이트 확인 메뉴·탭 크기·단축키·북마크)이 있다', () => {
    const check = read('docs', 'company-pc-check.md');
    expect(check).toMatch(/^## 12\. v0\.2\.4~v0\.2\.10에서 바뀐 것/m);
    for (const id of ['12-1', '12-4', '12-5', '12-6', '12-7', '12-8', '12-9', '12-10', '12-11', '12-12', '12-13']) expect(check).toMatch(new RegExp(`^\\| ${id} \\|`, 'm'));
  });
  it('README가 1시간 간격과 "업데이트 확인…" 메뉴를 적고 6시간은 남기지 않는다', () => {
    const text = read('README.md');
    expect(text).toContain('1시간');
    expect(text).toContain('업데이트 확인…');
    expect(text).not.toContain('6시간');
  });
  it('README와 확인표가 북마크 파일 가져오기·내보내기를 적는다', () => {
    for (const text of [read('README.md'), read('docs', 'company-pc-check.md')]) {
      expect(text).toContain('파일에서 가져오기…');
      expect(text).toContain('파일로 내보내기…');
    }
  });
});
