// 작업 20261202-shortcuts K7: 종료 전 확인을 언제 묻는가(docs/spec-shortcuts.md)
import { describe, expect, it } from 'vitest';
import { QuitGuard } from './quitGuard';

const guard = (needs: boolean, answer: boolean) => {
  const asked: number[] = [];
  const g = new QuitGuard(() => needs, () => { asked.push(1); return answer; });
  return { g, asked };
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
});
