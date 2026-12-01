// 작업 20261201-recording (docs/spec-recording.md, ADR-0012): 녹화 파일 이름·임시 파일 마무리·알림 글·녹화 상태
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  openRecordingFile, quitAction, recordingFileName, recordingNotice, RecordingController, type RecorderEvents, type RecordingShown,
} from './recording';

const AT = new Date(2026, 11, 1, 9, 5, 3); // 지역 시각 2026-12-01 09:05:03
const NAME = 'Agent Browser 녹화 2026-12-01 09.05.03.mp4';
const tmp = () => mkdtempSync(join(tmpdir(), 'rec-'));
const errno = (code: string) => Object.assign(new Error(code), { code });

describe('녹화 파일 이름 (R1)', () => {
  it('지역 시각으로 "Agent Browser 녹화 YYYY-MM-DD HH.MM.SS.mp4", 둘째부터 " (n)"', () => {
    expect(recordingFileName(AT)).toBe(NAME);
    expect(recordingFileName(AT, 3)).toBe('Agent Browser 녹화 2026-12-01 09.05.03 (3).mp4');
  });
});

describe('임시 파일에 이어 쓰고 최종 이름으로 (R1·R5, ADR-0012 2)', () => {
  it('조각을 부른 차례대로 이어 쓰고, 끝나면 최종 이름만 남는다(임시 파일 없음)', async () => {
    const dir = tmp();
    const f = await openRecordingFile(dir, AT);
    expect(readdirSync(dir), '쓰는 동안은 숨은 임시 파일').toEqual([`.${NAME}.part`]);
    // 기다리지 않고 잇달아 불러도 차례가 바뀌지 않는다(조각 순서가 바뀌면 영상이 깨진다)
    const writes = ['a', 'bb', 'ccc', 'dddd'].map((s) => f.append(Buffer.from(s)));
    await Promise.all(writes);
    const path = await f.finish();
    expect(path).toBe(join(dir, NAME));
    expect(readFileSync(path, 'utf8')).toBe('abbcccdddd');
    expect(readdirSync(dir)).toEqual([NAME]);
  });
  it('같은 이름이 있으면 덮어쓰지 않고 " (2)"로 남긴다', async () => {
    const dir = tmp();
    writeFileSync(join(dir, NAME), 'old');
    const f = await openRecordingFile(dir, AT);
    await f.append(Buffer.from('new'));
    const path = await f.finish();
    expect(path).toBe(join(dir, recordingFileName(AT, 2)));
    expect(readFileSync(join(dir, NAME), 'utf8'), '있던 파일 그대로').toBe('old');
    expect(readFileSync(path, 'utf8')).toBe('new');
  });
  it('같은 초에 두 녹화를 함께 열어도 임시 파일이 겹치지 않는다', async () => {
    const dir = tmp();
    const [a, b] = await Promise.all([openRecordingFile(dir, AT), openRecordingFile(dir, AT)]);
    await a.append(Buffer.from('A'));
    await b.append(Buffer.from('B'));
    const paths = [await a.finish(), await b.finish()];
    expect(paths.map((p) => readFileSync(p, 'utf8')).sort()).toEqual(['A', 'B']);
    expect(readdirSync(dir).sort()).toEqual([NAME, recordingFileName(AT, 2)].sort());
  });
  it('다운로드 폴더가 없으면 만든다', async () => {
    const dir = join(tmp(), 'Downloads', 'new');
    const f = await openRecordingFile(dir, AT);
    expect(existsSync(join(dir, `.${NAME}.part`))).toBe(true);
    await f.abort();
  });
  it('쓸 수 없는 폴더면 여는 때 오류(녹화를 시작하지 않는다, R5)', async () => {
    const dir = tmp();
    chmodSync(dir, 0o555);
    try {
      const err = await openRecordingFile(dir, AT).then(() => undefined, (e: NodeJS.ErrnoException) => e);
      expect(err?.code).toMatch(/EACCES|EPERM/);
    } finally { chmodSync(dir, 0o755); }
  });
  it('하드 링크를 못 하는 폴더에서 복사가 중간에 실패하면 잘린 파일을 최종 이름으로 남기지 않는다(검증 1회차 지적)', async () => {
    const dir = tmp();
    const f = await openRecordingFile(dir, AT, {
      link: async () => { throw errno('EXDEV'); },
      copyFile: async (_from, to) => { await writeFile(to, 'hal'); throw errno('ENOSPC'); },
    });
    await f.append(Buffer.from('half-and-more'));
    const err = await f.finish().then(() => undefined, (e: NodeJS.ErrnoException) => e);
    expect(err?.code).toBe('ENOSPC');
    expect(existsSync(join(dir, NAME)), '잘린 최종 파일 없음').toBe(false);
  });
  it('abort는 임시 파일을 지우고 최종 파일을 만들지 않는다', async () => {
    const dir = tmp();
    const f = await openRecordingFile(dir, AT);
    await f.append(Buffer.from('x'));
    await f.abort();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('녹화 알림 글 (R1·R5·R7)', () => {
  it('저장·실패·지원 안 함', () => {
    expect(recordingNotice({ path: `/d/${NAME}` })).toBe(`녹화를 저장했습니다: ${NAME}`);
    expect(recordingNotice({ error: errno('EACCES') })).toBe('녹화를 저장하지 못했습니다: EACCES');
    expect(recordingNotice({ error: new Error('녹화기 오류') })).toBe('녹화를 저장하지 못했습니다: 녹화기 오류');
    expect(recordingNotice({ unsupported: true })).toBe('이 기기에서는 MP4로 녹화할 수 없습니다');
    expect(recordingNotice({ empty: true })).toBe('녹화한 내용이 없어 저장하지 않았습니다');
  });
});

/** 녹화기 흉내: 시작하면 events를 손에 쥐고, stop이 불린 횟수를 센다 */
function fakeDeps(dir: string) {
  const shown: (RecordingShown | null)[] = [];
  const notices: string[] = [];
  const recorders: { target: number; events: RecorderEvents; stops: number; cancels: number }[] = [];
  const deps = {
    dir,
    now: () => AT,
    startRecorder: (target: number, events: RecorderEvents) => {
      const r = { target, events, stops: 0, cancels: 0 };
      recorders.push(r);
      return { stop: () => { r.stops++; }, cancel: () => { r.cancels++; } };
    },
    show: (s: RecordingShown | null) => { shown.push(s); },
    notify: (text: string) => { notices.push(text); },
  };
  return { deps, shown, notices, recorders };
}
const tick = () => new Promise((r) => setImmediate(r));

describe('녹화 상태 (R1·R3·R5·R6·R7)', () => {
  it('시작 → 녹화기가 시작을 알리면 표시 → 중지 → 마지막 조각 뒤 저장·알림·표시 끔', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(7);
    expect(c.active).toBe(true);
    expect(shown, '녹화기가 시작하기 전에는 표시하지 않는다').toEqual([]);
    recorders[0].events.started();
    expect(shown).toEqual([{ target: 7, startedAt: AT.getTime() }]);
    recorders[0].events.chunk(Buffer.from('ab'));
    c.stop();
    expect(recorders[0].stops).toBe(1);
    recorders[0].events.chunk(Buffer.from('cd'));
    recorders[0].events.done();
    await c.whenIdle();
    expect(readFileSync(join(dir, NAME), 'utf8')).toBe('abcd');
    expect(notices).toEqual([`녹화를 저장했습니다: ${NAME}`]);
    expect(shown.at(-1)).toBeNull();
    expect(c.active).toBe(false);
  });
  it('녹화 중 다시 시작하면 새 녹화를 만들지 않는다(R6)', async () => {
    const { deps, recorders } = fakeDeps(tmp());
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    await c.start(2);
    expect(recorders).toHaveLength(1);
    expect(c.target).toBe(1);
  });
  it('시작 중(녹화기가 아직 시작을 알리기 전)에 다시 시작해도 하나뿐이다(R6)', async () => {
    const { deps, recorders } = fakeDeps(tmp());
    const c = new RecordingController(deps);
    await Promise.all([c.start(1), c.start(2)]);
    expect(recorders).toHaveLength(1);
  });
  it('탭이 닫혀 녹화기가 스스로 끝나도(stop 없이 done) 저장한다(R3)', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('z'));
    recorders[0].events.done();
    await c.whenIdle();
    expect(readFileSync(join(dir, NAME), 'utf8')).toBe('z');
    expect(notices).toHaveLength(1);
  });
  it('저장 폴더에 쓸 수 없으면 녹화기를 띄우지 않고 이유를 알린다. 표시는 켜지지 않는다(R5)', async () => {
    const dir = tmp();
    chmodSync(dir, 0o555);
    try {
      const { deps, shown, notices, recorders } = fakeDeps(dir);
      const c = new RecordingController(deps);
      await c.start(1);
      expect(recorders).toHaveLength(0);
      expect(notices[0]).toMatch(/^녹화를 저장하지 못했습니다: (EACCES|EPERM)$/);
      expect(shown.filter((s) => s !== null)).toEqual([]);
      expect(c.active).toBe(false);
    } finally { chmodSync(dir, 0o755); }
  });
  it('녹화 중 마무리 저장이 실패하면 이유를 알리고 표시를 끈다(R5)', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('a'));
    chmodSync(dir, 0o555); // 최종 이름을 만들 수 없게
    try {
      c.stop();
      recorders[0].events.done();
      await c.whenIdle();
      expect(notices[0]).toMatch(/^녹화를 저장하지 못했습니다: (EACCES|EPERM)$/);
      expect(shown.at(-1)).toBeNull();
      expect(c.active).toBe(false);
    } finally { chmodSync(dir, 0o755); }
  });
  it('조각 쓰기가 실패하면 녹화기를 멈추고, 끝나면 이유를 알린다(R5)', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController({ ...deps, open: async (d, at) => {
      const f = await openRecordingFile(d, at);
      return { ...f, append: async () => { throw errno('ENOSPC'); } };
    } });
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('a'));
    await tick();
    expect(recorders[0].stops, '쓰기 오류면 녹화기를 멈춘다').toBe(1);
    recorders[0].events.done();
    await c.whenIdle();
    expect(notices).toEqual(['녹화를 저장하지 못했습니다: ENOSPC']);
    expect(readdirSync(dir), '임시 파일을 지운다').toEqual([]);
  });
  it('녹화기가 실패하면(시작 전이든 후든) 임시 파일을 지우고 알린다. 지원하지 않으면 그 글(R7)', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.failed({ unsupported: true });
    await c.whenIdle();
    expect(notices).toEqual(['이 기기에서는 MP4로 녹화할 수 없습니다']);
    expect(shown.filter((s) => s !== null)).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
    await c.start(2);
    recorders[1].events.started();
    recorders[1].events.failed({ error: new Error('track') });
    await c.whenIdle();
    expect(notices.at(-1)).toBe('녹화를 저장하지 못했습니다: track');
    expect(shown.at(-1)).toBeNull();
  });
  it('알림은 녹화마다 한 번만(done 뒤 failed·done이 또 와도)', async () => {
    const { deps, notices, recorders } = fakeDeps(tmp());
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.done();
    recorders[0].events.done();
    recorders[0].events.failed({ error: new Error('late') });
    await c.whenIdle();
    await tick();
    expect(notices).toHaveLength(1);
  });
  it('받은 조각이 없으면(시작하자마자 멈춤) 빈 파일을 남기지 않고 그 이유를 알린다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    c.stop();
    recorders[0].events.done();
    await c.whenIdle();
    expect(readdirSync(dir)).toEqual([]);
    expect(notices).toEqual(['녹화한 내용이 없어 저장하지 않았습니다']);
  });
  it('녹화기를 띄우다 바로 예외가 나도 녹화가 굳지 않는다: 알리고, 임시 파일을 지우고, 다시 시작할 수 있다(검증 1회차 지적)', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    let throws = true;
    const c = new RecordingController({ ...deps, startRecorder: (t, e) => { if (throws) throw new Error('view 실패'); return deps.startRecorder(t, e); } });
    await c.start(1);
    await c.whenIdle();
    expect(c.active).toBe(false);
    expect(notices).toEqual(['녹화를 저장하지 못했습니다: view 실패']);
    expect(shown.at(-1)).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    throws = false;
    await c.start(2);
    expect(recorders).toHaveLength(1);
  });
  it('시작 중에 중지하면 녹화기에 바로 멈추라고 한다', async () => {
    const { deps, recorders } = fakeDeps(tmp());
    const c = new RecordingController(deps);
    await c.start(1);
    c.stop();
    expect(recorders[0].stops).toBe(1);
  });
  it('종료: 녹화 중이면 멈추고 저장을 기다린다. 상한을 넘으면 기다리지 않는다(R3)', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    expect(await c.finishForQuit(1000), '녹화 중이 아니면 바로').toBe('idle');
    await c.start(1);
    recorders[0].events.started();
    const waiting = c.finishForQuit(1000);
    expect(recorders[0].stops).toBe(1);
    recorders[0].events.done();
    expect(await waiting).toBe('finished');
    expect(notices).toHaveLength(1);
    await c.start(2);
    recorders[1].events.started();
    expect(await c.finishForQuit(20), '녹화기가 끝을 알리지 않으면 상한 뒤 그대로').toBe('timeout');
  });
});

describe('녹화가 시작되지 않고 걸리면 (검증 2회차 지적, R5·R6 앱이 멈추지 않는다)', () => {
  it('녹화기가 상한 안에 시작을 알리지 않으면 녹화기를 닫고, 임시 파일을 지우고, 알리고, 다시 시작할 수 있다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController({ ...deps, startTimeoutMs: 30 });
    await c.start(1);
    c.stop(); // 사람이 멈추려 해도 녹화기가 답하지 않는다
    await c.whenIdle();
    expect(recorders[0].cancels).toBe(1);
    expect(c.active).toBe(false);
    expect(notices).toEqual(['녹화를 저장하지 못했습니다: 녹화를 시작하지 못했습니다']);
    expect(readdirSync(dir)).toEqual([]);
    await c.start(2);
    expect(recorders).toHaveLength(2);
  });
  it('상한 안에 시작했으면 그 뒤로는 상한이 없다', async () => {
    const { deps, notices, recorders } = fakeDeps(tmp());
    const c = new RecordingController({ ...deps, startTimeoutMs: 30 });
    await c.start(1);
    recorders[0].events.started();
    await new Promise((r) => setTimeout(r, 80));
    expect([c.active, recorders[0].cancels, notices]).toEqual([true, 0, []]);
  });
});

describe('앱 종료 판단 (R3, 검증 2회차 지적: 시스템 종료를 막지 않는다)', () => {
  const base = { recording: true, state: 'none' as const, systemEnding: false };
  it('녹화 중이 아니면 그대로 끝낸다', () => {
    expect(quitAction({ ...base, recording: false })).toBe('allow');
  });
  it('녹화 중이면 막고 저장을 기다린다. 기다리는 동안 다시 온 종료도 막는다. 다 되면 끝낸다', () => {
    expect(quitAction(base)).toBe('waitThenQuit');
    expect(quitAction({ ...base, state: 'waiting' })).toBe('hold');
    expect(quitAction({ ...base, state: 'ready' })).toBe('allow');
  });
  it('macOS 시스템 종료·로그아웃 중이면 녹화 중이어도·기다리는 중이어도 막지 않는다(막으면 macOS가 종료를 취소한다)', () => {
    expect(quitAction({ ...base, systemEnding: true })).toBe('allow');
    expect(quitAction({ ...base, state: 'waiting', systemEnding: true })).toBe('allow');
  });
});
