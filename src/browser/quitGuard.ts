/**
 * 종료 전 확인(작업 20261202-shortcuts K7): 사람이 ⌘Q·메뉴 종료·창 닫기로 끌 때 에이전트 세션이 있거나 녹화 중이면 묻는다.
 * 한 번 정한 종료(사람이 "끄기"를 골랐거나, 사람이 아닌 길로 끄는 중)는 이어지는 단계(before-quit → 창 닫기,
 * 녹화 저장을 기다린 뒤 다시 끄기)에서 다시 묻지 않는다. 그 결정은 잠시만 유효하다: 종료가 중간에 막혀 앱이 남으면
 * 나중에 다시 끌 때 다시 묻는다.
 * 묻는 길은 메뉴 종료·⌘Q(우리 메뉴 항목)와 창 닫기뿐이다. 앱 종료 단계(before-quit)까지 온 종료는 approve()로 정해 둔다:
 * Electron이 종료 신호·OS 로그아웃·Dock 종료를 기본 종료와 같은 길로 보내 구별할 수 없기 때문이다
 */

/** 정한 종료가 유효한 시간. 녹화 저장 기다림(RECORDING_QUIT_WAIT_MS 10초)을 넉넉히 덮는다 */
export const QUIT_DECISION_WINDOW_MS = 30_000;

export class QuitGuard {
  private decidedAt: number | undefined;

  constructor(
    private readonly needsConfirm: () => boolean,
    private readonly confirm: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  private decided(): boolean {
    return this.decidedAt !== undefined && this.now() - this.decidedAt < QUIT_DECISION_WINDOW_MS;
  }

  /** 사람에게 묻지 않고 끄기로 정한다 */
  approve(): void { this.decidedAt = this.now(); }

  /** 지금 꺼도 되는가. 필요하면 사람에게 묻는다(취소면 false) */
  mayQuit(): boolean {
    if (this.decided() || !this.needsConfirm()) return true;
    if (!this.confirm()) return false;
    this.decidedAt = this.now();
    return true;
  }
}

/** 인쇄 결과가 사람에게 알릴 실패인가(K5). 사람이 인쇄 창에서 취소한 것은 실패가 아니다(Electron은 "Print job canceled" 등으로 알린다) */
export const printFailed = (ok: boolean, reason: string): boolean => !ok && !/cancel/i.test(reason);
