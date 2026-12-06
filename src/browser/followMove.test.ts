// 작업 20261206-test-stabilize T2: 따라 보기의 "움직임" 열쇠
import { describe, expect, it } from 'vitest';
import { followMoveKey } from './followMove';

const state = (activeId: number, url: string) => ({ activeId, tabs: [{ id: activeId, url }] });

describe('따라 보기 움직임 열쇠', () => {
  it('새 탭의 빈 주소가 about:blank로 자리 잡는 것은 움직임이 아니다(새 세션이 늦게 화면을 되가져가지 않게)', () => {
    expect(followMoveKey(state(3, ''))).toBe(followMoveKey(state(3, 'about:blank')));
  });
  it('주소가 바뀌거나 활성 탭이 바뀌면 움직임이다', () => {
    expect(followMoveKey(state(3, 'about:blank'))).not.toBe(followMoveKey(state(3, 'http://x/a')));
    expect(followMoveKey(state(3, 'http://x/a'))).not.toBe(followMoveKey(state(3, 'http://x/b')));
    expect(followMoveKey(state(3, ''))).not.toBe(followMoveKey(state(4, '')));
  });
  it('활성 탭이 목록에 없으면 빈 주소로 본다', () => {
    expect(followMoveKey({ activeId: 9, tabs: [] })).toBe(followMoveKey(state(9, 'about:blank')));
  });
});
