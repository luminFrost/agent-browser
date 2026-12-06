/**
 * 따라 보기(카드 20261120-follow-agents)의 "움직임" 열쇠: 세션의 활성 탭과 그 주소. 열쇠가 바뀌면 그 세션으로 옮긴다.
 * 제목·로딩만 바뀐 것은 열쇠를 바꾸지 않는다. 새 탭은 빈 주소로 생겨 곧 about:blank로 자리 잡는데(첫 로딩), 이것을 움직임으로 세면
 * 막 생긴 세션이 그사이 실제로 움직인 다른 세션에게서 화면을 되가져간다(작업 20261206-test-stabilize, F1·F2 흔들림의 원인)
 */
export function followMoveKey(s: { activeId: number | null; tabs: { id: number; url: string }[] }): string {
  const url = s.tabs.find((t) => t.id === s.activeId)?.url || 'about:blank';
  return `${s.activeId}|${url}`;
}
