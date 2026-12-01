# ADR-0012: 사람 녹화는 숨은 녹화기 view가 탭 캡처를 MP4로 받아 다운로드 폴더에 이어 쓴다
상태: 승인 · 날짜: 2026-12-01 · 작업: 20261201-recording (정본 docs/spec-recording.md)

## 맥락
- 사람이 보는 내 탭의 영상·소리를 MP4로 남긴다(spec-recording R1~R6). 녹화 중 다른 탭·세션을 봐도 그 탭을 계속 찍어야 한다(R2). 이 앱은 숨긴 탭을 그리지 않는다(CLAUDE.md 함정, ADR-0009).
- OS 창은 사람 창 하나여야 한다(spec-embedded-sessions E1, `listWindows`).
- 스파이크(2026-12-01, macOS arm64, Electron 45.3.2):
  - Q1: 탭 캡처 중인 탭은 `setVisible(false)`로 숨기거나, 다른 view로 덮거나, 창에서 떼어도 계속 그려진다. `backgroundThrottling: true`(사람 탭 설정)에서 `requestAnimationFrame`으로 그리는 페이지도 숨긴 동안 색이 매초 바뀌고 소리도 이어졌다. 따로 그리게 하는 장치가 필요 없다.
  - Q3: `before-quit`에서 종료를 잠시 막고(preventDefault) 녹화를 멈춰 마지막 조각까지 쓴 뒤 다시 `app.quit()` 하면 저장된다. 창 닫기도 같은 길로 간다. 녹화 중인 탭이 닫히면 트랙이 끝나 MediaRecorder가 스스로 멈추고 마지막 조각을 준다.
  - MP4(`video/mp4;codecs=avc1,mp4a.40.2`)는 조각(fragment) MP4다. timeslice를 따르지 않고 키프레임마다 조각을 준다(화면이 계속 바뀌면 약 3초마다, 거의 안 바뀌면 멈출 때 한 번). 조각이 오는 대로 받으면 메모리에 쌓이지 않는다. `mvhd` 길이는 0일 수 있어(조각이 여럿일 때) 길이는 조각(`moof`)의 표본 길이를 더해 본다.
  - 조각을 받은 순서대로 쓰지 않으면(`await blob.arrayBuffer()`가 순서를 바꿈) 영상이 깨진다(AVFoundation "Cannot Decode"). 차례대로 쓰면 AVFoundation·ffmpeg가 오류 없이 읽는다.
  - `videoBitsPerSecond`·`bitsPerSecond`는 적용되지 않았다. 움직이는 회의 같은 화면 약 4Mbps(1시간 약 1.8GB), 무작위 잡음(최악) 67Mbps.
  - 소리를 내지 않는 페이지도 소리 트랙이 생기고 무음이다(-91dB). 오류는 없다.

## 결정
1. **녹화기는 창에 붙이지 않은 `WebContentsView` 하나(녹화마다 만들고 끝나면 닫는다).** 별도 BrowserWindow를 두지 않는다(OS 창 하나 유지, E1). 사람 창 UI 페이지에도 두지 않는다(창을 닫아도 녹화기가 남아 마지막 조각을 쓴다). 자기 전용 메모리 파티션(`recorder`)을 쓰고, 그 세션에만 `setDisplayMediaRequestHandler`를 두어 녹화 대상 탭의 `mainFrame`을 영상·소리로 준다(`enableLocalEcho: true`: 녹화 중에도 사람이 소리를 듣는다). 페이지(`persist:shared`)의 `getDisplayMedia`는 지금처럼 거부된다.
2. **조각은 오는 대로 다운로드 폴더의 숨은 임시 파일(`.<최종 이름>.part`)에 차례로 이어 쓴다.** 녹화기는 조각을 순서대로 보내고(promise 사슬), main도 한 줄로 쓴다. 끝나면 임시 파일을 최종 이름으로 하드 링크(같은 이름이 있으면 EEXIST → ` (2)`…, 덮어쓰지 않음)한 뒤 임시 파일을 지운다. 링크가 안 되는 파일 시스템(EXDEV 등)이면 덮어쓰지 않는 복사(COPYFILE_EXCL)로 한다. 시작할 때 임시 파일을 못 만들면(쓸 수 없는 폴더) 녹화를 시작하지 않고 이유를 알린다(R5).
3. **녹화 대상은 시작할 때 보이는 내 탭에 고정한다.** 세션 탭은 녹화하지 않는다(범위 밖). 한 번에 하나(R6).
4. **앱 종료는 녹화를 마무리할 때까지 기다리되 상한을 둔다.** `before-quit`에서 녹화 중이면 막고, 멈춰 저장한 뒤 다시 끝낸다. 상한(`RECORDING_QUIT_WAIT_MS`)을 넘으면 그대로 끝낸다(종료가 막히지 않게, R3). 그때까지 쓴 임시 파일은 남는다.
5. **R4는 "오류 없이 저장, 영상 있음, 소리 트랙은 무음"(사람 결정 2026-12-01).** 시작 때 소리가 없다고 소리 트랙을 빼면 나중에 소리가 나는 페이지(회의)의 소리를 잃는다.
6. **비트레이트 상한은 두지 않는다.** Chromium이 적용하지 않는다. 파일 크기(1시간 약 2GB)는 알려진 대가로 남긴다.
7. **MP4를 녹화할 수 없는 곳(Linux Electron 45: `isTypeSupported('video/mp4;codecs=avc1,mp4a.40.2')` false, Docker noble 컨테이너에서 확인)에서는 녹화하지 않고 알린다(spec R7, 사람 결정 2026-12-01).** WebM으로 바꿔 저장하지 않는다(회사 PC는 Mac, OS마다 기능이 갈리지 않게). 녹화 E2E(R1~R6)는 macOS `npm test`에서, Linux CI E2E는 R7을 본다.
8. **탭 소리는 처리하지 않고 받는다(`echoCancellation`·`noiseSuppression`·`autoGainControl` false).** 기본값으로 받으면 일정한 소리를 잡음으로 보고 줄였다(E2E R1에서 440Hz 소리가 3초 사이에 RMS 0.23 → 0.02, 2026-12-01). 회의 소리·음악을 들은 그대로 남긴다.

## 결과
- 녹화 중인 탭은 숨겨도 그려지므로 ADR-0009의 구석 1px 배치와 상관이 없다.
- 녹화기 webContents는 녹화하는 동안 런처의 원본 CDP 대상 목록에 보인다(사람 창 UI처럼). 에이전트 세션의 범위에는 들지 않는다.
- macOS 화면 기록 권한(Q2): 자기 앱 탭 캡처는 OS 화면 캡처를 쓰지 않는다. 묶은 앱(`npm run test:dist`)에서 권한 창 없이 녹화되는지로 확인한다.
