import { contextBridge, ipcRenderer } from 'electron';

// 샌드박스 preload: 녹화기 페이지(작업 20261201-recording, ADR-0012)가 main에 녹화 조각과 상태를 보낸다.
// 녹화기 파일이 아닌 페이지에는 열지 않는다. main도 보낸 webContents가 그 녹화기인지 다시 본다
const isRecorder = location.protocol === 'file:' && location.pathname.endsWith('/renderer/recorder/recorder.html');
if (isRecorder) contextBridge.exposeInMainWorld('recorderApi', {
  started: () => ipcRenderer.send('recorder:started'),
  chunk: (data: Uint8Array) => ipcRenderer.send('recorder:chunk', data),
  done: () => ipcRenderer.send('recorder:done'),
  failed: (reason: { unsupported: true } | { message: string }) => ipcRenderer.send('recorder:failed', reason),
  onStop: (listener: () => void) => { ipcRenderer.on('recorder:stop', () => listener()); },
});
