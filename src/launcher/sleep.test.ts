import { describe, expect, it } from 'vitest';
import { IDLE_SLEEP_MS, dueForSleep, idleTickMs } from './sleep';

describe('쉬는 세션 고르기 (작업 20261203-session-sleep S3)', () => {
  const limit = 1_000;
  it('기본 기준은 30분이다', () => {
    expect(IDLE_SLEEP_MS).toBe(30 * 60_000);
  });
  it('깨어 있고 마지막 활동에서 기준 시간이 지난 세션만 고른다', () => {
    const now = 10_000;
    expect(dueForSleep([
      { id: 'a', asleep: false, lastActivity: now - limit },     // 딱 기준: 잠든다
      { id: 'b', asleep: false, lastActivity: now - limit + 1 }, // 1ms 모자람: 안 잠든다(경계)
      { id: 'c', asleep: true, lastActivity: 0 },                // 이미 잠듦
      { id: 'd', asleep: false, lastActivity: 0 },
    ], now, limit)).toEqual(['a', 'd']);
  });
  it('계속 활동이 있으면 고르지 않는다', () => {
    expect(dueForSleep([{ id: 'a', asleep: false, lastActivity: 9_999 }], 10_000, limit)).toEqual([]);
  });
  it('살펴보는 간격은 기준의 1/4이되 1분을 넘지 않고 50ms보다 짧지 않다', () => {
    expect(idleTickMs(IDLE_SLEEP_MS)).toBe(60_000);
    expect(idleTickMs(1_000)).toBe(250);
    expect(idleTickMs(100)).toBe(50);
  });
});
