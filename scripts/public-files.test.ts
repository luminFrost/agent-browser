// 공개 저장소는 공개 프로젝트 관례를 따른다(사람 결정 2026-12-08): 설치·사용 문서와 개발 규칙·설계 문서는 공개,
// 작업 기록·검증 보고·작업별 목표 문서는 이 PC에만. 그것이 다시 커밋되거나, 공개 문서·묶은 앱에 작업 번호가 들어가면 실패한다
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);

/** 공개해도 되는 최상위 항목 */
const TOP = new Set(['.aif', '.claude', '.github', '.gitignore', 'CLAUDE.md', 'README.md', 'docs', 'eslint.config.mjs', 'package-lock.json', 'package.json',
  'playwright.config.ts', 'playwright.dist.config.ts', 'resources', 'scripts', 'src', 'tests', 'tsconfig.build.json', 'tsconfig.json', 'vitest.config.ts']);
/** docs 안에서 공개해도 되는 것: 설치 절차, Release 올리기 절차, 회사 PC 확인표, README 그림, 설계 문서 */
const DOCS = [/^docs\/setup\.md$/, /^docs\/release\.md$/, /^docs\/company-pc-check\.md$/, /^docs\/images\/[^/]+$/, /^docs\/spec\.md$/, /^docs\/design\.md$/, /^docs\/adr\/[^/]+\.md$/, /^docs\/adr\/\.gitkeep$/];
/** 개발 도구 설정 중 공개하는 것(작업 기록·대화 기록·개인 설정은 아님) */
const TOOLS = [/^\.aif\/config\.yaml$/, /^\.aif\/plan-questions\.md$/, /^\.aif\/githooks\/[^/]+$/, /^\.aif\/overrides\/[^/]+\.md$/, /^\.claude\/settings\.json$/, /^\.claude\/rules\/.+\.md$/];
/** 묶은 앱에 있으면 안 되는 개발용 글(작업 번호·내부 문서 이름) */
const DEV_REF = /\b20\d{6}-[a-z]|\bI-0\d{2}\b|\bADR-\d{4}\b|\bspec-[a-z]+(?:-[a-z]+)*\b/;
/** 사용자 문서에는 설계 문서 번호·시험용 환경 변수도 적지 않는다(앱 코드의 시험용 변수는 묶은 앱에서 꺼져 있다) */
const DEV_TEXT = new RegExp(`${DEV_REF.source}|AGENT_BROWSER_TEST_|\\bAB_TEST_`);
/** 개발 문서(규칙·설계)는 설계 문서 번호를 쓰되, 공개하지 않는 작업 기록·작업 번호는 가리키지 않는다 */
const PRIVATE_REF = /\b20\d{6}-[a-z]|\bI-0\d{2}\b|\bspec-[a-z]+(?:-[a-z]+)*\b|docs\/(verify|aif|audit)\/|docs\/(tasks|progress)\.md/;
const USER_DOCS = ['README.md', 'docs/setup.md', 'docs/release.md', 'docs/company-pc-check.md'];
const DEV_DOCS = ['CLAUDE.md', 'docs/spec.md', 'docs/design.md', ...tracked.filter((f) => /^docs\/adr\/.+\.md$/.test(f) || /^\.github\/workflows\/.+\.yml$/.test(f))];
const PUBLIC_DOCS = [...USER_DOCS, ...DEV_DOCS];

describe('공개 저장소 정리 (P1~P5)', () => {
  it('P1 추적 파일이 공개 허용 목록 안에 있다(개발 기록·규칙 파일이 다시 커밋되지 않는다)', () => {
    const outside = tracked.filter((f) => !TOP.has(f.split('/')[0])
      || (f.startsWith('docs/') && !DOCS.some((re) => re.test(f)))
      || (/^\.(aif|claude)\//.test(f) && !TOOLS.some((re) => re.test(f))));
    expect(outside).toEqual([]);
  });

  it('P3 사용자 문서에 개발용 글(작업 번호·설계 문서 번호·시험용 환경 변수)이 없고, 개발 문서는 공개하지 않는 작업 기록·작업 번호를 가리키지 않는다', () => {
    for (const [docs, re] of [[USER_DOCS, DEV_TEXT], [DEV_DOCS, PRIVATE_REF]] as const) {
      for (const f of docs) {
        const hits = readFileSync(join(ROOT, f), 'utf8').split('\n').filter((l) => re.test(l));
        expect(hits, f).toEqual([]);
      }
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
