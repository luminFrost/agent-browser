import { constants } from 'node:fs';
import { copyFile, link, mkdir, open, unlink, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stampedName } from './capture';

/**
 * 사람 녹화(작업 20261201-recording, docs/spec-recording.md, ADR-0012): 파일 이름, 임시 파일에 이어 쓰기와 최종 이름으로 옮기기,
 * 알림 글, 녹화 상태. Electron 쪽(녹화기 view)은 recorder.ts가 맡고 여기서는 RecorderEvents로만 만난다
 */

/** "Agent Browser 녹화 YYYY-MM-DD HH.MM.SS.mp4"(지역 시각, 녹화를 시작한 때). 둘째부터 " (n)" */
export function recordingFileName(at: Date, n = 1): string {
  return stampedName('Agent Browser 녹화', at, n, 'mp4');
}
const partName = (at: Date, n: number) => `.${recordingFileName(at, n)}.part`;

/** 앱 종료 때 녹화 마무리(마지막 조각·저장)를 기다리는 상한(ms). 넘으면 그대로 끝낸다(R3: 종료가 막히지 않게) */
export const RECORDING_QUIT_WAIT_MS = 10_000;
/** 녹화기가 시작을 알리기까지 기다리는 상한(ms). 넘으면 화면 받기가 걸린 것으로 보고 끝낸다(앱이 "녹화 중"으로 굳지 않게) */
export const RECORDER_START_TIMEOUT_MS = 15_000;

/**
 * 앱 종료 때 할 일(R3, ADR-0012 4). 녹화 중이면 막고 저장을 기다린 뒤 끝낸다(waitThenQuit). 기다리는 동안 다시 온 종료
 * (창을 닫으면 두 번 온다, 다시 누른 ⌘Q)도 막는다(hold). 다만 macOS 시스템 종료·로그아웃 중이면 막지 않는다:
 * 막으면 macOS가 "앱이 종료를 취소했다"며 시스템 종료를 멈춘다. 그때 녹화는 쓴 데까지 임시 파일로 남는다
 */
export function quitAction(s: { recording: boolean; state: 'none' | 'waiting' | 'ready'; systemEnding: boolean }): 'allow' | 'hold' | 'waitThenQuit' {
  if (s.systemEnding || s.state === 'ready') return 'allow';
  if (s.state === 'waiting') return 'hold';
  return s.recording ? 'waitThenQuit' : 'allow';
}
/** 같은 초에 이름을 바꿔 가며 시도할 최대 수(capture.ts와 같은 뜻) */
const MAX_SAME_NAME_TRIES = 100;
/** 하드 링크를 못 하는 파일 시스템(FAT·SMB 등)이면 덮어쓰지 않는 복사로 옮긴다 */
const NO_LINK = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS', 'EMLINK']);

export interface RecordingFile {
  /** 조각을 이어 쓴다. 부른 차례대로 쓴다(기다리지 않고 잇달아 불러도 순서가 바뀌지 않는다) */
  append(data: Buffer): Promise<void>;
  /** 다 쓴 뒤 닫고, 최종 이름(덮어쓰지 않음)으로 옮기고 임시 파일을 지운다. 최종 경로를 돌려준다 */
  finish(): Promise<string>;
  /** 닫고 임시 파일을 지운다(최종 파일을 만들지 않는다) */
  abort(): Promise<void>;
}

/** 최종 이름으로 옮기는 파일 연산(시험이 링크 불가·복사 중 실패를 흉내 낼 때 바꾼다) */
export interface PlaceOps {
  link(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string, mode: number): Promise<void>;
}
/** 다운로드 폴더에 숨은 임시 파일을 만든다(폴더가 없으면 만든다). 쓸 수 없으면 여기서 오류(녹화를 시작하지 않는다, R5) */
export async function openRecordingFile(dir: string, at: Date, ops: PlaceOps = { link, copyFile }): Promise<RecordingFile> {
  await mkdir(dir, { recursive: true });
  let handle: FileHandle | undefined;
  let part = '';
  for (let n = 1; !handle; n++) {
    part = join(dir, partName(at, n));
    try {
      handle = await open(part, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= MAX_SAME_NAME_TRIES) throw e;
    }
  }
  const fh = handle;
  let chain: Promise<unknown> = Promise.resolve();
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await fh.close(); } };
  /** 덮어쓰지 않고 최종 이름을 만든다: 링크(또는 복사)가 EEXIST면 다음 번호 */
  const place = async (): Promise<string> => {
    for (let n = 1; ; n++) {
      const path = join(dir, recordingFileName(at, n));
      try {
        await ops.link(part, path);
        return path;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? '';
        if (code === 'EEXIST' && n < MAX_SAME_NAME_TRIES) continue;
        if (!NO_LINK.has(code)) throw e;
      }
      try {
        await ops.copyFile(part, path, constants.COPYFILE_EXCL);
        return path;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        // 복사가 중간에 실패하면(ENOSPC 등) 잘린 파일이 최종 이름으로 남지 않게 지운다. EEXIST면 그 파일은 남의 것이라 건드리지 않는다
        if (code !== 'EEXIST') await unlink(path).catch(() => undefined);
        if (code !== 'EEXIST' || n >= MAX_SAME_NAME_TRIES) throw e;
      }
    }
  };
  return {
    append(data) {
      // appendFile은 짧게 써진 만큼을 이어서 다 쓴다(write 한 번은 일부만 쓸 수 있다)
      const written = chain.then(() => fh.appendFile(data));
      chain = written.catch(() => undefined);
      return written;
    },
    async finish() {
      await chain;
      await close();
      const path = await place();
      await unlink(part).catch(() => undefined); // 최종 파일은 이미 있다. 임시 파일이 남아도 녹화는 잃지 않는다
      return path;
    },
    async abort() {
      await chain;
      await close().catch(() => undefined);
      await unlink(part).catch(() => undefined);
    },
  };
}

export type RecordingResult = { path: string } | { error: Error } | { unsupported: true } | { empty: true };
/** 녹화 결과 알림 글(R1·R5·R7) */
export function recordingNotice(r: RecordingResult): string {
  if ('path' in r) return `녹화를 저장했습니다: ${basename(r.path)}`;
  if ('unsupported' in r) return '이 기기에서는 MP4로 녹화할 수 없습니다';
  if ('empty' in r) return '녹화한 내용이 없어 저장하지 않았습니다';
  return `녹화를 저장하지 못했습니다: ${(r.error as NodeJS.ErrnoException).code ?? r.error.message}`;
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
  /** 녹화기를 알림 없이 닫는다(시작이 걸렸을 때) */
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
  /** 임시 파일 열기(기본 openRecordingFile. 시험이 쓰기 오류를 흉내 낼 때 바꾼다) */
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
  /** 녹화기 시작 상한 타이머(시작하거나 끝나면 지운다) */
  startTimer?: NodeJS.Timeout;
  /** 받은 조각 크기의 합. 0이면(시작하자마자 멈춤) 빈 파일을 남기지 않는다 */
  bytes: number;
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
    const run: Run = { target, stopRequested: false, stopSent: false, writes: Promise.resolve(), bytes: 0, ending: false };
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
        run.bytes += data.length;
        run.writes = file.append(data).catch((e: Error) => {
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

  private sendStop(run: Run): void {
    if (!run.handle || run.stopSent) return;
    run.stopSent = true;
    run.handle.stop();
  }

  private async finish(run: Run): Promise<void> {
    run.ending = true;
    await run.writes;
    const file = run.file as RecordingFile;
    if (run.writeError || run.bytes === 0) {
      await file.abort();
      return this.end(run, run.writeError ? { error: run.writeError } : { empty: true });
    }
    try {
      this.end(run, { path: await file.finish() });
    } catch (e) {
      this.end(run, { error: e as Error });
    }
  }

  private async fail(run: Run, reason: { unsupported: true } | { error: Error }): Promise<void> {
    run.ending = true;
    await run.writes;
    await run.file?.abort();
    this.end(run, reason);
  }

  private end(run: Run, result: RecordingResult): void {
    run.ending = true;
    clearTimeout(run.startTimer);
    if (this.current === run) this.current = undefined;
    this.deps.show(null);
    this.deps.notify(recordingNotice(result));
    for (const w of this.idleWaiters.splice(0)) w();
  }
}
