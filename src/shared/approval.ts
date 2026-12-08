/** 사람에게 묻는 승인 요청 하나(R12 폼 제출, R13 다운로드) */
export interface ApprovalView {
  id: string;
  sessionId: string;
  /** 요청이 가는 프로토콜('https:' 등). 같은 호스트라도 프로토콜이 다르면 따로 묻는다(작업 20261208-approval-group) */
  scheme: string;
  /** 요청이 가는 호스트(host:port) */
  host: string;
  kind: 'form' | 'download';
  /** 다운로드면 파일 이름 */
  detail?: string;
  /** 답이 없으면 이 시각(epoch ms)에 거부로 끝난다(묶음이면 가장 이른 것) */
  expiresAt: number;
  /**
   * 이 카드에 묶인 요청 id들(같은 세션·프로토콜·호스트·종류·상세, 작업 20261208-approval-group).
   * 사람 창은 사람에게 보인 ids로 답한다(마우스는 누르기 시작한 순간, 키보드는 누른 순간): 그 뒤에 낀 요청은 답에 들지 않는다
   */
  ids: string[];
  /** 묶인 요청 수(= ids.length) */
  count: number;
  /** 묶는 열쇠. 사람 창은 이것으로 같은 카드를 찾는다(열쇠를 main 한 곳에서만 만든다. 검증 2회차) */
  key: string;
}
