import { mkdir, open, unlink, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stampedName } from './capture';

/**
 * 사람 녹화(작업 20261201-recording, docs/spec-recording.md, ADR-0012): 파일 이름, 최종 이름 파일에 바로 이어 쓰기,
 * 알림 글, 녹화 상태, 종료 판단. Electron 쪽(녹화기 view)은 recorder.ts가 맡고 여기서는 RecorderEvents로만 만난다
 */

/** "Agent Browser 녹화 YYYY-MM-DD HH.MM.SS.mp4"(지역 시각, 녹화를 시작한 때). 둘째부터 " (n)" */
export function recordingFileName(at: Date, n = 1): string {
  return stampedName('Agent Browser 녹화', at, n, 'mp4');
}

/** 앱 종료 때 녹화 마무리(마지막 조각)를 기다리는 상한(ms). 넘으면 그대로 끝낸다(R3: 종료가 막히지 않게). 쓴 데까지는 파일에 있다 */
export const RECORDING_QUIT_WAIT_MS = 10_000;
/** 녹화기가 시작을 알리기까지 기다리는 상한(ms). 넘으면 화면 받기가 걸린 것으로 보고 끝낸다(앱이 "녹화 중"으로 굳지 않게) */
export const RECORDER_START_TIMEOUT_MS = 15_000;
/** 중지 뒤 녹화기가 끝을 알리기까지 기다리는 상한(ms). 넘으면 녹화기를 닫고 쓴 데까지로 끝낸다 */
export const RECORDER_STOP_TIMEOUT_MS = 10_000;

/**
 * 앱 종료 때 할 일(R3, ADR-0012 4). 녹화 중이면 막고 끝을 기다린 뒤 끝낸다(waitThenQuit). 기다리는 동안 다시 온 종료
 * (창을 닫으면 두 번 온다, 다시 누른 ⌘Q)도 막는다(hold). 다만 macOS 시스템 종료·로그아웃 중이면 막지 않는다:
 * 막으면 macOS가 "앱이 종료를 취소했다"며 시스템 종료를 멈춘다. 그때도 쓴 데까지는 보이는 파일로 남는다
 */
export function quitAction(s: { recording: boolean; state: 'none' | 'waiting' | 'ready'; systemEnding: boolean }): 'allow' | 'hold' | 'waitThenQuit' {
  if (s.systemEnding || s.state === 'ready') return 'allow';
  if (s.state === 'waiting') return 'hold';
  return s.recording ? 'waitThenQuit' : 'allow';
}
/**
 * 시스템 종료·로그아웃 표시(powerMonitor shutdown). 그 뒤 곧 오는 종료 한 번에만 쓴다: 다른 앱이 로그아웃을 취소하면
 * 종료가 오지 않으므로 창(windowMs)이 지나면 거짓, 종료에 한 번 쓰면 거짓(검증 4회차 지적)
 */
export class SystemEnding {
  private until = 0;
  constructor(private readonly windowMs: number) {}
  mark(now: number): void { this.until = now + this.windowMs; }
  active(now: number): boolean { return now < this.until; }
  /** 이번 종료에 쓴다: 참이었으면 참을 돌려주고 지운다 */
  consume(now: number): boolean {
    const on = this.active(now);
    this.until = 0;
    return on;
  }
}
/** 시스템 종료 표시가 이어지는 시간(ms). macOS는 로그아웃을 확정하면 바로 앱에 종료를 묻는다. 그 사이만 넉넉히 덮는다 */
export const SYSTEM_ENDING_WINDOW_MS = 30_000;
/** 같은 초에 이름을 바꿔 가며 시도할 최대 수(capture.ts와 같은 뜻) */
const MAX_SAME_NAME_TRIES = 100;

export interface RecordingFile {
  /** 열어 둔 최종 경로(다운로드 폴더의 보이는 이름) */
  path: string;
  /** 조각을 이어 쓴다. 부른 차례대로 쓴다(기다리지 않고 잇달아 불러도 순서가 바뀌지 않는다) */
  append(data: Buffer): Promise<void>;
  /** 다 쓴 뒤 닫는다. 파일은 그대로 남는다 */
  close(): Promise<void>;
  /** 닫고 파일을 지운다(받은 것이 없는 빈 녹화) */
  remove(): Promise<void>;
}

/**
 * 다운로드 폴더에 최종 이름 파일을 처음부터 만든다(ADR-0012 2: 숨은 임시 파일·끝의 옮기기 없음). 폴더가 없으면 만들고,
 * 같은 이름이 있으면 덮어쓰지 않고(`wx`) 다음 번호. 쓸 수 없으면 여기서 오류(녹화를 시작하지 않는다, R5).
 * 조각 MP4라 어느 길로 끝나든 쓴 데까지 재생된다
 */
export async function openRecordingFile(dir: string, at: Date): Promise<RecordingFile> {
  await mkdir(dir, { recursive: true });
  let handle: FileHandle | undefined;
  let path = '';
  for (let n = 1; !handle; n++) {
    path = join(dir, recordingFileName(at, n));
    try {
      handle = await open(path, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= MAX_SAME_NAME_TRIES) throw e;
    }
  }
  const fh = handle;
  let chain: Promise<unknown> = Promise.resolve();
  let closed = false;
  const close = async () => {
    await chain;
    if (!closed) { closed = true; await fh.close(); }
  };
  return {
    path,
    append(data) {
      // appendFile은 짧게 써진 만큼을 이어서 다 쓴다(write 한 번은 일부만 쓸 수 있다)
      const written = chain.then(() => fh.appendFile(data));
      chain = written.catch(() => undefined);
      return written;
    },
    close,
    async remove() {
      await close().catch(() => undefined);
      await unlink(path).catch(() => undefined);
    },
  };
}

/** 녹화 결과. error에 path가 있으면 쓴 데까지는 그 파일에 남았다 */
export type RecordingResult = { path: string } | { error: Error; path?: string } | { unsupported: true } | { empty: true };

/** 실패 이유를 사람이 읽을 한국어로(ADR-0012 10). 오류 코드는 쉬운 말과 할 일로, 녹화기의 영어 메시지는 보이지 않는다 */
export function failureReason(e: Error): string {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return '다운로드 폴더에 쓸 권한이 없습니다. 폴더 권한을 확인한 뒤 다시 녹화하세요';
  if (code === 'ENOSPC' || code === 'EDQUOT') return '디스크 공간이 부족합니다. 공간을 비운 뒤 다시 녹화하세요';
  if (code === 'ENOENT' || code === 'ENOTDIR') return '다운로드 폴더를 찾을 수 없습니다. 폴더를 확인한 뒤 다시 녹화하세요';
  if (code) return `파일을 쓰지 못했습니다(${code}). 다시 녹화해 보세요`;
  // 이 앱이 만든 이유(한국어)는 그대로, 그 밖(Chromium의 영어 메시지 등)은 한 가지 글로
  return /[가-힣]/.test(e.message) ? e.message : '녹화기에 문제가 생겼습니다. 다시 녹화해 보세요';
}

/** 녹화 결과 알림 글(R1·R5·R7) */
export function recordingNotice(r: RecordingResult): string {
  if ('unsupported' in r) return '이 기기에서는 MP4로 녹화할 수 없습니다';
  if ('empty' in r) return '녹화한 내용이 없어 저장하지 않았습니다';
  if ('error' in r) {
    return r.path === undefined
      ? `녹화하지 못했습니다: ${failureReason(r.error)}`
      : `녹화가 중간에 멈췄습니다: ${failureReason(r.error)}. 거기까지는 저장했습니다: ${basename(r.path)}`;
  }
  return `녹화를 저장했습니다: ${basename(r.path)}`;
}

/** 녹화기(recorder.ts)가 알리는 것. 조각은 받은 차례대로 온다 */
export interface RecorderEvents {
  /** 탭의 화면·소리를 받아 녹화를 시작했다 */
  started(): void;
  chunk(data: Buffer): void;
  /** 녹화가 끝났고 마지막 조각까지 보냈다(중지, 탭 닫힘으로 트랙이 끝남) */
  done(): void;
  /** 녹화하지 못했다(지원하지 않음, 녹화기 오류) */
  failed(reason: { unsupported: true } | { error: Error }): void;
}
export interface RecorderHandle {
  stop(): void;
  /** 녹화기를 알림 없이 닫는다(시작·중지가 상한 안에 끝나지 않을 때) */
  cancel(): void;
}
/** 녹화 중 표시: 녹화하는 탭(사람 탭 id)과 시작 시각(경과 시간) */
export interface RecordingShown { target: number; startedAt: number }

export interface RecordingDeps {
  /** 저장 폴더(다운로드 폴더) */
  dir: string;
  now(): Date;
  /** 그 탭의 녹화기를 띄운다 */
  startRecorder(target: number, events: RecorderEvents): RecorderHandle;
  /** 녹화 중 표시를 켜고 끈다(null) */
  show(s: RecordingShown | null): void;
  /** 사람에게 알린다(패널 알림) */
  notify(text: string): void;
  /** 녹화기 시작 상한(기본 RECORDER_START_TIMEOUT_MS) */
  startTimeoutMs?: number;
  /** 중지 뒤 끝 상한(기본 RECORDER_STOP_TIMEOUT_MS) */
  stopTimeoutMs?: number;
  /** 녹화 파일 열기(기본 openRecordingFile. 시험이 쓰기 오류를 흉내 낼 때 바꾼다) */
  open?(dir: string, at: Date): Promise<RecordingFile>;
}

interface Run {
  target: number;
  file?: RecordingFile;
  handle?: RecorderHandle;
  stopRequested: boolean;
  stopSent: boolean;
  /** 마지막으로 부른 쓰기(오류는 writeError로 옮겨 삼킨다) */
  writes: Promise<void>;
  writeError?: Error;
  /** 녹화기 시작·중지 상한 타이머(끝나면 지운다) */
  startTimer?: NodeJS.Timeout;
  stopTimer?: NodeJS.Timeout;
  /** 파일에 다 써진 조각 크기의 합. 0이면(시작하자마자 멈춤, 첫 쓰기부터 실패) 빈 파일을 남기지 않는다 */
  written: number;
  /** 끝내는 중이거나 끝났다(알림은 녹화마다 한 번) */
  ending: boolean;
}

/** 진행 중인 녹화는 하나(R6). 끝나면(저장·실패) 표시를 끄고 한 번 알린다 */
export class RecordingController {
  private current: Run | undefined;
  private idleWaiters: (() => void)[] = [];

  constructor(private readonly deps: RecordingDeps) {}

  /** 녹화 중(시작하는 중·끝내는 중 포함) */
  get active(): boolean { return this.current !== undefined; }
  /** 녹화하는 탭 */
  get target(): number | undefined { return this.current?.target; }

  /** 그 탭을 녹화한다. 이미 녹화 중이면 아무것도 하지 않는다(R6) */
  async start(target: number): Promise<void> {
    if (this.current) return;
    const run: Run = { target, stopRequested: false, stopSent: false, writes: Promise.resolve(), written: 0, ending: false };
    this.current = run;
    const at = this.deps.now();
    try {
      run.file = await (this.deps.open ?? openRecordingFile)(this.deps.dir, at);
    } catch (e) {
      this.end(run, { error: e as Error });
      return;
    }
    const file = run.file;
    const mine = (fn: () => void) => () => { if (this.current === run && !run.ending) fn(); };
    const events: RecorderEvents = {
      started: mine(() => { clearTimeout(run.startTimer); this.deps.show({ target, startedAt: at.getTime() }); }),
      chunk: (data) => {
        if (this.current !== run || run.ending || run.writeError) return;
        run.writes = file.append(data).then(() => { run.written += data.length; }, (e: Error) => {
          if (run.writeError) return;
          run.writeError = e; // 더 써도 이어지지 않는다(조각이 빠진 MP4). 멈추고 끝나면 알린다
          this.sendStop(run);
        });
      },
      done: mine(() => { void this.finish(run); }),
      failed: (reason) => { if (this.current === run && !run.ending) void this.fail(run, reason); },
    };
    // 시작이 걸리면(화면 받기가 답하지 않음) 녹화기를 닫고 끝낸다. 시작하면 지운다
    run.startTimer = setTimeout(() => {
      if (this.current !== run || run.ending) return;
      run.handle?.cancel();
      void this.fail(run, { error: new Error('녹화를 시작하지 못했습니다') });
    }, this.deps.startTimeoutMs ?? RECORDER_START_TIMEOUT_MS);
    try {
      run.handle = this.deps.startRecorder(target, events);
    } catch (e) {
      // 녹화기를 띄우지 못하면 "진행 중"으로 굳지 않게 끝낸다(검증 1회차 지적)
      await this.fail(run, { error: e as Error });
      return;
    }
    if (run.stopRequested) this.sendStop(run);
  }

  /** 녹화를 멈춘다. 녹화기가 마지막 조각을 보낸 뒤(done) 저장한다 */
  stop(): void {
    const run = this.current;
    if (!run) return;
    run.stopRequested = true;
    this.sendStop(run);
  }

  /** 녹화가 없을 때까지 기다린다 */
  whenIdle(): Promise<void> {
    if (!this.current) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /** 앱 종료(R3): 녹화 중이면 멈추고 끝날 때까지 기다린다. 상한을 넘으면 기다리지 않는다(종료가 막히지 않게) */
  async finishForQuit(limitMs: number): Promise<'idle' | 'finished' | 'timeout'> {
    if (!this.current) return 'idle';
    this.stop();
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), limitMs); });
    try {
      return await Promise.race([this.whenIdle().then(() => 'finished' as const), limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 녹화기에 멈추라고 한다(사람의 중지·종료·쓰기 실패 모두 이 길). 끝을 알리지 않으면 상한 뒤 닫고 쓴 데까지로 끝낸다(ADR-0012 9) */
  private sendStop(run: Run): void {
    if (!run.handle || run.stopSent) return;
    run.stopSent = true;
    run.handle.stop();
    run.stopTimer = setTimeout(() => {
      if (this.current !== run || run.ending) return;
      run.handle?.cancel();
      void this.fail(run, { error: new Error('녹화기가 멈추지 않았습니다') });
    }, this.deps.stopTimeoutMs ?? RECORDER_STOP_TIMEOUT_MS);
  }

  /** 녹화기가 끝을 알렸다(마지막 조각까지 받음) */
  private async finish(run: Run): Promise<void> {
    await this.settle(run, run.writeError ? { error: run.writeError } : undefined);
  }

  /** 녹화기가 실패했거나 상한을 넘었다 */
  private async fail(run: Run, reason: { unsupported: true } | { error: Error }): Promise<void> {
    await this.settle(run, run.writeError && 'error' in reason ? { error: run.writeError } : reason);
  }

  /**
   * 파일을 닫고 결과를 정한다. 다 써진 것이 없으면 빈 파일을 지운다. 있으면 실패여도 그 파일은 남기고(쓴 데까지 재생된다,
   * ADR-0012 2) 알림에 파일 이름을 넣는다
   */
  private async settle(run: Run, problem: { unsupported: true } | { error: Error } | undefined): Promise<void> {
    run.ending = true;
    await run.writes;
    const file = run.file;
    if (!file) return this.end(run, problem ?? { empty: true });
    if (run.written === 0) {
      await file.remove();
      return this.end(run, problem ?? { empty: true });
    }
    let closeError: Error | undefined;
    await file.close().catch((e: Error) => { closeError = e; });
    const error = problem && 'error' in problem ? problem.error : closeError;
    this.end(run, error ? { error, path: file.path } : { path: file.path });
  }

  private end(run: Run, result: RecordingResult): void {
    run.ending = true;
    clearTimeout(run.startTimer);
    clearTimeout(run.stopTimer);
    if (this.current === run) this.current = undefined;
    this.deps.show(null);
    this.deps.notify(recordingNotice(result));
    for (const w of this.idleWaiters.splice(0)) w();
  }
}
