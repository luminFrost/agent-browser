/** 탭을 닫아도 webContents는 비동기로 없어진다: 그 끝을 기다리는 최대 시간(spec-ext-unload-followups C6) */
export const TAB_GONE_WAIT_MS = 2_000;

/** 기다리는 데 쓰는 webContents의 모양(시험에서 가짜로 바꿀 수 있게 좁힘) */
export interface ClosingContents {
  isDestroyed(): boolean;
  once(event: 'destroyed', listener: () => void): unknown;
}

/**
 * 주어진 webContents가 모두 destroyed되면 풀린다. 이미 없어졌거나 찾을 수 없는 것은 기다리지 않는다.
 * waitMs가 지나도 남아 있으면 timedOut: true로 풀린다(부른 쪽이 기록한다)
 */
export function tabsGone(ids: number[], fromId: (id: number) => ClosingContents | undefined, waitMs = TAB_GONE_WAIT_MS): Promise<{ timedOut: boolean }> {
  const waits = ids.map(fromId).filter((c): c is ClosingContents => c !== undefined && !c.isDestroyed())
    .map((c) => new Promise<void>((ok) => { c.once('destroyed', () => ok()); }));
  let timer: NodeJS.Timeout | undefined;
  const all = Promise.all(waits).then(() => ({ timedOut: false }));
  const late = new Promise<{ timedOut: boolean }>((ok) => { timer = setTimeout(() => ok({ timedOut: true }), waitMs); });
  return Promise.race([all, late]).finally(() => clearTimeout(timer));
}
