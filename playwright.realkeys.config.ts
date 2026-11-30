import { defineConfig } from '@playwright/test';
// macOS 실제 창 확인(작업 20261130-embedded-reverify). `npm run test:realkeys`(실제 OS 키 입력), `npm run screens:embedded`(상태별 화면).
// 키 입력은 이 명령을 돌리는 앱(Orca에서는 "Orca Agents")이 시스템 설정 → 개인정보 보호 및 보안 → 기기 제어 및 데이터 접근
// (macOS 26까지의 이름은 "손쉬운 사용")에 켜져 있어야 한다. 없으면 첫 시험이 그 안내와 함께 실패한다
export default defineConfig({ testDir: 'tests/realkeys', workers: 1, timeout: 60_000, reporter: 'list' });
