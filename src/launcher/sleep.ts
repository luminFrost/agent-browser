// 쉬는 에이전트 세션 고르기(docs/spec-session-sleep.md S3). 시계는 밖에서 받는다

/** 에이전트 명령이 이만큼 없으면 세션을 잠재운다(사람 결정 2026-12-03: 30분) */
export const IDLE_SLEEP_MS = 30 * 60_000;
/** 쉬는 세션을 살펴보는 간격의 상한·하한 */
const TICK_MAX_MS = 60_000;
const TICK_MIN_MS = 50;

/** 살펴보는 간격: 기준의 1/4(늦어도 기준의 1.25배 안에 잠든다)이되 1분을 넘지 않는다 */
export const idleTickMs = (limitMs: number): number => Math.min(TICK_MAX_MS, Math.max(TICK_MIN_MS, Math.floor(limitMs / 4)));

/** idleSince: 세기 기준을 다시 잡은 시각(깨어남·막힘). 없으면 lastActivity만 본다 */
export interface SleepCandidate { id: string; asleep: boolean; lastActivity: number; idleSince?: number }

/** 쉰 시간을 세기 시작한 때: 마지막 에이전트 활동과 다시 잡은 기준 중 늦은 쪽 */
export const idleFrom = (s: { lastActivity: number; idleSince?: number }): number => Math.max(s.lastActivity, s.idleSince ?? 0);

/** 깨어 있고 세기 시작한 때에서 기준 시간 이상 지난 세션 */
export const dueForSleep = (sessions: SleepCandidate[], now: number, limitMs: number): string[] =>
  sessions.filter((s) => !s.asleep && now - idleFrom(s) >= limitMs).map((s) => s.id);

/**
 * 세션 하나의 쉬는 상태. lastActivity: 마지막 에이전트 CDP 메시지(패널에 보인다), idleSince: 세기 기준(막힌 동안 미룬다),
 * blocked: 잠재우려다 막혔다(보는 중·허용 대기)
 */
export interface IdleState { asleep: boolean; lastActivity: number; idleSince: number; blocked: boolean; unsure?: boolean }

/**
 * 살필 때 할 일(S3·S5): 요청이 실패해 상태가 불확실한 세션은 브라우저에 실제 상태를 묻고(reconcile),
 * 막힌 세션은 아직 막혔는지 다시 묻고(recheck), 막히지 않은 쉬는 세션은 잠재운다(sleep).
 * busy(깨우기·잠재우기·묻는 중)인 세션은 건너뛴다
 */
export function planTick(sessions: [string, IdleState & { busy: boolean }][], now: number, limitMs: number): { reconcile: string[]; recheck: string[]; sleep: string[] } {
  const free = sessions.filter(([, s]) => !s.busy);
  const reconcile = free.filter(([, s]) => s.unsure).map(([id]) => id);
  const sure = free.filter(([, s]) => !s.unsure);
  const recheck = sure.filter(([, s]) => s.blocked && !s.asleep).map(([id]) => id);
  const sleep = dueForSleep(sure.filter(([, s]) => !s.blocked).map(([id, s]) => ({ id, asleep: s.asleep, lastActivity: s.lastActivity, idleSince: s.idleSince })), now, limitMs);
  return { reconcile, recheck, sleep };
}

/**
 * 브라우저가 "잠재우면 안 된다"고 답한 이유(reason)를 반영한다: 막힌 동안은 세지 않고, 풀리면 그때부터 센다.
 * 세기 기준만 옮기고 마지막 에이전트 활동 시각은 그대로 둔다(패널이 사람의 보기를 에이전트 활동으로 보이지 않게)
 */
export const answerBlock = (reason: string | undefined, now: number): { blocked: boolean; idleSince: number } =>
  ({ blocked: reason === 'viewing' || reason === 'approval', idleSince: now });

/**
 * 세션마다 일을 차례로 한다(깨우기·잠재우기·다시 묻기). 앞 일이 실패해도 다음 일은 하고,
 * 실패는 그 일을 부른 쪽에만 간다(줄 자체에는 처리되지 않은 거부를 남기지 않는다: 런처가 죽지 않게)
 */
export class Serial {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  get busy(): boolean { return this.pending > 0; }

  run(work: () => Promise<void>): Promise<void> {
    this.pending++;
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined).finally(() => { this.pending--; });
    return next;
  }
}
