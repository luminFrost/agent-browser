import { describe, expect, it } from 'vitest';
import { IDLE_SLEEP_MS, answerBlock, dueForSleep, idleTickMs, planTick, type IdleState } from './sleep';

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
  it('S5: 막힌 세션은 막힌 동안 살필 때마다 다시 묻기만 하고 잠재우지 않으며, 풀린 때부터 기준 시간 뒤에 잠든다', () => {
    const s: IdleState & { busy: boolean } = { asleep: false, lastActivity: 0, blocked: false, busy: false };
    const tick = 250;
    // 기준 시간이 지나 잠재우려 했으나 보는 중이라 막혔다
    expect(planTick([['a', s]], limit, limit)).toEqual({ recheck: [], sleep: ['a'] });
    Object.assign(s, answerBlock('viewing', limit));
    expect(s.blocked).toBe(true);
    // 막힌 동안: 매번 다시 묻고(recheck), 잠재우지 않는다. 여전히 막혔다고 답하면 세기를 미룬다
    let now = limit;
    for (let i = 0; i < 20; i++) {
      now += tick;
      expect(planTick([['a', s]], now, limit), `${now}ms`).toEqual({ recheck: ['a'], sleep: [] });
      Object.assign(s, answerBlock('viewing', now));
    }
    // 풀렸다(보기 끝): 그때부터 센다
    now += tick;
    Object.assign(s, answerBlock(undefined, now));
    const freed = now;
    expect(s.blocked).toBe(false);
    for (now = freed + tick; now < freed + limit; now += tick) expect(planTick([['a', s]], now, limit).sleep, `${now}ms`).toEqual([]);
    expect(planTick([['a', s]], freed + limit, limit).sleep).toEqual(['a']);
  });
  it('허용 대기도 막힘이고, 없는 세션(none)은 막힘이 아니다', () => {
    expect(answerBlock('approval', 5).blocked).toBe(true);
    expect(answerBlock('none', 5)).toEqual({ blocked: false, lastActivity: 5 });
  });
  it('일하는 중(busy)이거나 잠든 세션은 다시 묻지도 잠재우지도 않는다', () => {
    expect(planTick([['a', { asleep: false, lastActivity: 0, blocked: true, busy: true }], ['b', { asleep: true, lastActivity: 0, blocked: true, busy: false }]], 10_000, limit)).toEqual({ recheck: [], sleep: [] });
  });
  it('살펴보는 간격은 기준의 1/4이되 1분을 넘지 않고 50ms보다 짧지 않다', () => {
    expect(idleTickMs(IDLE_SLEEP_MS)).toBe(60_000);
    expect(idleTickMs(1_000)).toBe(250);
    expect(idleTickMs(100)).toBe(50);
  });
});
