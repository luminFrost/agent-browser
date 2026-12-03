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
