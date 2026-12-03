import { desktopCapturer, webContents, type Session } from 'electron';
import { decideCheck, decideRequest, displayShareAllowed, originOf, type PermissionMemory, type PermissionPrompts } from '../sitePermissions';

// 사이트 권한 관문(작업 20261203-site-permissions, docs/spec-site-permissions.md). 판단은 sitePermissions.ts가 한다.

export interface PermissionGateOptions {
  /** 이 webContents가 사람 탭인가. 사람 창 UI·세션 탭·그 밖의 것은 모두 아니다(에이전트 탭과 같이 다룬다) */
  isHuman(contentsId: number): boolean;
  /**
   * 시험용(묶은 앱은 넘기지 않는다): 화면 공유 "허용" 뒤 고르기 창 대신 요청한 탭 화면을 준다.
   * 고르기 창은 사람이 눌러야 해서 시험에서 다룰 수 없다
   */
  testDisplayFromFrame?: boolean;
}

export function installPermissionGate(session: Session, prompts: PermissionPrompts, memory: PermissionMemory, options: PermissionGateOptions): void {
  /** 묻는 중에 탭이 다른 문서로 가거나 닫히면 그 탭의 요청은 거부로 끝난다(P2). 탭마다 한 번만 붙인다 */
  const watched = new Set<number>();
  const watch = (wc: Electron.WebContents) => {
    if (watched.has(wc.id)) return;
    watched.add(wc.id);
    const id = wc.id;
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) prompts.cancel(id); });
    wc.once('destroyed', () => { watched.delete(id); prompts.cancel(id); });
  };

  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const isHuman = options.isHuman(wc.id);
    const origin = originOf((details as { securityOrigin?: string }).securityOrigin ?? details.requestingUrl);
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes;
    const d = decideRequest({ permission, isHuman, mediaTypes }, origin, memory);
    if (d.kind !== 'ask' || !origin) return callback(d.kind === 'allow');
    watch(wc);
    prompts.add(wc.id, origin, new URL(origin).host, d.asks, callback);
  });
  session.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const isHuman = wc ? options.isHuman(wc.id) : false;
    return decideCheck({ permission, isHuman, mediaType: (details as { mediaType?: string }).mediaType }, originOf(requestingOrigin), memory);
  });
  // 화면 공유: 권한(display-capture)을 사람이 허용한 뒤에만 여기 온다. macOS 15 이상은 시스템 고르기 창으로 사람이 고른다(이때 이 처리기는 불리지 않는다).
  // 고르기 창이 없으면 주 화면 전체를 준다(사람 결정 2026-12-03)
  session.setDisplayMediaRequestHandler((request, callback) => {
    const frame = request.frame;
    if (!frame || !displayShareAllowed(webContents.fromFrame(frame)?.id, options.isHuman)) return callback({});
    if (options.testDisplayFromFrame) return callback({ video: frame });
    desktopCapturer.getSources({ types: ['screen'] }).then(
      (sources) => callback(sources[0] ? { video: sources[0] } : {}),
      () => callback({}),
    );
  }, { useSystemPicker: !options.testDisplayFromFrame });
}
