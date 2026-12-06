// 작업 20261201-recording (docs/spec-recording.md, ADR-0012): 녹화 파일 이름·최종 이름 파일에 이어 쓰기·알림 글·녹화 상태·종료 판단
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  failureReason, openRecordingFile, quitAction, recordingFileName, recordingNotice, RecordingController as Controller, SystemEnding,
  type RecorderEvents, type RecordingDeps, type RecordingShown,
} from './recording';

// 녹화 중인 채로 끝나는 시험이 있다(다시 시작·시작 상한 등). 그대로 두면 연 파일을 GC가 닫아 Vitest가 처리되지 않은 오류로
// 잡고 `npm test`가 실패로 끝난다(작업 20261206-test-stabilize T1). 시험마다 만든 녹화를 녹화기의 끝 알림으로 마저 끝낸다
const liveControllers: Controller[] = [];
const liveRecorders: { events: RecorderEvents }[] = [];
class RecordingController extends Controller {
  constructor(deps: RecordingDeps) {
    super(deps);
    liveControllers.push(this);
  }
}
afterEach(async () => {
  for (const r of liveRecorders.splice(0)) r.events.done();
  await Promise.all(liveControllers.splice(0).map((c) => c.whenIdle()));
});

const AT = new Date(2026, 11, 1, 9, 5, 3); // 지역 시각 2026-12-01 09:05:03
const NAME = 'Agent Browser 녹화 2026-12-01 09.05.03.mp4';
const tmp = () => mkdtempSync(join(tmpdir(), 'rec-'));
const errno = (code: string) => Object.assign(new Error(code), { code });
const PERMISSION = '다운로드 폴더에 쓸 권한이 없습니다. 폴더 권한을 확인한 뒤 다시 녹화하세요';
const NO_SPACE = '디스크 공간이 부족합니다. 공간을 비운 뒤 다시 녹화하세요';

describe('녹화 파일 이름 (R1)', () => {
  it('지역 시각으로 "Agent Browser 녹화 YYYY-MM-DD HH.MM.SS.mp4", 둘째부터 " (n)"', () => {
    expect(recordingFileName(AT)).toBe(NAME);
    expect(recordingFileName(AT, 3)).toBe('Agent Browser 녹화 2026-12-01 09.05.03 (3).mp4');
  });
});

describe('최종 이름 파일에 바로 이어 쓰기 (R1·R3·R5, ADR-0012 2)', () => {
  it('처음부터 최종 이름(숨은 임시 파일 없음)에 부른 차례대로 이어 쓴다', async () => {
    const dir = tmp();
    const f = await openRecordingFile(dir, AT);
    expect(f.path).toBe(join(dir, NAME));
    expect(readdirSync(dir), '쓰는 동안에도 보이는 최종 이름 하나').toEqual([NAME]);
    // 기다리지 않고 잇달아 불러도 차례가 바뀌지 않는다(조각 순서가 바뀌면 영상이 깨진다)
    await Promise.all(['a', 'bb', 'ccc', 'dddd'].map((s) => f.append(Buffer.from(s))));
    expect(readFileSync(f.path, 'utf8'), '쓴 만큼은 끝나기 전에도 파일에 있다').toBe('abbcccdddd');
    await f.close();
    expect(readdirSync(dir)).toEqual([NAME]);
  });
  it('같은 이름이 있으면 덮어쓰지 않고 " (2)"로 연다. 같은 초에 함께 열어도 겹치지 않는다', async () => {
    const dir = tmp();
    writeFileSync(join(dir, NAME), 'old');
    const [a, b] = await Promise.all([openRecordingFile(dir, AT), openRecordingFile(dir, AT)]);
    await a.append(Buffer.from('A'));
    await b.append(Buffer.from('B'));
    await Promise.all([a.close(), b.close()]);
    expect(readFileSync(join(dir, NAME), 'utf8'), '있던 파일 그대로').toBe('old');
    expect([a.path, b.path].sort()).toEqual([join(dir, recordingFileName(AT, 2)), join(dir, recordingFileName(AT, 3))]);
    expect([a.path, b.path].map((p) => readFileSync(p, 'utf8')).sort()).toEqual(['A', 'B']);
  });
  it('다운로드 폴더가 없으면 만든다', async () => {
    const dir = join(tmp(), 'Downloads', 'new');
    const f = await openRecordingFile(dir, AT);
    expect(existsSync(f.path)).toBe(true);
    await f.remove();
  });
  it('쓸 수 없는 폴더면 여는 때 오류(녹화를 시작하지 않는다, R5)', async () => {
    const dir = tmp();
    chmodSync(dir, 0o555);
    try {
      const err = await openRecordingFile(dir, AT).then(() => undefined, (e: NodeJS.ErrnoException) => e);
      expect(err?.code).toMatch(/EACCES|EPERM/);
    } finally { chmodSync(dir, 0o755); }
  });
  it('remove는 닫고 파일을 지운다(빈 녹화)', async () => {
    const dir = tmp();
    const f = await openRecordingFile(dir, AT);
    await f.remove();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('알림 글: 한국어 이유와 할 일 (R1·R5·R7, ADR-0012 10)', () => {
  it('저장·지원 안 함·빈 녹화', () => {
    expect(recordingNotice({ path: `/d/${NAME}` })).toBe(`녹화를 저장했습니다: ${NAME}`);
    expect(recordingNotice({ unsupported: true })).toBe('이 기기에서는 MP4로 녹화할 수 없습니다');
    expect(recordingNotice({ empty: true })).toBe('녹화한 내용이 없어 저장하지 않았습니다');
  });
  it('녹화하지 못함(남은 것 없음)과 중간에 멈춤(쓴 데까지 남음)', () => {
    expect(recordingNotice({ error: errno('EACCES') })).toBe(`녹화하지 못했습니다: ${PERMISSION}`);
    expect(recordingNotice({ error: errno('ENOSPC'), path: `/d/${NAME}` })).toBe(`녹화가 중간에 멈췄습니다: ${NO_SPACE}. 거기까지는 저장했습니다: ${NAME}`);
  });
  it('오류 코드를 쉬운 말로. 영어 메시지는 보이지 않는다', () => {
    expect(failureReason(errno('EPERM'))).toBe(PERMISSION);
    expect(failureReason(errno('EROFS'))).toBe(PERMISSION);
    expect(failureReason(errno('ENOSPC'))).toBe(NO_SPACE);
    expect(failureReason(errno('ENOENT'))).toBe('다운로드 폴더를 찾을 수 없습니다. 폴더를 확인한 뒤 다시 녹화하세요');
    expect(failureReason(errno('EIO'))).toBe('파일을 쓰지 못했습니다(EIO). 다시 녹화해 보세요');
    expect(failureReason(new Error('녹화를 시작하지 못했습니다'))).toBe('녹화를 시작하지 못했습니다');
    expect(failureReason(new Error('Permission denied'))).toBe('녹화기에 문제가 생겼습니다. 다시 녹화해 보세요');
  });
});

/** 녹화기 흉내: 시작하면 events를 손에 쥐고, stop·cancel이 불린 횟수를 센다 */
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
      liveRecorders.push(r);
      return { stop: () => { r.stops++; }, cancel: () => { r.cancels++; } };
    },
    show: (s: RecordingShown | null) => { shown.push(s); },
    notify: (text: string) => { notices.push(text); },
  };
  return { deps, shown, notices, recorders };
}
const tick = () => new Promise((r) => setImmediate(r));
/** 파일 내용이 그 글자가 될 때까지 기다린다(쓰기는 비동기다) */
async function waitWritten(path: string, text: string) {
  for (let i = 0; i < 200; i++) {
    if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`써지지 않음: ${path}`);
}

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
      expect(notices).toEqual([`녹화하지 못했습니다: ${PERMISSION}`]);
      expect(shown.filter((s) => s !== null)).toEqual([]);
      expect(c.active).toBe(false);
    } finally { chmodSync(dir, 0o755); }
  });
  it('조각 쓰기가 실패하면(디스크 참) 녹화기를 멈추고, 그때까지 쓴 것은 남기고 이유와 파일 이름을 알린다(R5, 검증 3회차 지적)', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    let full = false;
    const c = new RecordingController({ ...deps, open: async (d, at) => {
      const f = await openRecordingFile(d, at);
      return { ...f, append: async (b: Buffer) => { if (full) throw errno('ENOSPC'); return f.append(b); } };
    } });
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('50분'));
    await waitWritten(join(dir, NAME), '50분'); // 첫 조각이 실제로 써진 뒤에 디스크가 찬다(한 틱으로는 부족할 때가 있었다)
    full = true;
    recorders[0].events.chunk(Buffer.from('x'));
    await tick();
    expect(recorders[0].stops, '쓰기 오류면 녹화기를 멈춘다').toBe(1);
    recorders[0].events.done();
    await c.whenIdle();
    expect(readFileSync(join(dir, NAME), 'utf8'), '쓴 데까지 남는다').toBe('50분');
    expect(notices).toEqual([`녹화가 중간에 멈췄습니다: ${NO_SPACE}. 거기까지는 저장했습니다: ${NAME}`]);
    expect(shown.at(-1)).toBeNull();
    expect(c.active).toBe(false);
  });
  it('녹화기가 실패하면: 받은 것이 없으면 파일을 지우고, 있으면 남긴다. 지원하지 않으면 그 글(R7)', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.failed({ unsupported: true });
    await c.whenIdle();
    expect(notices).toEqual(['이 기기에서는 MP4로 녹화할 수 없습니다']);
    expect(shown.filter((s) => s !== null)).toEqual([]);
    expect(readdirSync(dir), '빈 파일은 지운다').toEqual([]);
    await c.start(2);
    recorders[1].events.started();
    recorders[1].events.chunk(Buffer.from('q'));
    recorders[1].events.failed({ error: new Error('track') });
    await c.whenIdle();
    expect(notices.at(-1)).toBe(`녹화가 중간에 멈췄습니다: 녹화기에 문제가 생겼습니다. 다시 녹화해 보세요. 거기까지는 저장했습니다: ${NAME}`);
    expect(readFileSync(join(dir, NAME), 'utf8')).toBe('q');
    expect(shown.at(-1)).toBeNull();
  });
  it('알림은 녹화마다 한 번만(done 뒤 failed·done이 또 와도)', async () => {
    const { deps, notices, recorders } = fakeDeps(tmp());
    const c = new RecordingController(deps);
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('a'));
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
  it('녹화기를 띄우다 바로 예외가 나도 녹화가 굳지 않는다: 알리고, 빈 파일을 지우고, 다시 시작할 수 있다', async () => {
    const dir = tmp();
    const { deps, shown, notices, recorders } = fakeDeps(dir);
    let throws = true;
    const c = new RecordingController({ ...deps, startRecorder: (t, e) => { if (throws) throw new Error('Failed to create WebContentsView'); return deps.startRecorder(t, e); } });
    await c.start(1);
    await c.whenIdle();
    expect(c.active).toBe(false);
    expect(notices).toEqual(['녹화하지 못했습니다: 녹화기에 문제가 생겼습니다. 다시 녹화해 보세요']);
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
  it('종료: 녹화 중이면 멈추고 끝을 기다린다. 상한을 넘으면 기다리지 않는다(R3). 그래도 쓴 것은 파일에 있다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController(deps);
    expect(await c.finishForQuit(1000), '녹화 중이 아니면 바로').toBe('idle');
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('a'));
    const waiting = c.finishForQuit(1000);
    expect(recorders[0].stops).toBe(1);
    recorders[0].events.done();
    expect(await waiting).toBe('finished');
    expect(notices).toHaveLength(1);
    const at2 = new Date(AT.getTime() + 60_000);
    const c2 = new RecordingController({ ...deps, now: () => at2 });
    await c2.start(2);
    recorders[1].events.started();
    recorders[1].events.chunk(Buffer.from('kept'));
    await tick();
    expect(await c2.finishForQuit(20), '녹화기가 끝을 알리지 않으면 상한 뒤 그대로').toBe('timeout');
    expect(readFileSync(join(dir, recordingFileName(at2)), 'utf8'), '상한을 넘겨도 쓴 데까지 보이는 파일로 남는다').toBe('kept');
  });
});

describe('녹화기가 답하지 않으면 (검증 2·3회차 지적, R5·R6 앱이 멈추지 않는다)', () => {
  it('상한 안에 시작을 알리지 않으면 녹화기를 닫고, 빈 파일을 지우고, 알리고, 다시 시작할 수 있다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController({ ...deps, startTimeoutMs: 30 });
    await c.start(1);
    c.stop(); // 사람이 멈추려 해도 녹화기가 답하지 않는다
    await c.whenIdle();
    expect(recorders[0].cancels).toBe(1);
    expect(c.active).toBe(false);
    expect(notices).toEqual(['녹화하지 못했습니다: 녹화를 시작하지 못했습니다']);
    expect(readdirSync(dir)).toEqual([]);
    await c.start(2);
    expect(recorders).toHaveLength(2);
  });
  it('상한 안에 시작했으면 그 뒤로는 시작 상한이 없다', async () => {
    const { deps, notices, recorders } = fakeDeps(tmp());
    const c = new RecordingController({ ...deps, startTimeoutMs: 30 });
    await c.start(1);
    recorders[0].events.started();
    await new Promise((r) => setTimeout(r, 80));
    expect([c.active, recorders[0].cancels, notices]).toEqual([true, 0, []]);
  });
  it('중지 뒤 상한 안에 끝을 알리지 않으면 녹화기를 닫고 쓴 데까지 남긴 채 끝낸다. 다시 시작할 수 있다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    const c = new RecordingController({ ...deps, stopTimeoutMs: 30 });
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('ok'));
    c.stop();
    await c.whenIdle();
    expect(recorders[0].cancels).toBe(1);
    expect(c.active).toBe(false);
    expect(readFileSync(join(dir, NAME), 'utf8')).toBe('ok');
    expect(notices).toEqual([`녹화가 중간에 멈췄습니다: 녹화기가 멈추지 않았습니다. 거기까지는 저장했습니다: ${NAME}`]);
    await c.start(2);
    expect(recorders).toHaveLength(2);
  });
});

describe('앱 종료 판단 (R3, 검증 2회차 지적: 시스템 종료를 막지 않는다)', () => {
  const base = { recording: true, state: 'none' as const, systemEnding: false };
  it('녹화 중이 아니면 그대로 끝낸다', () => {
    expect(quitAction({ ...base, recording: false })).toBe('allow');
  });
  it('녹화 중이면 막고 끝을 기다린다. 기다리는 동안 다시 온 종료도 막는다. 다 되면 끝낸다', () => {
    expect(quitAction(base)).toBe('waitThenQuit');
    expect(quitAction({ ...base, state: 'waiting' })).toBe('hold');
    expect(quitAction({ ...base, state: 'ready' })).toBe('allow');
  });
  it('macOS 시스템 종료·로그아웃 중이면 녹화 중이어도·기다리는 중이어도 막지 않는다(막으면 macOS가 종료를 취소한다)', () => {
    expect(quitAction({ ...base, systemEnding: true })).toBe('allow');
    expect(quitAction({ ...base, state: 'waiting', systemEnding: true })).toBe('allow');
  });
});

describe('시스템 종료 표시는 잠깐만 (검증 4회차 지적: 취소된 로그아웃 뒤 ⌘Q가 저장을 기다리지 않던 것)', () => {
  it('표시한 뒤 창 안에서만 참이고, 지나면 거짓. 한 번 쓰면(그 종료에 썼다) 거짓', () => {
    const s = new SystemEnding(1000);
    expect(s.active(0)).toBe(false);
    s.mark(10_000);
    expect(s.active(10_500)).toBe(true);
    expect(s.active(11_001), '로그아웃이 취소되어 종료가 오지 않았으면 창이 지나 거짓').toBe(false);
    s.mark(20_000);
    expect(s.consume(20_100)).toBe(true);
    expect(s.active(20_200), '그 종료에 한 번 썼으면 거짓').toBe(false);
  });
});

describe('쓰기 실패로 멈출 때도 중지 상한 (검증 4회차 지적, ADR-0012 9)', () => {
  it('쓰기가 실패해 녹화기에 멈추라고 했는데 끝을 알리지 않으면 상한 뒤 닫고 쓴 데까지로 끝낸다', async () => {
    const dir = tmp();
    const { deps, notices, recorders } = fakeDeps(dir);
    let full = false;
    const c = new RecordingController({ ...deps, stopTimeoutMs: 30, open: async (d, at) => {
      const f = await openRecordingFile(d, at);
      return { ...f, append: async (b: Buffer) => { if (full) throw errno('ENOSPC'); return f.append(b); } };
    } });
    await c.start(1);
    recorders[0].events.started();
    recorders[0].events.chunk(Buffer.from('a'));
    await waitWritten(join(dir, NAME), 'a');
    full = true;
    recorders[0].events.chunk(Buffer.from('b'));
    await c.whenIdle();
    expect(recorders[0].cancels).toBe(1);
    expect(c.active).toBe(false);
    expect(notices).toEqual([`녹화가 중간에 멈췄습니다: ${NO_SPACE}. 거기까지는 저장했습니다: ${NAME}`]);
  });
});
