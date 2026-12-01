import { ipcMain, session, WebContentsView, type IpcMainEvent } from 'electron';
import { join } from 'node:path';
import { RECORDER_PARTITION } from '../shared/constants';
import type { RecorderEvents, RecorderHandle } from './recording';

/**
 * 녹화기(작업 20261201-recording, ADR-0012 1): 창에 붙이지 않은 WebContentsView가 녹화 대상 탭의 화면·소리를 MP4로 받는다.
 * OS 창을 늘리지 않고(E1), 사람 창을 닫아도 마지막 조각을 보낼 수 있다. 녹화마다 만들고 끝나면 닫는다.
 * 화면·소리 받기 처리기는 녹화기 전용 파티션에만 둔다(페이지의 getDisplayMedia는 지금처럼 거부된다)
 */
const RECORDER_PAGE = join(__dirname, 'renderer', 'recorder', 'recorder.html');
const RECORDER_PRELOAD = join(__dirname, 'preload', 'recorder.js');

/** 지금 녹화기가 받을 탭(한 번에 하나, R6). 처리기는 이것만 준다 */
let current: { recorder: Electron.WebContents; target: Electron.WebContents } | undefined;
let handlerInstalled = false;
const installHandler = () => {
  if (handlerInstalled) return;
  handlerInstalled = true;
  session.fromPartition(RECORDER_PARTITION).setDisplayMediaRequestHandler((request, callback) => {
    const c = current;
    // 요청이 지금 녹화기에서 왔고 대상 탭이 살아 있을 때만 그 탭을 준다
    const from = request.frame?.top;
    const fromRecorder = !!from && !c?.recorder.isDestroyed() && from.frameToken === c?.recorder.mainFrame.frameToken && from.processId === c.recorder.mainFrame.processId;
    if (!c || c.target.isDestroyed() || !fromRecorder) return callback(null);
    // enableLocalEcho: 녹화하는 동안에도 사람이 그 탭 소리를 듣는다
    callback({ video: c.target.mainFrame, audio: c.target.mainFrame, enableLocalEcho: true });
  });
};

/** 녹화기 → main 알림 이름(preload/recorder.ts와 같다) */
type RecorderChannel = 'recorder:started' | 'recorder:chunk' | 'recorder:done' | 'recorder:failed';

/** 그 탭을 녹화하는 녹화기를 띄운다. 알림은 events로 온다(녹화기마다 끝은 한 번: done 또는 failed) */
export function startRecorder(target: Electron.WebContents, events: RecorderEvents): RecorderHandle {
  installHandler();
  const view = new WebContentsView({
    webPreferences: { partition: RECORDER_PARTITION, preload: RECORDER_PRELOAD, sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  const recorder = view.webContents;
  current = { recorder, target };
  let finished = false;
  /** 멈추라고 했다. 페이지가 준비되기 전에 보낸 알림은 사라질 수 있어 녹화가 시작되면 한 번 더 보낸다 */
  let stopWanted = false;
  const sendStop = () => { if (!finished && !recorder.isDestroyed()) recorder.send('recorder:stop'); };
  // 대상 탭이 닫히면 트랙이 끝나 녹화기가 스스로 멈춘다. 그래도 멈추라고 한 번 더 알린다
  const onTargetGone = () => { stopWanted = true; sendStop(); };
  const listeners = new Map<string, (e: IpcMainEvent, arg?: unknown) => void>();
  const cleanup = () => {
    for (const [channel, fn] of listeners) ipcMain.off(channel, fn);
    listeners.clear();
    if (current?.recorder === recorder) current = undefined;
    if (!target.isDestroyed()) target.off('destroyed', onTargetGone);
    // 마지막 알림을 다 받은 뒤 닫는다(같은 틱에 닫으면 뒤따르는 IPC를 잃을 수 있다)
    setImmediate(() => { if (!recorder.isDestroyed()) recorder.close(); });
  };
  const end = (fn: () => void) => {
    if (finished) return;
    finished = true;
    cleanup();
    fn();
  };
  const on = (channel: RecorderChannel, fn: (arg?: unknown) => void) => {
    const listener = (e: IpcMainEvent, arg?: unknown) => { if (e.sender === recorder && !finished) fn(arg); };
    listeners.set(channel, listener);
    ipcMain.on(channel, listener);
  };
  on('recorder:started', () => { events.started(); if (stopWanted) sendStop(); });
  on('recorder:chunk', (data) => {
    if (data instanceof Uint8Array) events.chunk(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });
  on('recorder:done', () => end(() => events.done()));
  on('recorder:failed', (reason) => end(() => events.failed(
    reason && typeof reason === 'object' && 'unsupported' in reason ? { unsupported: true }
      : { error: new Error(reason && typeof reason === 'object' && 'message' in reason ? String(reason.message) : '녹화기 오류') },
  )));
  recorder.once('render-process-gone', (_e, d) => end(() => events.failed({ error: new Error(`녹화기가 멈췄습니다(${d.reason})`) })));
  target.once('destroyed', onTargetGone);
  recorder.loadFile(RECORDER_PAGE)
    // getDisplayMedia는 사람의 누름(사용자 동작)이 있어야 하므로 userGesture로 부른다
    .then(() => recorder.executeJavaScript('window.startRecording()', true))
    .catch((e: unknown) => end(() => events.failed({ error: e instanceof Error ? e : new Error(String(e)) })));
  return { stop: () => { stopWanted = true; sendStop(); }, cancel: () => end(() => undefined) };
}
