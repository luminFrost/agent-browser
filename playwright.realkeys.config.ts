import { defineConfig } from '@playwright/test';
// macOS 실제 키 입력 확인(작업 20261130-embedded-reverify V2). 실제 창을 띄우고 OS 키 입력(osascript)을 보낸다.
// 터미널 앱에 "손쉬운 사용" 권한이 있어야 한다(시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용). 없으면 첫 시험이 그 안내와 함께 실패한다
export default defineConfig({ testDir: 'tests/realkeys', workers: 1, timeout: 60_000, reporter: 'list' });
