// 공개 저장소에는 설치·사용에 필요한 것만 둔다(사람 결정 2026-12-08).
// 개발 기록·규칙 파일이 다시 커밋되거나, 공개 문서·묶은 앱에 개발용 글(작업 번호·내부 문서 이름)이 들어가면 실패한다
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);

/** 공개해도 되는 최상위 항목 */
const TOP = new Set(['.github', '.gitignore', 'CLAUDE.md', 'README.md', 'docs', 'eslint.config.mjs', 'package-lock.json', 'package.json',
  'playwright.config.ts', 'playwright.dist.config.ts', 'resources', 'scripts', 'src', 'tests', 'tsconfig.build.json', 'tsconfig.json', 'vitest.config.ts']);
/** docs 안에서 공개해도 되는 것: 설치 절차, 회사 PC 확인표, README 그림 */
const DOCS = [/^docs\/setup\.md$/, /^docs\/company-pc-check\.md$/, /^docs\/images\/[^/]+$/];
/** 묶은 앱에 있으면 안 되는 개발용 글(작업 번호·내부 문서 이름) */
const DEV_REF = /(작업|카드) 20\d{6}|\bI-0\d{2}\b|\bADR-\d{4}\b|spec-[a-z-]+\.md/;
/** 공개 문서에는 시험용 환경 변수도 적지 않는다(앱 코드의 시험용 변수는 묶은 앱에서 꺼져 있다) */
const DEV_TEXT = new RegExp(`${DEV_REF.source}|AGENT_BROWSER_TEST_|\\bAB_TEST_`);
const PUBLIC_DOCS = ['README.md', 'CLAUDE.md', 'docs/setup.md', 'docs/company-pc-check.md'];

describe('공개 저장소 정리 (P1~P5)', () => {
  it('P1 추적 파일이 공개 허용 목록 안에 있다(개발 기록·규칙 파일이 다시 커밋되지 않는다)', () => {
    const outside = tracked.filter((f) => !TOP.has(f.split('/')[0]) || (f.startsWith('docs/') && !DOCS.some((re) => re.test(f))));
    expect(outside).toEqual([]);
  });

  it('P3 공개 문서에 개발용 글(작업 번호·내부 문서 이름·시험용 환경 변수)이 없다', () => {
    for (const f of PUBLIC_DOCS) {
      const hits = readFileSync(join(ROOT, f), 'utf8').split('\n').filter((l) => DEV_TEXT.test(l));
      expect(hits, f).toEqual([]);
    }
  });

  it('P3 공개 문서의 상대 링크는 모두 추적되는 파일·폴더를 가리킨다', () => {
    const dirs = new Set(tracked.flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
    for (const f of PUBLIC_DOCS) {
      for (const [, target] of readFileSync(join(ROOT, f), 'utf8').matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z]+:/.test(target)) continue; // http(s)·mailto 등 바깥 주소
        const path = normalize(join(dirname(f), target)).replace(/\/$/, '');
        expect(tracked.includes(path) || dirs.has(path), `${f} → ${target}`).toBe(true);
      }
    }
  });

  it('P4·P5 묶은 앱 코드(dist의 js·html·css)에 주석과 개발용 글이 없다', () => {
    expect(existsSync(join(ROOT, 'dist')), '전제: 빌드된 dist가 있다(npm test는 build 뒤 돈다)').toBe(true);
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|html|css)$/.test(n)) files.push(p); } };
    walk(join(ROOT, 'dist'));
    expect(files.length, '전제: 묶을 파일이 있다').toBeGreaterThan(10);
    const bad = files.flatMap((p) => readFileSync(p, 'utf8').split('\n').filter((l) => DEV_REF.test(l) || (/^\s*(\/\/|\/\*|<!--)/.test(l) && !l.startsWith('//# sourceMappingURL='))).map((l) => `${p.slice(ROOT.length + 1)}: ${l.trim().slice(0, 80)}`));
    expect(bad.slice(0, 20)).toEqual([]);
  });
});
