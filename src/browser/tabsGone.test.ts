import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { tabsGone } from './tabsGone';

/** webContents 흉내: destroy()를 부르면 'destroyed'를 낸다 */
class FakeContents extends EventEmitter {
  private dead = false;
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; this.emit('destroyed'); }
}

describe('tabsGone (spec-ext-unload-followups C6: 세션 탭이 없어진 뒤 다시 읽기)', () => {
  it('탭 webContents가 모두 destroyed되기 전에는 풀리지 않고, 마지막 것이 없어지면 풀린다', async () => {
    const a = new FakeContents();
    const b = new FakeContents();
    const all = new Map([[1, a], [2, b]]);
    let done = false;
    const p = tabsGone([1, 2], (id) => all.get(id), 10_000).then(() => { done = true; });
    await new Promise((r) => setImmediate(r));
    expect(done).toBe(false);
    a.destroy();
    await new Promise((r) => setImmediate(r));
    expect(done).toBe(false);
    b.destroy();
    await p;
    expect(done).toBe(true);
  });

  it('이미 없어졌거나 찾을 수 없는 webContents는 기다리지 않는다', async () => {
    const gone = new FakeContents();
    gone.destroy();
    await expect(tabsGone([1, 2], (id) => (id === 1 ? gone : undefined), 10_000)).resolves.toEqual({ timedOut: false });
  });

  it('정한 시간이 지나도 남아 있으면 timedOut으로 풀린다(그 사실을 부른 쪽이 기록한다)', async () => {
    vi.useFakeTimers();
    try {
      const stuck = new FakeContents();
      const p = tabsGone([1], () => stuck, 2_000);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(p).resolves.toEqual({ timedOut: true });
    } finally { vi.useRealTimers(); }
  });
});
