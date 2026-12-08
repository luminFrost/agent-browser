// 작업 20261208-approval-group (docs/spec-approval-group.md): 같은 승인 요청을 카드 하나로 묶고, 떠난 화면의 폼 요청은 정리한다
import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import { launch, createSession, humanUi, evaluate, waitFor, approvals, decide, type SessionInfo } from './helpers';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

let app: RunningApp;
let server: TestServer;
let a: SessionInfo;
const browsers: Browser[] = [];
let page: Page;
const pageOf = async (s: SessionInfo) => { const b = await chromium.connectOverCDP(s.browserUrl); browsers.push(b); return b.contexts()[0].pages()[0]; };
test.beforeEach(async () => {
  server = await startTestServer();
  app = await launch();
  a = await createSession(app);
  page = await pageOf(a);
});
test.afterEach(async () => {
  for (const b of browsers.splice(0)) await b.close().catch(() => undefined);
  await app.stop();
  await server.close();
});

const posts = (s: TestServer = server) => s.hits.filter((h) => h.startsWith('POST /submit')).length;
const host = (s: TestServer = server) => new URL(s.base).host;
const settle = () => new Promise((r) => setTimeout(r, 500));
/** 페이지 이동을 기다리지 않고 제출 버튼을 누른다(관문이 이동을 붙잡고 있으므로) */
const submit = (p: Page = page) => p.evaluate(() => setTimeout(() => (document.querySelector('#submit') as HTMLButtonElement).click(), 0));
/** 카드가 n장이고 첫 카드가 count건이 될 때까지 */
const cards = (n: number, count?: number) => waitFor(async () => { const l = await approvals(app); return l.length === n && (count === undefined || l[0].count === count) ? l : undefined; }, `카드 ${n}장${count ? `·${count}건` : ''}`);
const attention = () => app.request({ type: 'attention' }, 'attention');

test('G1·G5: 같은 호스트로 iframe 폼 제출 3건 → 카드 1장 "3건", 알림 1번·배지 1. 허용하면 서버가 3건을 받는다', async () => {
  await page.goto(`${server.base}/frames?n=3`);
  await submit();
  const [card] = await cards(1, 3);
  expect(card).toMatchObject({ sessionId: a.id, host: host(), kind: 'form', count: 3 });
  expect(card.text).toContain('3건');
  expect(card.text, '암호화하지 않는 http는 카드에 http://가 붙는다').toContain(`http://${host()} · 폼 제출`);
  await settle();
  expect((await approvals(app)).length, '더 기다려도 카드 1장').toBe(1);
  const att = await attention();
  expect(att.notices, '알림은 카드가 생길 때 한 번').toBe(1);
  expect(att.bounces).toBe(1);
  expect(att.badge, '배지 = 카드 수').toBe(1);
  expect(posts()).toBe(0);
  await decide(app, card.id, 'allow');
  await waitFor(async () => posts() === 3, '서버가 3건을 받음');
  await cards(0);
});

test('G2: 묶인 카드를 거부하면 서버는 하나도 받지 않는다', async () => {
  await page.goto(`${server.base}/frames?n=3`);
  await submit();
  const [card] = await cards(1, 3);
  await decide(app, card.id, 'deny');
  await cards(0);
  await settle();
  expect(posts()).toBe(0);
});

test('G3: 사람이 허용을 누르기 시작한 뒤(누름) 같은 묶음에 요청이 끼면, 카드는 그 자리에서 4건으로 바뀌고 뗄 때 허용은 누를 때 보인 3건에만 간다. 끼어든 1건은 카드로 남아 다시 알린다', async () => {
  await page.goto(`${server.base}/frames?n=4`);
  // 3건만 먼저 보낸다
  await page.evaluate(() => setTimeout(() => [...document.querySelectorAll('form')].slice(0, 3).forEach((f) => (f as HTMLFormElement).submit()), 0));
  await cards(1, 3);
  expect((await attention()).notices).toBe(1);
  const ui = (await humanUi(app)).targetId;
  // 사람이 3건 카드의 허용 버튼을 누르기 시작한다(아직 떼지 않음)
  await evaluate(app, ui, `window.__card = document.querySelector('#approvals .approval'); window.__card.querySelector('.allow').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 1`);
  await page.evaluate(() => setTimeout(() => (document.querySelectorAll('form')[3] as HTMLFormElement).submit(), 0));
  await cards(1, 4);
  expect(await evaluate<boolean>(app, ui, `window.__card.isConnected && window.__card === document.querySelector('#approvals .approval')`), '카드를 통째로 바꾸지 않고 그 자리에서 고친다(누르던 버튼이 사라지지 않게)').toBe(true);
  expect((await attention()).notices, '같은 묶음에 끼면 다시 알리지 않는다').toBe(1);
  await evaluate(app, ui, `window.__card.querySelector('.allow').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); 1`); // 마우스 뗌(detail 1)
  await waitFor(async () => posts() === 3, '누를 때 보인 3건만 서버에');
  const [rest] = await cards(1, 1);
  await settle();
  expect(posts()).toBe(3);
  expect(server.hits).not.toContain('POST /submit?i=3');
  expect(await evaluate<boolean>(app, ui, `!document.querySelector('#approvals .approval .allow').disabled`), '남은 카드의 버튼은 다시 누를 수 있다').toBe(true);
  expect((await attention()).notices, '사람이 답한 뒤 남은 카드는 다시 알린다').toBe(2);
  await decide(app, rest.id, 'deny');
  await cards(0);
  await settle();
  expect(posts()).toBe(3);
});

test('G4: 다른 세션, 포트만 다른 호스트로 가는 요청은 따로 카드', async () => {
  const other = await startTestServer();
  try {
    await page.goto(`${server.base}/frames?n=2`);
    await submit();
    await cards(1, 2);
    const b = await createSession(app);
    const pageB = await pageOf(b);
    await pageB.goto(`${server.base}/frames?n=1`);
    await submit(pageB);
    await cards(2);
    // A의 앞 2건이 기다리는 채로(첫 탭은 그대로 둔다) A의 새 탭에서 포트만 다른 서버로 보낸다
    const tab2 = await page.context().newPage();
    await tab2.goto(`${server.base}/frames?n=1&to=${encodeURIComponent(other.base)}`);
    await submit(tab2);
    const l = await waitFor(async () => { const x = await approvals(app); return x.length === 3 ? x : undefined; }, '카드 3장');
    expect(l.map((c) => [c.sessionId, c.host, c.count]).sort()).toEqual([[a.id, host(), 2], [a.id, host(other), 1], [b.id, host(), 1]].sort());
    expect(host(other)).not.toBe(host());
    expect((await attention()).notices, '카드가 새로 생길 때마다 알림(A 2건 묶음, B, A의 다른 포트)').toBe(3);
  } finally { await other.close(); }
});

test('G7: iframe 폼 제출을 기다리는 중 화면을 떠나면 카드가 사라지고 서버는 받지 않는다. 기다리는 다운로드 카드는 남는다', async () => {
  await page.goto(`${server.base}/a`);
  await page.evaluate(() => { setTimeout(() => { location.href = '/file'; }, 0); });
  await waitFor(async () => (await approvals(app)).some((c) => c.kind === 'download') || undefined, '다운로드 카드');
  await page.goto(`${server.base}/frames?n=3`);
  await submit();
  await waitFor(async () => (await approvals(app)).some((c) => c.kind === 'form' && c.count === 3) || undefined, '폼 카드 3건');
  await page.goto(`${server.base}/a`);
  const l = await waitFor(async () => { const x = await approvals(app); return x.every((c) => c.kind !== 'form') ? x : undefined; }, '폼 카드가 사라짐');
  expect(l.map((c) => c.kind)).toEqual(['download']);
  await settle();
  expect(posts()).toBe(0);
  expect((await attention()).badge).toBe(1);
});

test('G8: 최상위 화면의 폼 제출(POST로 페이지 이동)은 기다리는 동안 정리되지 않고, 허용하면 서버가 받는다', async () => {
  await page.goto(`${server.base}/form`);
  await submit();
  const [card] = await cards(1, 1);
  await new Promise((r) => setTimeout(r, 2000));
  expect((await approvals(app)).map((c) => c.id), '2초 뒤에도 그대로').toEqual([card.id]);
  await decide(app, card.id, 'allow');
  await waitFor(async () => posts() === 1, '서버가 받음');
  await waitFor(async () => (await page.title()) === 'Submitted', '결과 페이지');
});

test('G4: 페이지가 만든 파일(blob:) 다운로드는 그 페이지의 출처로 묻는다. 같은 세션·같은 파일 이름이라도 사이트가 다르면 따로 카드(자체 검토 2회차)', async () => {
  const other = await startTestServer();
  try {
    await page.goto(`${server.base}/blobdl?name=report.csv`);
    await page.evaluate(() => setTimeout(() => (document.querySelector('#go') as HTMLButtonElement).click(), 0));
    await cards(1);
    const tab2 = await page.context().newPage();
    await tab2.goto(`${other.base}/blobdl?name=report.csv`);
    await tab2.evaluate(() => setTimeout(() => (document.querySelector('#go') as HTMLButtonElement).click(), 0));
    const l = await cards(2);
    expect(l.map((c) => [c.kind, c.host, c.count]).sort()).toEqual([['download', host(), 1], ['download', host(other), 1]].sort());
    expect(l[0].text).toContain('report.csv');
  } finally { await other.close(); }
});

// 검증 1회차 지적(작업 20261208-approval-group): 누르던 사이 그때 보인 요청이 모두 빠지면 답은 아무것도 결정하지 않는다. 버튼이 잠긴 채 남으면 안 된다
test('표 1: 누르는 사이 그때 보인 요청이 모두 빠지고 새 요청만 남으면, 버튼은 다시 누를 수 있고 새 요청은 허용되지 않은 채 남는다', async () => {
  await page.goto(`${server.base}/frames?n=1`);
  await submit();
  await cards(1, 1);
  const ui = (await humanUi(app)).targetId;
  await evaluate(app, ui, `window.__card = document.querySelector('#approvals .approval'); window.__card.querySelector('.allow').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 1`);
  const tab2 = await page.context().newPage(); // 같은 세션의 다른 탭에서 같은 묶음의 요청
  await tab2.goto(`${server.base}/frames?n=1`);
  await submit(tab2);
  await cards(1, 2);
  await page.goto(`${server.base}/a`); // 누를 때 보인 요청은 화면을 떠나 빠진다
  await cards(1, 1);
  await evaluate(app, ui, `window.__card.querySelector('.allow').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); 1`);
  await settle();
  expect(posts(), '누를 때 보지 못한 요청은 허용되지 않는다').toBe(0);
  const [rest] = await cards(1, 1);
  expect(await evaluate<boolean>(app, ui, `!document.querySelector('#approvals .approval .allow').disabled`), '버튼이 잠긴 채 남지 않는다').toBe(true);
  expect((await attention()).notices, '답한 카드에 조용히 낀 요청이 남았으니 다시 알린다(검증 2회차)').toBe(2);
  await decide(app, rest.id, 'allow');
  await waitFor(async () => posts() === 1, '다시 눌러 허용');
});

test('표 1: 키보드로 누르면(detail 0) 지금 보이는 요청에 답한다. 앞서 누르다 끌어 나간 마우스 누름의 옛 목록은 쓰지 않는다', async () => {
  await page.goto(`${server.base}/frames?n=4`);
  await page.evaluate(() => setTimeout(() => [...document.querySelectorAll('form')].slice(0, 3).forEach((f) => (f as HTMLFormElement).submit()), 0));
  await cards(1, 3);
  const ui = (await humanUi(app)).targetId;
  // 마우스로 누르다 밖으로 끌어 나가 버튼 밖에서 뗌(click 없음, pointercancel도 오지 않는다)
  await evaluate(app, ui, `(() => { const b = document.querySelector('#approvals .approval .allow'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); b.dispatchEvent(new PointerEvent('pointerleave')); document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); return 1; })()`);
  await page.evaluate(() => setTimeout(() => (document.querySelectorAll('form')[3] as HTMLFormElement).submit(), 0));
  await cards(1, 4);
  // 키보드로 누름: 포커스를 두고 click()(Enter·Space와 같이 detail 0)
  await evaluate(app, ui, `(() => { const b = document.querySelector('#approvals .approval .allow'); b.focus(); b.click(); return 1; })()`);
  await waitFor(async () => posts() === 4, '지금 보이는 4건 모두 서버에');
  await cards(0);
});

test('G4·표 3: 다른 사이트의 iframe이 낸 data: 다운로드는 그 iframe의 출처로 묻는다(바깥 페이지 사이트의 같은 이름 다운로드와 따로 카드)', async () => {
  const other = await startTestServer();
  try {
    await page.goto(`${server.base}/framed?src=${encodeURIComponent(`${other.base}/datadl?name=report.csv`)}`);
    const frame = await waitFor(async () => page.frames().find((f) => f.url().startsWith(other.base)), 'iframe');
    await frame.waitForSelector('#go');
    await frame.evaluate(() => setTimeout(() => (document.querySelector('#go') as HTMLButtonElement).click(), 0));
    const [first] = await cards(1);
    expect(first.host, '탭 주소의 사이트가 아니라 iframe의 사이트').toBe(host(other));
    const tab2 = await page.context().newPage();
    await tab2.goto(`${server.base}/datadl?name=report.csv`);
    await tab2.evaluate(() => setTimeout(() => (document.querySelector('#go') as HTMLButtonElement).click(), 0));
    const l = await cards(2);
    expect(l.map((c) => [c.kind, c.host, c.count]).sort()).toEqual([['download', host(), 1], ['download', host(other), 1]].sort());
  } finally { await other.close(); }
});

test('표 3·G5: 출처를 모르는(sandbox iframe) 같은 이름 다운로드 2건은 따로 카드이고, 하나에 답하면 사람 창 카드 수가 배지와 같다(유령 카드 없음, 검증 2회차)', async () => {
  await page.goto(`${server.base}/opaquedl?n=2`);
  const frames = await waitFor(async () => { const f = page.frames().filter((x) => x !== page.mainFrame()); return f.length === 2 ? f : undefined; }, 'iframe 2개');
  for (const f of frames) {
    await f.waitForSelector('#go');
    await f.evaluate(() => setTimeout(() => (document.querySelector('#go') as HTMLButtonElement).click(), 0));
  }
  const l = await cards(2);
  expect(l.every((c) => c.kind === 'download' && c.host === '(알 수 없음)' && c.count === 1), '전제: 출처를 모르는 카드 2장').toBe(true);
  await decide(app, l[0].id, 'deny');
  await settle();
  const after = await approvals(app);
  expect(after.map((c) => c.id), '끝난 요청의 카드가 남지 않는다').toEqual([l[1].id]);
  expect((await attention()).badge).toBe(after.length);
});

test('표 1: 허용을 더블클릭하는 사이 요청이 끼어도, 둘째 클릭은 끼어든 요청을 허용하지 않는다(검증 3회차)', async () => {
  await page.goto(`${server.base}/frames?n=4`);
  await page.evaluate(() => setTimeout(() => [...document.querySelectorAll('form')].slice(0, 3).forEach((f) => (f as HTMLFormElement).submit()), 0));
  await cards(1, 3);
  const ui = (await humanUi(app)).targetId;
  await evaluate(app, ui, `window.__allow = document.querySelector('#approvals .approval .allow'); window.__allow.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 1`);
  await page.evaluate(() => setTimeout(() => (document.querySelectorAll('form')[3] as HTMLFormElement).submit(), 0));
  await cards(1, 4);
  // 더블클릭: 첫 클릭(detail 1) 바로 뒤 둘째 누름과 클릭(detail 2). 화면이 다시 그려지기 전에 이어진다
  await evaluate(app, ui, `(() => { const b = window.__allow; b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); return 1; })()`);
  await waitFor(async () => posts() === 3, '첫 클릭의 3건');
  await settle();
  expect(posts(), '둘째 클릭이 끼어든 요청을 허용하지 않는다').toBe(3);
  expect(server.hits).not.toContain('POST /submit?i=3');
  await cards(1, 1);
});

test('표 1: 카드 A를 허용한 직후 그 자리로 올라온 카드 B를 빠르게 누르면(클릭 횟수 2로 잡혀도) B에 답한다(검증 4회차)', async () => {
  const other = await startTestServer();
  try {
    await page.goto(`${server.base}/frames?n=1`);
    await submit();
    await cards(1, 1);
    const tab2 = await page.context().newPage();
    await tab2.goto(`${server.base}/frames?n=1&to=${encodeURIComponent(other.base)}`);
    await submit(tab2);
    const [a, b] = await cards(2);
    expect([a.host, b.host], '전제: 위가 A, 아래가 B').toEqual([host(), host(other)]);
    const ui = (await humanUi(app)).targetId;
    await evaluate(app, ui, `(() => { const x = document.querySelector('#approvals .approval .allow'); x.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); x.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); return 1; })()`);
    await waitFor(async () => posts() === 1, 'A 허용');
    const [now] = await cards(1);
    expect(now.host, '전제: B가 A 자리로 올라옴').toBe(host(other));
    // 같은 자리를 곧바로 다시 누름: OS는 이것을 둘째 클릭(detail 2)으로 센다
    await evaluate(app, ui, `(() => { const x = document.querySelector('#approvals .approval .allow'); x.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); x.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); return 1; })()`);
    await waitFor(async () => posts(other) === 1, 'B 허용');
    await cards(0);
  } finally { await other.close(); }
});

test('G10: 승인을 기다리는 다운로드가 끊긴 채 기다리는 시간이 지나면 그 요청은 카드에서 빠지고 배지가 준다. 같은 카드의 다른 요청은 남는다', async () => {
  // 끊긴 뒤 기다리는 시간을 시험용으로 줄여 다시 띄운다(기본 5초)
  for (const b of browsers.splice(0)) await b.close().catch(() => undefined);
  await app.stop();
  process.env.AGENT_BROWSER_DOWNLOAD_INTERRUPT_GRACE_MS = '1000';
  app = await launch();
  delete process.env.AGENT_BROWSER_DOWNLOAD_INTERRUPT_GRACE_MS;
  a = await createSession(app);
  page = await pageOf(a);
  await page.goto(`${server.base}/a`);
  // 같은 이름 같은 사이트: 하나는 끝까지 받는 것, 하나는 도중에 끊기는 것
  await page.evaluate(() => { setTimeout(() => { location.href = '/brokenfile?name=data.bin&ms=1500'; }, 0); });
  await cards(1, 1);
  const tab2 = await page.context().newPage();
  await tab2.goto(`${server.base}/a`);
  await tab2.evaluate(() => { setTimeout(() => { location.href = '/file'; }, 0); });
  const [card] = await cards(1, 2);
  expect(card.kind).toBe('download');
  await waitFor(async () => { const l = await approvals(app); return l.length === 1 && l[0].count === 1 ? l : undefined; }, '끊긴 다운로드가 빠져 1건', 15_000);
  expect((await attention()).badge).toBe(1);
  // 남은 하나도 거부하면 배지가 0으로 준다
  await decide(app, (await approvals(app))[0].id, 'deny');
  await waitFor(async () => (await attention()).badge === 0, '배지 0');
});

test('G11: 세션 이름을 바꾸면 이미 떠 있는 그 세션의 승인 카드 글자가 바로 새 이름이 된다', async () => {
  await page.goto(`${server.base}/frames?n=1`);
  await submit();
  const [card] = await cards(1, 1);
  const ui = (await humanUi(app)).targetId;
  await evaluate(app, ui, `window.__card = document.querySelector('#approvals .approval'); 1`);
  const sel = `#sessions .session[data-session-id="${a.id}"]`;
  await evaluate(app, ui, `document.querySelector('${sel} .rename').click()`);
  await evaluate(app, ui, `(() => { const i = document.querySelector('${sel} input.label-edit'); i.value = '결제 점검'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1; })()`);
  await waitFor(async () => (await approvals(app))[0]?.text.includes('결제 점검') || undefined, '카드에 새 이름');
  expect(await evaluate<boolean>(app, ui, `window.__card === document.querySelector('#approvals .approval')`), '카드를 새로 만들지 않는다').toBe(true);
  expect((await approvals(app))[0].id).toBe(card.id);
});

test('G12: 실제 앱에서 iframe 폼 제출 300건이 한꺼번에 몰려도 사람 창 갱신은 몇 번뿐이다(요청마다 보내지 않는다, 검증 6회차)', async () => {
  await page.goto(`${server.base}/frames?n=300`);
  const before = (await attention()).approvalUpdates;
  await submit();
  await cards(1, 300);
  await settle();
  const updates = (await attention()).approvalUpdates - before;
  expect(updates, `갱신 ${updates}번`).toBeLessThanOrEqual(30);
});
