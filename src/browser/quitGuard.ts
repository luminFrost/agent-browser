/**
 * 종료 전 확인(작업 20261202-shortcuts K7): 사람이 ⌘Q·메뉴 종료·창 닫기로 끌 때 에이전트 세션이 있거나 녹화 중이면 묻는다.
 * 한 번 정해진 종료(사람이 "끄기"를 골랐거나, 사람이 아닌 길로 끄는 중)는 이어지는 단계(before-quit → 창 닫기)에서 다시 묻지 않는다.
 * 사람이 아닌 길: 런처 종료·연결 끊김, 종료 신호, 앱 안 업데이트, OS 종료·로그아웃 → approve()
 */
export class QuitGuard {
  private decided = false;

  constructor(private readonly needsConfirm: () => boolean, private readonly confirm: () => boolean) {}

  /** 사람에게 묻지 않고 끄기로 정한다 */
  approve(): void { this.decided = true; }

  /** 지금 꺼도 되는가. 필요하면 사람에게 묻는다(취소면 false) */
  mayQuit(): boolean {
    if (this.decided || !this.needsConfirm()) return true;
    if (!this.confirm()) return false;
    this.decided = true;
    return true;
  }
}
