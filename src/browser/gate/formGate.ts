import type { Session } from 'electron';
import type { ApprovalQueue } from './approvals';

/**
 * 묻지 않는 POST 종류: fetch·XHR(xhr)과 sendBeacon(ping)은 spec의 알려진 한계(ADR-0005).
 * 브라우저가 스스로 보내는 CSP 위반 보고(cspReport)는 에이전트가 내용을 정하지 않으므로 묻지 않는다(ADR-0006). 나머지 POST는 모두 묻는다
 */
const NOT_ASKED = new Set(['xhr', 'ping', 'cspReport']);

/**
 * R12: 에이전트 탭의 POST(페이지·iframe·object 이동 등)를 서버에 보내기 전에 붙잡고 사람에게 묻는다(ADR-0003~0005).
 * fetch·XHR·sendBeacon은 묻지 않는다(spec에 적힌 한계).
 * 묻는 중에 브라우저가 그 요청을 버리면(화면을 떠남 등) 거부로 끝내 카드에서 뺀다.
 */
export function installFormGate(session: Session, sessionOf: (contentsId: number) => string | undefined, queue: ApprovalQueue): void {
  // 묻는 중인 요청(webRequest 요청 id → 취소 신호). 화면을 떠나 브라우저가 그 요청을 버리면 카드에서 뺀다(작업 20261208-approval-group).
  // iframe 요청의 오류 알림에는 webContentsId가 없어 요청 id로 찾는다
  const asking = new Map<number, AbortController>();
  session.webRequest.onErrorOccurred((details) => asking.get(details.id)?.abort());
  session.webRequest.onBeforeRequest((details, callback) => {
    const sessionId = details.webContentsId === undefined ? undefined : sessionOf(details.webContentsId);
    if (!sessionId || NOT_ASKED.has(details.resourceType) || details.method !== 'POST') return callback({});
    const gone = new AbortController();
    asking.set(details.id, gone);
    queue
      .ask({ sessionId, scheme: new URL(details.url).protocol, host: new URL(details.url).host, kind: 'form' }, details.webContentsId as number, gone.signal)
      .then((allowed) => { asking.delete(details.id); callback(allowed ? {} : { cancel: true }); });
  });
}
