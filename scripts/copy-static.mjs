// 렌더러의 정적 파일(html, css)을 dist로 복사한다. tsc는 .ts만 옮긴다.
// 묶은 앱에 개발용 주석이 남지 않게 html·css 주석은 빼고 쓴다(tsc는 removeComments로 뺀다)
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const from = 'src/browser/renderer';
const to = 'dist/browser/renderer';
if (existsSync(from)) {
  cpSync(from, to, { recursive: true, filter: (p) => !p.endsWith('.ts') });
  const strip = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) strip(p);
      else if (name.endsWith('.css')) writeFileSync(p, readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n{3,}/g, '\n\n'));
      else if (name.endsWith('.html')) writeFileSync(p, readFileSync(p, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n'));
    }
  };
  strip(to);
}
