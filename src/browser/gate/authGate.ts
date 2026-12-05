import { app } from 'electron';
import { authDecision, authKey, authView, type AuthPrompts } from '../httpAuth';

// 사내 인증 관문(작업 20261204-http-auth, docs/spec-http-auth.md). 판단은 httpAuth.ts가 한다.
// 앱 전체의 login 이벤트를 받는다: Electron 기본은 모두 취소(401)라, 묻는 경우만 막고(preventDefault) 띠에 넘긴다.

export interface AuthGateOptions {
  /** 이 webContents가 사람 탭인가. 그 밖의 것(세션 탭·사람 창 UI·없음)은 거부한다 */
  isHuman(contentsId: number): boolean;
}

export function installAuthGate(prompts: AuthPrompts, options: AuthGateOptions): void {
  /**
   * 탭마다 진행 중인 본문(main frame) 이동 주소. Electron의 isRequestForNavigation은 iframe 이동도 참이라,
   * 인증 요청 주소가 이것과 같을 때만 본문 이동으로 본다(표 4, 자체 검토 1회차)
   */
  const mainNav = new Map<number, string>();
  const noHash = (url: string) => url.split('#')[0];
  app.on('web-contents-created', (_e, wc) => {
    const id = wc.id;
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      mainNav.set(id, noHash(d.url));
      prompts.cancelTab(id); // 기다리는 동안 다른 문서로 가면 취소(A7)
    });
    wc.on('did-redirect-navigation', (d) => { if (d.isMainFrame) mainNav.set(id, noHash(d.url)); });
    // 끝난 이동이 기록된 그 이동일 때만 지운다: 앞 이동이 늦게 끊기는 신호가 새 이동의 기록을 지우지 않게(검증 1회차)
    const forget = (url: string) => { if (mainNav.get(id) === noHash(url)) mainNav.delete(id); };
    wc.on('did-navigate', (_ev, url) => forget(url));
    // 다운로드·204처럼 끝까지 가지 않은 본문 이동도 불러오기가 다 멈추면 지운다(같은 주소의 iframe이 본문 이동으로 보이지 않게, 자체 검토 2회차)
    // 멈추기(✕·Esc)는 실패 신호 없이 불러오기만 멈출 수 있다: 그때 기다리던 본문 이동의 띠도 취소한다(A7, 검증 1회차)
    wc.on('did-stop-loading', () => {
      if (wc.isLoading()) return;
      const url = mainNav.get(id);
      mainNav.delete(id);
      if (url !== undefined) prompts.cancelUrl(id, url);
    });
    // 본문 이동이 멈추거나(✕·Esc) 실패하면 그 주소를 기다리던 띠를 취소한다(A7, 검증 1회차)
    wc.on('did-fail-load', (_ev, _code, _desc, url, isMainFrame) => {
      if (!isMainFrame) return;
      forget(url);
      prompts.cancelUrl(id, url);
    });
    wc.once('destroyed', () => { mainNav.delete(id); prompts.cancelTab(id); });
  });

  app.on('login', (event, wc, details, authInfo, callback) => {
    const isHuman = wc !== null && options.isHuman(wc.id);
    const isMainFrameNavigation = wc !== null && details.isRequestForNavigation && mainNav.get(wc.id) === noHash(details.url);
    const decision = authDecision({ isHuman, isMainFrameNavigation, isProxy: authInfo.isProxy, requestUrl: details.url, pageUrl: wc?.getURL() ?? '' });
    if (decision === 'deny' || wc === null) return; // 막지 않으면 Electron이 취소한다(401·407 페이지)
    event.preventDefault();
    prompts.add(wc.id, authView(authInfo, details.url), callback, details.url, authKey(authInfo, details.url)); // 같은 인증 요구는 띠 하나로(검증 3회차)
  });
}
