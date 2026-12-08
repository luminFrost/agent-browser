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
  await evaluate(app, ui, `window.__card.querySelector('.allow').click(); 1`);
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
