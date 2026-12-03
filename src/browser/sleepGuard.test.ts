import { describe, expect, it } from 'vitest';
import { sleepBlocked } from './sleepGuard';

describe('잠재우면 안 되는 세션 (작업 20261203-session-sleep S5)', () => {
  it('사람이 그 세션을 보는 중이면 막는다', () => {
    expect(sleepBlocked('s1', { viewing: 's1', approvalSessions: [] })).toBe('viewing');
  });
  it('그 세션에 허용을 기다리는 POST·다운로드가 있으면 막는다', () => {
    expect(sleepBlocked('s1', { viewing: null, approvalSessions: ['s2', 's1'] })).toBe('approval');
  });
  it('다른 세션을 보거나 다른 세션이 기다리면 막지 않는다', () => {
    expect(sleepBlocked('s1', { viewing: 's2', approvalSessions: ['s2'] })).toBeUndefined();
    expect(sleepBlocked('s1', { viewing: null, approvalSessions: [] })).toBeUndefined();
  });
});
