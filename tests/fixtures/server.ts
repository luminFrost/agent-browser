import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface TestServer {
  base: string;
  /** 서버가 받은 요청 기록 ("METHOD /path") */
  hits: string[];
  close(): Promise<void>;
}

const html = (title: string, body: string) => `<!doctype html><title>${title}</title><body>${body}</body>`;

/** 기본 인증 시험 계정(작업 20261204-http-auth). 시험 전용 값이다 */
export const AUTH_USER = 'hr-user';
export const AUTH_PASSWORD = 'pw-7f3k-only-in-tests';
/** Authorization 헤더가 시험 계정이면 true, 없으면 undefined, 틀리면 false */
const basicOk = (header: string | undefined): boolean | undefined => {
  if (!header?.startsWith('Basic ')) return undefined;
  return Buffer.from(header.slice(6), 'base64').toString() === `${AUTH_USER}:${AUTH_PASSWORD}`;
};

const readBody = (req: IncomingMessage) => new Promise<string>((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => ok(b)); });

/** 로컬 테스트 서버. 127.0.0.1의 빈 포트에 뜬다. */
export async function startTestServer(): Promise<TestServer> {
  const hits: string[] = [];
  const server: Server = createServer(async (req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const url = new URL(req.url ?? '/', 'http://x');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    const cookies = req.headers.cookie ?? '';
    switch (url.pathname) {
      case '/csp':
        res.setHeader('content-security-policy', "img-src 'none'; report-uri /csp-report");
        return res.end(html('CSP', '<img src="/blocked.png">'));
      case '/csp-report': await readBody(req); res.statusCode = 204; return res.end();
      case '/widgets': return res.end(html('Widgets', `
        <label>name <input id="name"></label>
        <button id="go" onclick="document.getElementById('out').textContent = 'hello ' + document.getElementById('name').value">go</button>
        <button id="alert" onclick="document.getElementById('out').textContent = String(confirm('ok?'))">ask</button>
        <a id="to-b" href="/b">to b</a>
        <input id="file" type="file">
        <p id="out"></p>
        <script>console.log('widgets ready')</script>`));
      // 카드 20261122-agent-input-lock: 왼쪽 위(1px 점 자리)부터 덮는 입력 칸과 사건 기록
      case '/input': return res.end(html('Input', '<input id="i" style="position:fixed;left:0;top:0;width:100%;height:120px;margin:0;border:0"><script>window.ev = []; for (const t of ["mousedown", "keydown"]) addEventListener(t, () => ev.push(t), true);</script>'));
      // 카드 20261127-page-devtools: 오른쪽 클릭 메뉴 자리(링크 0,0~200,40 / 이미지 0,60~40,100 / 입력 칸 0,120~200,150 / 빈 곳 300,300). 받은 이벤트를 ev에 적는다
      case '/menu': return res.end(html('Menu', '<a id="l" href="/b" style="position:fixed;left:0;top:0;width:200px;height:40px;display:block">link</a><img id="img" src="/icon.png" style="position:fixed;left:0;top:60px;width:40px;height:40px"><input id="t" style="position:fixed;left:0;top:120px;width:200px;height:30px"><script>window.ev = []; for (const t of ["contextmenu", "mousedown"]) addEventListener(t, () => ev.push(t), true);</script>'));
      // 한 가지 색으로 칠한 페이지(작업 20261201-capture: 캡처 그림의 색 확인). c는 16진 6자리
      case '/color': {
        const c = /^[0-9a-f]{6}$/i.test(url.searchParams.get('c') ?? '') ? url.searchParams.get('c') : 'ffffff';
        return res.end(html(`Color ${c}`, `<style>html,body{margin:0;height:100%;background:#${c}}</style>`));
      }
      // 작업 20261201-recording: 1초마다 빨강·초록·파랑·노랑으로 바뀌는 그림(requestAnimationFrame, 숨으면 늦춰지는 쪽)과
      // tone=1이면 일정한 소리(440Hz). window.toneState는 소리 상태(running이어야 소리가 난다)
      case '/rec': {
        const tone = url.searchParams.get('tone') === '1';
        return res.end(html(tone ? 'Rec tone' : 'Rec silent', `<style>html,body{margin:0;height:100%}</style><canvas id="c" width="64" height="64" style="display:block;width:100%;height:100%"></canvas><script>
const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00']; const g = document.getElementById('c').getContext('2d'); const t0 = performance.now(); let last = -1;
function paint() { const i = Math.floor((performance.now() - t0) / 1000); if (i !== last) { last = i; g.fillStyle = colors[i % 4]; g.fillRect(0, 0, 64, 64); } requestAnimationFrame(paint); }
paint();
window.toneState = 'none';
${tone ? "const a = new AudioContext(); const o = a.createOscillator(); const v = a.createGain(); v.gain.value = 0.3; o.frequency.value = 440; o.connect(v).connect(a.destination); o.start(); window.toneState = a.state; a.onstatechange = () => { window.toneState = a.state; };" : ''}
</script>`));
      }
      // 카드 20261128-find-zoom: 찾기용 글자(apple 3번, 대소문자 섞음)
      case '/find': return res.end(html('Find', '<p>apple banana Apple cherry</p><p>pineAPPLE grape</p>'));
      case '/a': return res.end(html('Page A', '<h1>A</h1><a id="to-b" href="/b">b</a>'));
      case '/b': return res.end(html('Page B', '<h1>B</h1>'));
      // 카드 20261127-bookmark-folders G1: 사이트 아이콘이 있는 페이지
      // <link rel=icon>은 head에 있어야 Chromium이 그 아이콘을 알린다(body에 두면 /favicon.ico를 알린다). /favicon.ico는 없다(404)
      case '/icon-page': return res.end('<!doctype html><title>Icon Page</title><link rel="icon" href="/icon.png"><body><h1>I</h1></body>');
      // 검토 Major: 아이콘 크기 상한(64KB)을 넘는 아이콘. 길이 머리 없이 조각으로 보낸다(받는 중에 멈춰야 한다)
      case '/big-icon-page': return res.end('<!doctype html><title>Big Icon</title><link rel="icon" href="/big.png"><body><h1>B</h1></body>');
      case '/big.png':
        res.setHeader('content-type', 'image/png');
        for (let i = 0; i < 20; i++) res.write(Buffer.alloc(16 * 1024));
        return res.end();
      case '/icon.png':
        res.setHeader('content-type', 'image/png');
        return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
      case '/slow': return setTimeout(() => res.end(html('Slow', 'done')), Number(url.searchParams.get('ms') ?? 1500));
      case '/login': {
        if (req.method === 'POST') {
          await readBody(req);
          res.setHeader('set-cookie', 'sid=ok; Path=/; Max-Age=86400; HttpOnly');
          res.writeHead(303, { location: '/me' });
          return res.end();
        }
        return res.end(html('Login', '<form method="post" action="/login"><button id="go">login</button></form>'));
      }
      case '/me': return res.end(html('Me', cookies.includes('sid=ok') ? '<p id="state">logged-in</p>' : '<p id="state">anonymous</p>'));
      case '/form': return res.end(html('Form', '<form method="post" action="/submit"><input name="a" value="1"><button id="submit">go</button></form>'));
      case '/submit': await readBody(req); return res.end(html('Submitted', 'received'));
      case '/brokenfile': {
        // 다운로드 도중 연결을 끊는다(끊긴 다운로드. 작업 20261208-approval-group G10)
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${url.searchParams.get('name') ?? 'broken.bin'}"`, 'content-length': '1000000' });
        res.write(Buffer.alloc(1000, 3));
        return setTimeout(() => res.destroy(), Number(url.searchParams.get('ms') ?? 1500));
      }
      case '/slowfile': {
        // 응답 헤더를 늦게 보내는 다운로드(응답 전에 탭을 닫는 경우)
        return setTimeout(() => {
          res.setHeader('content-type', 'application/octet-stream');
          res.setHeader('content-disposition', 'attachment; filename="sneaky.bin"');
          res.end(Buffer.alloc(1000, 2));
        }, Number(url.searchParams.get('ms') ?? 1500));
      }
      case '/objform': return res.end(html('Object form', '<object name="o" data="about:blank" type="text/html"></object><form method="post" action="/submit" target="o"><input name="a" value="1"><button id="submit">go</button></form>'));
      case '/popupdownload': return res.end(html('Popup download', '<button id="go" onclick="const w = window.open(\'/file\'); setTimeout(() => w && w.close(), 50)">dl</button>'));
      case '/datadl': {
        // data: 주소 다운로드(출처가 주소에 없다. 작업 20261208-approval-group 검증 1회차)
        const name = JSON.stringify(url.searchParams.get('name') ?? 'report.csv');
        return res.end(html('Data download', `<button id="go" onclick="const a = document.createElement('a'); a.href = 'data:text/csv,x'; a.download = ${name.replace(/"/g, '&quot;')}; document.body.append(a); a.click()">dl</button>`));
      }
      case '/opaquedl': {
        // 출처가 불투명한(sandbox) iframe n개가 같은 이름의 data: 파일을 내려받는다(시작한 출처 'null'. 검증 2회차)
        const n = Number(url.searchParams.get('n') ?? 2);
        const doc = `<button id=go onclick="const a = document.createElement('a'); a.href = 'data:text/csv,x'; a.download = 'report.csv'; document.body.append(a); a.click()">dl</button>`;
        return res.end(html('Opaque download', Array.from({ length: n }, () => `<iframe sandbox="allow-scripts allow-downloads" srcdoc="${doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`).join('')));
      }
      case '/framed': {
        // 다른 출처의 페이지를 iframe으로 품는다(광고 iframe처럼)
        const src = url.searchParams.get('src') ?? 'about:blank';
        return res.end(html('Framed', `<iframe id="f" src="${src.replace(/"/g, '&quot;')}"></iframe>`));
      }
      case '/blobdl': {
        // 페이지가 스스로 만든 파일을 내려받는다(blob: 주소. 작업 20261208-approval-group)
        const name = JSON.stringify(url.searchParams.get('name') ?? 'report.csv');
        return res.end(html('Blob download', `<button id="go" onclick="const a = document.createElement('a'); a.href = window.URL.createObjectURL(new Blob(['x'], { type: 'text/csv' })); a.download = ${name.replace(/"/g, '&quot;')}; a.click()">dl</button>`));
      }
      case '/frames': {
        // 보이지 않는 iframe n개로 각각 폼 제출(광고 추적 코드처럼. 작업 20261208-approval-group). to로 다른 서버에 보낼 수 있다
        const n = Number(url.searchParams.get('n') ?? 3);
        const to = url.searchParams.get('to') ?? '';
        const parts = Array.from({ length: n }, (_, i) => `<iframe name="f${i}" style="display:none"></iframe><form method="post" action="${to}/submit?i=${i}" target="f${i}"><input name="a" value="${i}"></form>`);
        return res.end(html('Frames', `${parts.join('')}<button id="submit" onclick="document.querySelectorAll('form').forEach(f => f.submit())">go</button>`));
      }
      case '/frameform': return res.end(html('Frame form', '<iframe name="x"></iframe><form method="post" action="/submit" target="x"><input name="a" value="1"><button id="submit">go</button></form>'));
      case '/file': {
        res.setHeader('content-type', 'application/octet-stream');
        res.setHeader('content-disposition', 'attachment; filename="data.bin"');
        return res.end(Buffer.alloc(200_000, 1));
      }
      // 작업 20261204-http-auth: 기본 인증을 요구하는 페이지와 하위 요청. 받은 인증 결과를 hits에 남긴다("AUTH ok"/"AUTH bad")
      case '/auth':
      case '/auth/img': {
        const ok = basicOk(req.headers.authorization);
        if (ok !== undefined) hits.push(`AUTH ${ok ? 'ok' : 'bad'} ${url.pathname}`);
        if (!ok) {
          res.statusCode = 401;
          res.setHeader('www-authenticate', 'Basic realm="test-realm"');
          return res.end(html('Unauthorized', 'need login'));
        }
        if (url.pathname === '/auth/img') { res.setHeader('content-type', 'image/png'); return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')); }
        return res.end(html('Authed', `welcome ${AUTH_USER}`));
      }
      // 본문 이동이면 다운로드(이동이 끝나지 않음), iframe이면 인증 요구(자체 검토 2회차: 끝나지 않은 본문 이동 기록이 남는 길)
      case '/dl-or-auth':
        if (req.headers['sec-fetch-dest'] === 'document') {
          res.setHeader('content-type', 'application/octet-stream');
          res.setHeader('content-disposition', 'attachment; filename="dl.bin"');
          return res.end(Buffer.alloc(10, 1));
        }
        hits.push(`AUTH-IFRAME ${req.headers['sec-fetch-dest'] ?? ''}`);
        res.statusCode = 401;
        res.setHeader('www-authenticate', 'Basic realm="test-realm"');
        return res.end(html('Unauthorized', 'need login'));
      // 검증 4회차 표 12: 띠가 떠 있는 동안 남은 이전 문서가 이동을 멈춰 띠를 없앤다(then=again이면 곧이어 다시 인증 이동). 받은 키는 window.keys에
      case '/auth-evil': {
        // 검증 5회차 표 13: then=popup(띠가 뜬 뒤 새 탭을 띄움)·focus(계속 window.focus)·wait(아무것도 안 함). 포커스를 받으면 서버에 GET /evil-focused
        const then = url.searchParams.get('then');
        // 나쁜 페이지는 localhost로 열고 인증 이동은 127.0.0.1로 간다(다른 사이트)
        const intranet = `http://127.0.0.1:${(req.headers.host ?? '').split(':')[1]}`;
        const after = then === 'again' ? `window.stop(); setTimeout(() => { location = '${intranet}/auth?evil=2'; }, 100);`
          : then === 'popup' ? "window.open('/b');"
            : then === 'focus' ? "new Image().src = '/evil-focus-call'; setInterval(() => window.focus(), 100);"
              : then === 'alert' ? "new Image().src = '/evil-alert-open'; setTimeout(() => { alert('evil'); new Image().src = '/evil-alert-closed'; }, 50);"
              : then === 'stop' ? 'window.stop();' : '';
        return res.end(html('Evil', `<script>
          window.keys = ''; addEventListener('keydown', (e) => { window.keys += e.key; }, true);
          addEventListener('focus', () => { new Image().src = '/evil-focused'; }); // 이동이 걸린 문서는 평가로 읽을 수 없어 서버에 알린다
          setTimeout(() => { location = '${intranet}/auth?evil=1'; }, 200);
          setTimeout(() => { ${after} }, ${Number(url.searchParams.get('ms') ?? '2500')});
        </script>`));
      }
      // 검증 6회차 표 13: 나쁜 페이지(localhost)가 사내 인증 팝업(127.0.0.1)을 열고, 자기 사이트의 인증 요청도 기다리게 둔 뒤 팝업을 닫는다
      case '/auth-opener': {
        const intranet = `http://127.0.0.1:${(req.headers.host ?? '').split(':')[1]}`;
        return res.end(html('Opener', `<script>
          const a = window.open('${intranet}/auth?pop=1');
          setTimeout(() => { new Image().src = '/auth/img?n=opener'; }, 300);
          setTimeout(() => a && a.close(), ${Number(url.searchParams.get('ms') ?? '2500')});
        </script>`));
      }
      // 인증 없는 페이지 안에 같은 origin(127.0.0.1)과 다른 origin(localhost)의 인증 이미지. which=same|other
      case '/auth-sub': {
        const port = (req.headers.host ?? '').split(':')[1];
        const which = url.searchParams.get('which');
        if (which === 'otherframe' || which === 'sameframe') {
          const frame = which === 'otherframe' ? `http://localhost:${port}/auth` : '/auth';
          return res.end(html('Auth sub', `<iframe id="f" src="${frame}"></iframe>`));
        }
        // 검증 3회차 M1: 같은 인증을 요구하는 이미지 셋이 함께 기다린다
        if (which === 'many') return res.end(html('Auth sub', [1, 2, 3].map((n) => `<img src="/auth/img?n=${n}">`).join('')));
        // 검증 3회차 M2: 시간 제한으로 끊기는 요청이 이어 오고, 끝에 끊기지 않는 요청 하나
        if (which === 'abort') {
          return res.end(html('Auth sub', `<script>
            const go = (n) => fetch('/auth/img?n=' + n, { signal: AbortSignal.timeout(300) }).catch(() => {});
            go('a1'); setTimeout(() => go('a2'), 500); setTimeout(() => go('a3'), 1000);
            setTimeout(() => { const i = new Image(); i.src = '/auth/img?n=final'; document.body.append(i); }, 1500);
          </script>`));
        }
        const src = which === 'other' ? `http://localhost:${port}/auth/img` : '/auth/img';
        return res.end(html('Auth sub', `<img id="i" src="${src}">`));
      }
      default: res.statusCode = 404; return res.end(html('404', 'not found'));
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}

/**
 * 인증을 요구하는 HTTP 프록시(작업 20261204-http-auth A8). Proxy-Authorization이 시험 계정이면 대상 주소로 넘기고, 아니면 407.
 * 일반 GET만 다룬다(CONNECT 없음)
 */
export async function startAuthProxy(): Promise<{ url: string; hits: string[]; close(): Promise<void> }> {
  const hits: string[] = [];
  const server: Server = createServer((req, res) => {
    const ok = basicOk(req.headers['proxy-authorization']);
    hits.push(`${ok === undefined ? 'none' : ok ? 'ok' : 'bad'} ${req.url}`);
    if (!ok) {
      res.statusCode = 407;
      res.setHeader('proxy-authenticate', 'Basic realm="proxy-realm"');
      return res.end('proxy auth required');
    }
    fetch(req.url ?? '').then(async (r) => {
      res.statusCode = r.status;
      r.headers.forEach((v, k) => { if (k !== 'content-encoding' && k !== 'transfer-encoding' && k !== 'content-length') res.setHeader(k, v); });
      res.end(Buffer.from(await r.arrayBuffer()));
    }, () => { res.statusCode = 502; res.end('bad gateway'); });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, hits, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
