// 녹화기 페이지(작업 20261201-recording, ADR-0012). 모듈이 아닌 스크립트로 읽힌다.
// main이 녹화 대상 탭을 화면·소리 받기 처리기에 걸어 둔 뒤 startRecording()을 부른다. 조각은 받은 차례대로 보낸다
// (차례가 바뀌면 MP4가 깨진다: 스파이크에서 AVFoundation "Cannot Decode")
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 전역 Window 확장(preload가 연 recorderApi, main이 부르는 startRecording)
interface Window {
  recorderApi: {
    started(): void;
    chunk(data: Uint8Array): void;
    done(): void;
    failed(reason: { unsupported: true } | { message: string }): void;
    onStop(listener: () => void): void;
  };
  startRecording(): Promise<void>;
}

{
  const api = window.recorderApi;
  /** H.264 영상 + AAC 소리 MP4(spec-recording 사람 결정) */
  const MP4_TYPE = 'video/mp4;codecs=avc1,mp4a.40.2';
  /** 조각을 달라고 하는 간격(ms). MP4는 이것을 따르지 않고 키프레임마다 주지만(ADR-0012), 따르는 버전이면 메모리에 덜 쌓인다 */
  const TIMESLICE_MS = 1000;
  let recorder: MediaRecorder | undefined;
  /** 녹화기가 준비되기 전에 온 중지(시작하자마자 다시 누름). 시작하면 바로 멈춘다 */
  let stopAsked = false;
  let queue: Promise<void> = Promise.resolve();
  let failed = false;
  const fail = (e: unknown) => {
    if (failed) return;
    failed = true;
    api.failed({ message: e instanceof Error ? e.message : String(e) });
  };
  /** 보낼 일을 차례대로 한다(blob을 읽는 await가 순서를 바꾸지 않게) */
  const inOrder = (job: () => Promise<void> | void) => { queue = queue.then(job).catch(fail); };

  window.startRecording = async () => {
    if (!MediaRecorder.isTypeSupported(MP4_TYPE)) { failed = true; api.failed({ unsupported: true }); return; }
    let stream: MediaStream;
    try {
      // 탭 소리는 그대로 남긴다: 기본값인 잡음 억제·자동 음량·반향 제거가 켜지면 일정한 소리(음악·시험음)를 잡음으로 보고 줄인다
      // (E2E R1에서 440Hz 소리가 3초 사이에 RMS 0.23 → 0.02로 줄었다)
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) { fail(e); return; }
    const rec = new MediaRecorder(stream, { mimeType: MP4_TYPE });
    recorder = rec;
    rec.ondataavailable = (e) => {
      if (e.data.size === 0) return;
      inOrder(async () => api.chunk(new Uint8Array(await e.data.arrayBuffer())));
    };
    rec.onerror = (e) => fail((e as Event & { error?: unknown }).error ?? '녹화기 오류');
    // 중지·탭 닫힘(트랙이 끝나면 MediaRecorder가 스스로 멈춘다) 모두 여기로 온다. 마지막 조각을 보낸 뒤 끝을 알린다
    rec.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      inOrder(() => api.done());
    };
    rec.start(TIMESLICE_MS);
    api.started();
    if (stopAsked) rec.stop();
  };
  api.onStop(() => {
    stopAsked = true;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  });
}
