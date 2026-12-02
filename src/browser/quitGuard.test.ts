// 작업 20261202-shortcuts K7: 종료 전 확인을 언제 묻는가(docs/spec-shortcuts.md)
import { describe, expect, it } from 'vitest';
import { QuitGuard, QUIT_DECISION_WINDOW_MS, printFailed } from './quitGuard';

const guard = (needs: boolean, answer: boolean) => {
  const asked: number[] = [];
  let now = 1_000;
  const g = new QuitGuard(() => needs, () => { asked.push(1); return answer; }, () => now);
  return { g, asked, later: (ms: number) => { now += ms; } };
};

describe('종료 전 확인 (K7)', () => {
  it('세션·녹화가 있고 사람이 끄면 묻는다. 취소면 끄지 않고, 다시 끄면 또 묻는다', () => {
    const { g, asked } = guard(true, false);
    expect(g.mayQuit()).toBe(false);
    expect(g.mayQuit()).toBe(false);
    expect(asked).toHaveLength(2);
  });

  it('끄기로 답하면 같은 종료의 다음 단계(before-quit 뒤 창 닫기)에서는 다시 묻지 않는다', () => {
    const { g, asked } = guard(true, true);
    expect(g.mayQuit()).toBe(true);
    expect(g.mayQuit()).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it('세션·녹화가 없으면 묻지 않는다', () => {
    const { g, asked } = guard(false, false);
    expect(g.mayQuit()).toBe(true);
    expect(asked).toHaveLength(0);
  });

  it('사람이 아닌 길(런처 종료·연결 끊김·종료 신호·업데이트·OS 종료)로 정해지면 그 뒤 창 닫기에서도 묻지 않는다', () => {
    const { g, asked } = guard(true, false);
    g.approve();
    expect(g.mayQuit()).toBe(true); // before-quit
    expect(g.mayQuit()).toBe(true); // 이어지는 창 닫기(로그아웃 중 창이 닫혀도 묻지 않는다)
    expect(asked).toHaveLength(0);
  });

  it('정한 결정은 잠시만 유효하다: 끄기가 중간에 막혀 앱이 남으면(페이지가 닫기를 막음 등) 나중의 ⌘Q는 다시 묻는다', () => {
    const { g, asked, later } = guard(true, true);
    expect(g.mayQuit()).toBe(true);
    later(QUIT_DECISION_WINDOW_MS - 1);
    expect(g.mayQuit()).toBe(true); // 같은 종료(녹화 저장을 기다린 뒤 다시 끄기 등)
    expect(asked).toHaveLength(1);
    later(2);
    expect(g.mayQuit()).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it('사람이 아닌 길의 결정도 잠시만 유효하다', () => {
    const { g, asked, later } = guard(true, false);
    g.approve();
    later(QUIT_DECISION_WINDOW_MS + 1);
    expect(g.mayQuit()).toBe(false);
    expect(asked).toHaveLength(1);
  });
});

describe('인쇄 결과 알림 (K5)', () => {
  it('성공이나 사람이 취소한 것(Electron 문구가 무엇이든 cancel이 들어감)은 실패로 알리지 않는다', () => {
    expect(printFailed(true, '')).toBe(false);
    expect(printFailed(false, 'Print job canceled')).toBe(false);
    expect(printFailed(false, 'cancelled')).toBe(false);
    expect(printFailed(false, 'Print job failed')).toBe(true);
  });
});
