import { app } from 'electron';
import { authDecision, authView, type AuthPrompts } from '../httpAuth';

// 사내 인증 관문(작업 20261204-http-auth, docs/spec-http-auth.md). 판단은 httpAuth.ts가 한다.
// 앱 전체의 login 이벤트를 받는다: Electron 기본은 모두 취소(401)라, 묻는 경우만 막고(preventDefault) 띠에 넘긴다.

export interface AuthGateOptions {
  /** 이 webContents가 사람 탭인가. 그 밖의 것(세션 탭·사람 창 UI·없음)은 거부한다 */
  isHuman(contentsId: number): boolean;
}

export function installAuthGate(prompts: AuthPrompts, options: AuthGateOptions): void {
  /** 기다리는 동안 탭이 다른 문서로 가거나 닫히면 그 탭의 인증은 취소(A7). 탭마다 한 번만 붙인다 */
  const watched = new Set<number>();
  const watch = (wc: Electron.WebContents) => {
    if (watched.has(wc.id)) return;
    watched.add(wc.id);
    const id = wc.id;
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) prompts.cancelTab(id); });
    wc.once('destroyed', () => { watched.delete(id); prompts.cancelTab(id); });
  };

  app.on('login', (event, wc, details, authInfo, callback) => {
    const isHuman = wc !== null && options.isHuman(wc.id);
    const decision = authDecision({ isHuman, isNavigation: details.isRequestForNavigation, isProxy: authInfo.isProxy, requestUrl: details.url, pageUrl: wc?.getURL() ?? '' });
    if (decision === 'deny' || wc === null) return; // 막지 않으면 Electron이 취소한다(401·407 페이지)
    event.preventDefault();
    watch(wc);
    prompts.add(wc.id, authView(authInfo, details.url), callback);
  });
}
