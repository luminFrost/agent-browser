// 쉬는 에이전트 세션 고르기(docs/spec-session-sleep.md S3). 시계는 밖에서 받는다

/** 에이전트 명령이 이만큼 없으면 세션을 잠재운다(사람 결정 2026-12-03: 30분) */
export const IDLE_SLEEP_MS = 30 * 60_000;
/** 쉬는 세션을 살펴보는 간격의 상한·하한 */
const TICK_MAX_MS = 60_000;
const TICK_MIN_MS = 50;

/** 살펴보는 간격: 기준의 1/4(늦어도 기준의 1.25배 안에 잠든다)이되 1분을 넘지 않는다 */
export const idleTickMs = (limitMs: number): number => Math.min(TICK_MAX_MS, Math.max(TICK_MIN_MS, Math.floor(limitMs / 4)));

export interface SleepCandidate { id: string; asleep: boolean; lastActivity: number }

/** 깨어 있고 마지막 활동에서 기준 시간 이상 지난 세션 */
export const dueForSleep = (sessions: SleepCandidate[], now: number, limitMs: number): string[] =>
  sessions.filter((s) => !s.asleep && now - s.lastActivity >= limitMs).map((s) => s.id);

/** 세션 하나의 쉬는 상태. blocked: 잠재우려다 막혔다(보는 중·허용 대기) */
export interface IdleState { asleep: boolean; lastActivity: number; blocked: boolean }

/**
 * 살필 때 할 일(S3·S5): 막힌 세션은 아직 막혔는지 다시 묻고(recheck), 막히지 않은 쉬는 세션은 잠재운다(sleep).
 * busy(깨우기·잠재우기·묻는 중)인 세션은 건너뛴다
 */
export function planTick(sessions: [string, IdleState & { busy: boolean }][], now: number, limitMs: number): { recheck: string[]; sleep: string[] } {
  const recheck = sessions.filter(([, s]) => s.blocked && !s.asleep && !s.busy).map(([id]) => id);
  const sleep = dueForSleep(sessions.filter(([, s]) => !s.blocked && !s.busy).map(([id, s]) => ({ id, asleep: s.asleep, lastActivity: s.lastActivity })), now, limitMs);
  return { recheck, sleep };
}

/** 브라우저가 "잠재우면 안 된다"고 답한 이유(reason)를 반영한다: 막힌 동안은 세지 않고, 풀리면 그때부터 센다 */
export const answerBlock = (reason: string | undefined, now: number): { blocked: boolean; lastActivity: number } =>
  ({ blocked: reason === 'viewing' || reason === 'approval', lastActivity: now });
