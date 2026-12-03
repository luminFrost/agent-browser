// 잠재우면 안 되는 세션(docs/spec-session-sleep.md S5). 녹화는 사람 탭만 하므로(spec-recording) 세션 탭 녹화는 따지지 않는다

export type SleepBlock = 'viewing' | 'approval';

/** 사람이 그 세션을 보는 중이거나, 그 세션의 POST·다운로드가 허용을 기다리면 잠재우지 않는다 */
export function sleepBlocked(sessionId: string, state: { viewing: string | null; approvalSessions: string[] }): SleepBlock | undefined {
  if (state.viewing === sessionId) return 'viewing';
  if (state.approvalSessions.includes(sessionId)) return 'approval';
  return undefined;
}
