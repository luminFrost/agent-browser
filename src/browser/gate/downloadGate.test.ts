import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenAbandoned } from './downloadGate';

/** DownloadItem의 흉내: updated·done 이벤트와 상태 */
class FakeItem extends EventEmitter {
  state: 'progressing' | 'interrupted' | 'completed' | 'cancelled' = 'progressing';
  getState() { return this.state; }
  interrupt() { this.state = 'interrupted'; this.emit('updated', {}, 'interrupted'); }
  resume() { this.state = 'progressing'; this.emit('updated', {}, 'progressing'); }
  finish(state: 'completed' | 'cancelled' | 'interrupted') { this.state = state; this.emit('done', {}, state); }
}

describe('묻는 중 버려진 다운로드 (작업 20261208-approval-group G10, 검증 6회차)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('끊겼다가 기다리는 시간 안에 브라우저가 이어 받으면 버리지 않는다', () => {
    const item = new FakeItem();
    const signal = whenAbandoned(item as never, 5000);
    item.interrupt();
    vi.advanceTimersByTime(3000);
    item.resume();
    vi.advanceTimersByTime(10_000);
    expect(signal.aborted).toBe(false);
  });

  it('끊긴 채 기다리는 시간이 지나면 버린다', () => {
    const item = new FakeItem();
    const signal = whenAbandoned(item as never, 5000);
    item.interrupt();
    vi.advanceTimersByTime(4999);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
  });

  it('취소되거나 이어 받을 수 없이 끝나면(done) 곧바로 버린다. 다 받았으면 버리지 않는다', () => {
    const cancelled = new FakeItem();
    const a = whenAbandoned(cancelled as never, 5000);
    cancelled.finish('cancelled');
    expect(a.aborted).toBe(true);
    const broken = new FakeItem();
    const b = whenAbandoned(broken as never, 5000);
    broken.finish('interrupted');
    expect(b.aborted).toBe(true);
    const ok = new FakeItem();
    const c = whenAbandoned(ok as never, 5000);
    ok.finish('completed');
    vi.advanceTimersByTime(10_000);
    expect(c.aborted).toBe(false);
  });
});
