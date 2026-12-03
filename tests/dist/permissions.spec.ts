import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

// 작업 20261203-site-permissions P6: 묶은 앱에 마이크·카메라 사용 설명이 있어야 macOS가 OS 권한 창을 띄운다
// (없으면 사람 탭에서 허용해도 OS가 장치를 주지 않는다). `npm run test:dist`가 먼저 묶는다.
const PLIST = join(resolve(__dirname, '..', '..'), 'release', 'mac-arm64', 'Agent Browser.app', 'Contents', 'Info.plist');
const read = (key: string) => execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', PLIST], { encoding: 'utf8' }).trim();
const HANGUL = /[가-힣]/;

test('P6 Info.plist에 마이크·카메라 사용 설명이 한국어로 들어 있다', () => {
  for (const key of ['NSMicrophoneUsageDescription', 'NSCameraUsageDescription']) {
    const text = read(key);
    expect(text, key).toMatch(HANGUL);
  }
});
