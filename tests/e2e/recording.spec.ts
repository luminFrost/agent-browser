// 작업 20261201-recording (docs/spec-recording.md, ADR-0012): 사람의 탭 녹화(화면·소리 → 다운로드 폴더 MP4)
// R1~R6은 MP4 녹화를 지원하는 macOS에서, R7은 지원하지 않는 Linux에서 돈다(사람 결정 2026-12-01). 각 시험은 그 전제를 먼저 단언한다
import { chmodSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { launch, createSession, humanUi, evaluate, shown, targets, waitFor, tempDir } from './helpers';
import { readMp4, type Mp4Info } from './mp4';
import { startTestServer, type TestServer } from '../fixtures/server';
import type { RunningApp } from '../../src/launcher/app';

let server: TestServer;
let app: RunningApp;
let downloads: string;
test.beforeEach(async () => {
  server = await startTestServer();
  downloads = tempDir('rec-dl-');
  seen = new Set();
  app = await launch({ hidden: false, downloadsDir: downloads });
});
test.afterEach(async () => {
  chmodSync(downloads, 0o755);
  await app.stop();
  await server.close();
});

const MP4_TYPE = 'video/mp4;codecs=avc1,mp4a.40.2';
const RECORDING_NAME = /^Agent Browser 녹화 \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \(\d+\))?\.mp4$/;
/** 길이 허용 오차(초, spec R1 "±1초") */
const DURATION_SLACK_S = 1;
/** 녹화본을 시점별로 볼 간격(초)과 앞뒤로 빼 둘 여유(첫 프레임·마지막 조각) */
const SAMPLE_STEP_S = 0.25;
const SAMPLE_EDGE_S = 0.4;
/** 시험 페이지(/rec)는 1초마다 색이 바뀐다. 같은 색이 이보다 오래 이어지면 영상이 멈춘 것이다 */
const MAX_SAME_COLOR_S = 1.6;
/** 소리 있음·없음을 가르는 RMS(시험 페이지 소리 진폭 0.3 → RMS 약 0.2) */
const TONE_RMS = 0.05;
const SILENT_RMS = 0.01;

const ui = async <T>(expr: string) => evaluate<T>(app, (await humanUi(app)).targetId, expr);
const menu = (id: string) => app.request({ type: 'clickMenu', id }, 'done');
const menuLabel = async (id: string) => (await app.request({ type: 'menuItem', id }, 'menuItem')).label;
const toast = () => ui<string>(`document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent`);
const indicator = () => ui<{ shown: boolean; time: string; dot: string; tabs: number[] }>(`(() => {
  const r = document.querySelector('#recording');
  return { shown: !!r && !r.hidden, time: r?.querySelector('.time')?.textContent ?? '', dot: r ? getComputedStyle(r.querySelector('.dot')).backgroundColor : '',
    tabs: [...document.querySelectorAll('#tabs .tab.recording')].map((t) => Number(t.dataset.id)) };
})()`);
const activeTabId = () => ui<number>(`Number(document.querySelector('#tabs .tab.active')?.dataset.id)`);
const recordings = () => readdirSync(downloads).filter((f) => RECORDING_NAME.test(f));
/** 숨은 파일(점으로 시작). 녹화는 처음부터 보이는 이름에 쓴다(ADR-0012 2) */
const hidden = () => readdirSync(downloads).filter((f) => f.startsWith('.'));
const PERMISSION_FAIL = /^녹화하지 못했습니다: 다운로드 폴더에 쓸 권한이 없습니다/;

async function go(path: string) {
  const url = `${server.base}${path}`;
  await ui(`(() => { const i = document.querySelector('#address'); i.value = ${JSON.stringify(url)}; i.form.requestSubmit(); })()`);
  await waitFor(async () => (await targets(app)).some((t) => t.type === 'page' && t.url === url), `${path} 대상`);
  return url;
}
const pageOf = async (url: string) => waitFor(async () => (await targets(app)).find((t) => t.type === 'page' && t.url === url), `${url} 페이지`);
/** 이 앱(Electron)이 MP4로 녹화할 수 있는가: 녹화 대상과 같은 페이지에서 본다 */
const mp4Supported = async (url: string) => evaluate<boolean>(app, (await pageOf(url)).targetId, `MediaRecorder.isTypeSupported(${JSON.stringify(MP4_TYPE)})`);

/** 녹화를 시작하고 표시가 뜬 때(밀리초)를 돌려준다 */
async function startRecording(): Promise<number> {
  await menu('record');
  await waitFor(async () => (await indicator()).shown, '녹화 중 표시');
  return Date.now();
}
let seen = new Set<string>();
/**
 * 녹화가 끝나기를 기다려 새 녹화 파일을 읽는다. 파일은 시작할 때부터 있으므로 끝남은 메뉴가 "녹화 시작"으로 돌아온 것으로 본다.
 * 앱이 꺼진 뒤(종료 시험)에는 ended를 true로 준다
 */
async function nextRecording(ended?: () => Promise<boolean>): Promise<{ name: string; data: Buffer; info: Mp4Info }> {
  await waitFor(ended ?? (async () => (await menuLabel('record')) === '녹화 시작'), '녹화가 끝남', 20_000);
  const name = await waitFor(async () => recordings().find((f) => !seen.has(f)), '새 녹화 파일', 20_000);
  expect(hidden(), '숨은 파일 없음').toEqual([]);
  seen.add(name);
  const data = readFileSync(join(downloads, name));
  return { name, data, info: readMp4(data) };
}
const trackSeconds = (info: Mp4Info) => Math.max(...info.tracks.map((t) => t.seconds));
const handlers = (info: Mp4Info) => info.tracks.map((t) => t.handler).sort();

interface Playback { colors: string[]; times: number[]; rms: number[]; audioSeconds: number }
/**
 * 녹화본을 이 앱 안의 페이지에서 재생해 본다(앱의 Chromium은 H.264를 읽는다. Playwright Chromium은 못 읽는다).
 * 시점마다 가운데 색(R·G·B·Y 또는 ?)과, 소리를 SAMPLE_STEP_S 칸마다 RMS로
 */
async function play(targetId: string, data: Buffer): Promise<Playback> {
  return evaluate<Playback>(app, targetId, `(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(data.toString('base64'))}), (c) => c.charCodeAt(0));
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('video 오류 ' + (v.error && v.error.code))); });
    const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.slice().buffer);
    const end = audio.duration;
    const times = [];
    for (let t = ${SAMPLE_EDGE_S}; t < end - ${SAMPLE_EDGE_S}; t += ${SAMPLE_STEP_S}) times.push(Math.round(t * 100) / 100);
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    const colors = [];
    for (const t of times) {
      v.currentTime = t;
      await new Promise((ok) => { v.onseeked = ok; });
      g.drawImage(v, 0, 0, 8, 8);
      const [r, gr, b] = g.getImageData(4, 4, 1, 1).data;
      const hi = (x) => x > 128;
      colors.push(hi(r) && hi(gr) && !hi(b) ? 'Y' : hi(r) && !hi(gr) && !hi(b) ? 'R' : !hi(r) && hi(gr) && !hi(b) ? 'G' : !hi(r) && !hi(gr) && hi(b) ? 'B' : '?');
    }
    const ch = audio.getChannelData(0);
    const win = Math.round(audio.sampleRate * ${SAMPLE_STEP_S});
    const rms = [];
    for (let i = 0; i + win <= ch.length; i += win) { let s = 0; for (let k = i; k < i + win; k++) s += ch[k] * ch[k]; rms.push(Math.sqrt(s / win)); }
    return { colors, times, rms, audioSeconds: end };
  })()`);
}
/** 시점 a~b(초) 동안 같은 색이 이어진 가장 긴 시간 */
const longestSameColor = (p: Playback, a = 0, b = Infinity) => {
  let longest = 0; let runStart = -1; let prev = '';
  p.times.forEach((t, i) => {
    if (t < a || t > b) return;
    if (p.colors[i] !== prev) { prev = p.colors[i]; runStart = t; }
    longest = Math.max(longest, t - runStart);
  });
  return longest;
};
/** 앞뒤 가장자리 칸을 뺀 소리 RMS(첫 조각·마지막 조각은 짧을 수 있다) */
const innerRms = (p: Playback, a = 0, b = Infinity) => {
  const edge = Math.ceil(SAMPLE_EDGE_S / SAMPLE_STEP_S);
  return p.rms.slice(edge, p.rms.length - edge).filter((_, i) => { const t = (i + edge) * SAMPLE_STEP_S; return t >= a && t <= b; });
};

if (process.platform === 'darwin') {
  test('R1: 녹화 시작 → 빨간 표시·경과 시간·탭 빨간 점 → 중지 → 다운로드 폴더 MP4(영상·소리, 길이 ±1초), 파일 이름 알림', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url), '전제: macOS Electron은 MP4로 녹화할 수 있다').toBe(true);
    const page = await pageOf(url);
    await waitFor(async () => (await evaluate<string>(app, page.targetId, 'window.toneState')) === 'running', '전제: 시험 페이지 소리가 난다');
    expect(await menuLabel('record')).toBe('녹화 시작');
    const tab = await activeTabId();
    const started = await startRecording();
    const first = await indicator();
    expect(first.tabs, '녹화 중인 탭에 빨간 점').toEqual([tab]);
    expect(first.time).toMatch(/^\d+:\d{2}$/);
    const [r, g, b] = first.dot.match(/\d+/g)!.map(Number);
    // 밝게(#d93025)·어둡게(#f28b82) 모두 빨강이 확실히 크다
    expect(r - g > 60 && r - b > 60, `빨간 표시: ${first.dot}`).toBe(true);
    expect(await menuLabel('record')).toBe('녹화 중지');
    await waitFor(async () => (await indicator()).time !== first.time && (await indicator()).time, '경과 시간이 흐른다');
    await new Promise((ok) => setTimeout(ok, 3000));
    await menu('record');
    const stopped = Date.now();
    const { name, data, info } = await nextRecording();
    expect(handlers(info), '영상·소리 트랙').toEqual(['soun', 'vide']);
    const wall = (stopped - started) / 1000;
    expect(Math.abs(trackSeconds(info) - wall), `파일 길이 ${trackSeconds(info).toFixed(2)}초, 녹화한 시간 ${wall.toFixed(2)}초`).toBeLessThanOrEqual(DURATION_SLACK_S);
    await waitFor(async () => (await toast()) === `녹화를 저장했습니다: ${name}`, '저장한 파일 이름 알림');
    const after = await indicator();
    expect([after.shown, after.tabs], '표시가 사라진다').toEqual([false, []]);
    expect(await menuLabel('record')).toBe('녹화 시작');
    // 재생해 보면 색이 매초 바뀌고 소리가 처음부터 끝까지 난다
    const p = await play(page.targetId, data);
    expect(longestSameColor(p), `색 ${p.colors.join('')}`).toBeLessThanOrEqual(MAX_SAME_COLOR_S);
    expect(innerRms(p).every((x) => x > TONE_RMS), `소리 RMS ${p.rms.map((x) => x.toFixed(2)).join(' ')}`).toBe(true);
  });

  test('R2: 녹화 중 다른 내 탭·세션 보기로 갔다 와도 떠난 동안의 영상이 이어지고 소리도 끊기지 않는다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    const page = await pageOf(url);
    await waitFor(async () => (await evaluate<string>(app, page.targetId, 'window.toneState')) === 'running', '전제: 소리');
    const recTab = await activeTabId();
    const session = await createSession(app);
    const started = await startRecording();
    await new Promise((ok) => setTimeout(ok, 1500));
    // 다른 내 탭으로
    const leftAt = (Date.now() - started) / 1000;
    await ui(`document.querySelector('#new-tab').click()`);
    await waitFor(async () => (await activeTabId()) !== recTab, '전제: 다른 내 탭을 본다');
    await go('/a');
    await new Promise((ok) => setTimeout(ok, 2500));
    // 세션 보기로
    await ui(`document.querySelector('#sessions .session[data-session-id="${session.id}"] .view').click()`);
    await waitFor(async () => (await shown(app)).view === 'session', '전제: 세션을 본다');
    expect((await indicator()).shown, '세션을 보는 동안에도 녹화 중 표시').toBe(true);
    await new Promise((ok) => setTimeout(ok, 2500));
    // 돌아온다
    await ui(`document.querySelector('.back-to-own').click()`);
    await waitFor(async () => (await shown(app)).view === 'human', '내 탭으로');
    await ui(`document.querySelector('#tabs .tab[data-id="${recTab}"]').click()`);
    await waitFor(async () => (await activeTabId()) === recTab, '녹화 중인 탭으로 돌아옴');
    const backAt = (Date.now() - started) / 1000;
    await new Promise((ok) => setTimeout(ok, 1500));
    await menu('record');
    const { data, info } = await nextRecording();
    expect(handlers(info)).toEqual(['soun', 'vide']);
    const p = await play(page.targetId, data);
    expect(backAt - leftAt, '전제: 5초 넘게 떠나 있었다').toBeGreaterThan(5);
    expect(longestSameColor(p, leftAt, backAt), `떠난 동안(${leftAt.toFixed(1)}~${backAt.toFixed(1)}초) 색 ${p.colors.join('')}`).toBeLessThanOrEqual(MAX_SAME_COLOR_S);
    const away = innerRms(p, leftAt, backAt);
    expect(away.length, '떠난 동안의 소리 칸').toBeGreaterThan(10);
    expect(away.every((x) => x > TONE_RMS), `떠난 동안 소리 RMS ${away.map((x) => x.toFixed(2)).join(' ')}`).toBe(true);
  });

  test('R3: 녹화 중인 탭을 닫으면 그때까지의 녹화가 저장된다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    await ui(`document.querySelector('#new-tab').click()`); // 닫은 뒤에도 탭이 남게
    await go('/a');
    await ui(`document.querySelector('#tabs .tab:first-child').click()`);
    const recTab = await activeTabId();
    const started = await startRecording();
    await new Promise((ok) => setTimeout(ok, 2500));
    await ui(`document.querySelector('#tabs .tab[data-id="${recTab}"] .close').click()`);
    const closed = Date.now();
    const { name, info } = await nextRecording();
    expect(handlers(info)).toEqual(['soun', 'vide']);
    const wall = (closed - started) / 1000;
    expect(Math.abs(trackSeconds(info) - wall), `길이 ${trackSeconds(info).toFixed(2)} / ${wall.toFixed(2)}`).toBeLessThanOrEqual(DURATION_SLACK_S);
    await waitFor(async () => (await toast()) === `녹화를 저장했습니다: ${name}`, '알림');
    expect((await indicator()).shown).toBe(false);
  });

  test('R3: 녹화 중 앱을 끄면 저장되고 종료가 막히지 않는다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    const started = await startRecording();
    await new Promise((ok) => setTimeout(ok, 2500));
    const quitAt = Date.now();
    await app.stop();
    const quitTook = Date.now() - quitAt;
    expect(quitTook, `종료 ${quitTook}ms`).toBeLessThan(15_000);
    const { info } = await nextRecording(async () => true);
    expect(handlers(info)).toEqual(['soun', 'vide']);
    const wall = (quitAt - started) / 1000;
    expect(Math.abs(trackSeconds(info) - wall), `길이 ${trackSeconds(info).toFixed(2)} / ${wall.toFixed(2)}`).toBeLessThanOrEqual(DURATION_SLACK_S);
  });

  test('R3: 녹화 중 사람 창을 닫아도(앱 종료가 두 번 불린다) 저장을 기다린 뒤 끝난다', async () => {
    // 녹화 중 창 닫기는 종료 전 확인을 묻는다(작업 20261202-shortcuts K7). 사람이 "끄기"를 고른 경우다. 앱은 띄울 때 환경을 읽으므로 이 시험만의 앱을 띄운다
    await app.stop(); process.env.AGENT_BROWSER_TEST_QUIT_ANSWER = 'quit'; app = await launch({ hidden: false, downloadsDir: downloads }); delete process.env.AGENT_BROWSER_TEST_QUIT_ANSWER;
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    const started = await startRecording();
    await new Promise((ok) => setTimeout(ok, 2500));
    const closedAt = Date.now();
    await ui('window.close()').catch(() => undefined); // 창이 닫히며 연결이 끊길 수 있다
    await app.exited;
    expect(Date.now() - closedAt, '종료가 막히지 않는다').toBeLessThan(15_000);
    const { info } = await nextRecording(async () => true);
    expect(handlers(info)).toEqual(['soun', 'vide']);
    const wall = (closedAt - started) / 1000;
    expect(Math.abs(trackSeconds(info) - wall), `길이 ${trackSeconds(info).toFixed(2)} / ${wall.toFixed(2)}`).toBeLessThanOrEqual(DURATION_SLACK_S);
  });

  test('R4: 소리 없는 페이지를 녹화하면 오류 없이 저장되고 영상이 있다. 소리 트랙은 무음이다', async () => {
    const url = await go('/rec');
    expect(await mp4Supported(url)).toBe(true);
    const page = await pageOf(url);
    expect(await evaluate<string>(app, page.targetId, 'window.toneState'), '전제: 소리를 내지 않는 페이지').toBe('none');
    await startRecording();
    await new Promise((ok) => setTimeout(ok, 2500));
    await menu('record');
    const { name, data, info } = await nextRecording();
    expect(handlers(info), '영상 있음, 소리 트랙(무음)').toEqual(['soun', 'vide']);
    await waitFor(async () => (await toast()) === `녹화를 저장했습니다: ${name}`, '오류 없이 저장 알림');
    const p = await play(page.targetId, data);
    expect(p.colors.filter((c) => c !== '?').length, `영상 색 ${p.colors.join('')}`).toBeGreaterThan(4);
    expect(innerRms(p).every((x) => x < SILENT_RMS), `무음 RMS ${p.rms.map((x) => x.toFixed(3)).join(' ')}`).toBe(true);
  });

  test('R5: 다운로드 폴더에 쓸 수 없으면 앱이 멈추지 않고 이유를 알리며 녹화 표시가 없다. 고치면 다시 녹화된다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    chmodSync(downloads, 0o555);
    await menu('record');
    await waitFor(async () => PERMISSION_FAIL.test(await toast()), '실패 이유 알림(한국어)');
    expect((await indicator()).shown, '녹화 표시 없음').toBe(false);
    expect(readdirSync(downloads), '파일을 만들지 못했다').toEqual([]);
    expect(await menuLabel('record'), '다시 시작할 수 있다').toBe('녹화 시작');
    chmodSync(downloads, 0o755);
    await startRecording();
    await new Promise((ok) => setTimeout(ok, 1500));
    await menu('record');
    expect(handlers((await nextRecording()).info)).toEqual(['soun', 'vide']);
  });

  test('R5: 녹화 중에 폴더가 쓸 수 없게 바뀌어도 이미 연 녹화 파일에 끝까지 남고, 앱이 멈추지 않는다(ADR-0012 2)', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    const started = await startRecording();
    const opened = await waitFor(async () => recordings()[0], '전제: 시작할 때 보이는 이름으로 파일이 생긴다');
    await new Promise((ok) => setTimeout(ok, 1500));
    chmodSync(downloads, 0o555);
    await new Promise((ok) => setTimeout(ok, 1500));
    await menu('record');
    const stopped = Date.now();
    const { name, info } = await nextRecording();
    expect(name, '시작할 때 연 그 파일').toBe(opened);
    expect(handlers(info)).toEqual(['soun', 'vide']);
    expect(Math.abs(trackSeconds(info) - (stopped - started) / 1000)).toBeLessThanOrEqual(DURATION_SLACK_S);
    await waitFor(async () => (await toast()) === `녹화를 저장했습니다: ${name}`, '저장 알림');
    expect((await indicator()).shown).toBe(false);
  });

  test('R6: 녹화 중 다른 탭에서 메뉴를 열면 "녹화 중지"이고 새 녹화가 시작되지 않는다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    const recTab = await activeTabId();
    await startRecording();
    await ui(`document.querySelector('#new-tab').click()`);
    await go('/a');
    const other = await activeTabId();
    expect(other, '전제: 다른 탭을 본다').not.toBe(recTab);
    expect(await menuLabel('record')).toBe('녹화 중지');
    expect((await indicator()).tabs, '빨간 점은 녹화 중인 탭에만').toEqual([recTab]);
    await new Promise((ok) => setTimeout(ok, 1500)); // 바로 멈추면 담긴 것이 없어 파일을 남기지 않는다(빈 녹화)
    await menu('record'); // 이 탭에서 누르면 새 녹화가 아니라 그 녹화를 멈춘다
    await nextRecording();
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(recordings(), '녹화 파일은 하나').toHaveLength(1);
    expect([(await indicator()).shown, await menuLabel('record')]).toEqual([false, '녹화 시작']);
  });
  test('R6: 시작하자마자 다시 누르면(녹화기가 준비되기 전) 그 녹화가 멈추고, 빈 파일은 남기지 않으며, 다시 시작할 수 있다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url)).toBe(true);
    await menu('record');
    // 시작 누름에서 메뉴는 바로 "녹화 중지"가 된다(녹화기 준비를 기다리지 않는다). 그 상태에서 누르는 것이 시작 중인 녹화의 중지다
    expect(await menuLabel('record'), '전제: 첫 누름 직후 시작 중').toBe('녹화 중지');
    expect((await indicator()).shown, '전제: 녹화기가 아직 시작을 알리지 않았다').toBe(false);
    await menu('record');
    await waitFor(async () => (await menuLabel('record')) === '녹화 시작', '녹화가 끝남(멈추지 못하면 계속 녹화 중지)');
    await waitFor(async () => /^녹화(를 저장했습니다: |한 내용이 없어)/.test(await toast()), '끝난 알림');
    expect((await indicator()).shown).toBe(false);
    expect(hidden(), '숨은 파일 없음').toEqual([]);
    // 조각이 왔으면 열 수 있는 MP4, 안 왔으면 파일 없음(빈 MP4를 남기지 않는다)
    for (const f of recordings()) { expect(handlers(readMp4(readFileSync(join(downloads, f)))), f).toEqual(['soun', 'vide']); seen.add(f); }
    await startRecording();
    await new Promise((ok) => setTimeout(ok, 1500));
    await menu('record');
    expect(handlers((await nextRecording()).info)).toEqual(['soun', 'vide']);
  });
} else {
  test('R7: MP4로 녹화할 수 없는 곳에서는 "녹화 시작"이 이유를 알리고 녹화 표시가 생기지 않으며 앱이 멈추지 않는다', async () => {
    const url = await go('/rec?tone=1');
    expect(await mp4Supported(url), '전제: 이 OS의 Electron은 MP4로 녹화하지 못한다').toBe(false);
    await menu('record');
    await waitFor(async () => (await toast()) === '이 기기에서는 MP4로 녹화할 수 없습니다', '녹화할 수 없다는 알림');
    expect((await indicator()).shown).toBe(false);
    expect(await menuLabel('record'), '앱이 멈추지 않았다').toBe('녹화 시작');
    expect(readdirSync(downloads), '파일 없음(빈 녹화 파일도 지운다)').toEqual([]);
    await go('/a'); // 그 뒤에도 탭을 다룰 수 있다
  });
}
