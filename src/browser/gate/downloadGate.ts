import type { DownloadItem, Session } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { safeFileName, uniqueName } from '../../shared/fileName';
import { approvalOrigin, type ApprovalQueue } from './approvals';

export interface DownloadGateOptions {
  /** 허용된 파일과 사람 창의 파일이 가는 곳 */
  downloadsDir: string;
  /** 에이전트 다운로드를 결정 전까지 두는 곳(앱 전용) */
  quarantineDir: string;
  /** 묻는 중 끊긴 다운로드를 버리기 전에 브라우저가 이어 받기를 기다리는 시간(밀리초, 기본 DOWNLOAD_INTERRUPT_GRACE_MS) */
  interruptGraceMs?: number;
}

/** 끊긴 다운로드는 브라우저가 스스로 이어 받을 수 있다. 이만큼 기다려도 끊긴 채면 버린다(작업 20261208-approval-group 검증 6회차) */
export const DOWNLOAD_INTERRUPT_GRACE_MS = 5000;

/** AGENT_BROWSER_DOWNLOAD_INTERRUPT_GRACE_MS(밀리초)가 양수면 그것, 아니면 기본값 */
export function interruptGraceMs(env: Record<string, string | undefined>): number {
  const n = Number(env.AGENT_BROWSER_DOWNLOAD_INTERRUPT_GRACE_MS);
  return Number.isFinite(n) && n > 0 ? n : DOWNLOAD_INTERRUPT_GRACE_MS;
}

/**
 * 묻는 중인 다운로드가 버려지면 끝나는 신호(G10). 취소되거나 이어 받을 수 없이 끝나면(done) 곧바로,
 * 끊긴 뒤(updated 'interrupted', 이어 받을 수 있음) graceMs 안에 다시 받기 시작하지 않으면 그때 끝난다
 */
export function whenAbandoned(item: Pick<DownloadItem, 'on' | 'once' | 'getState'>, graceMs: number): AbortSignal {
  const gone = new AbortController();
  let grace: ReturnType<typeof setTimeout> | undefined;
  const stopGrace = () => { if (grace !== undefined) { clearTimeout(grace); grace = undefined; } };
  item.once('done', (_e, state) => { stopGrace(); if (state !== 'completed') gone.abort(); });
  item.on('updated', (_e, state) => {
    if (state !== 'interrupted') return stopGrace();
    if (grace === undefined) grace = setTimeout(() => { grace = undefined; try { if (item.getState() === 'interrupted') gone.abort(); } catch { gone.abort(); } }, graceMs);
  });
  return gone.signal;
}

const finalPath = (dir: string, name: string) => join(dir, uniqueName(safeFileName(name), (n) => existsSync(join(dir, n))));

/** 다른 파일 시스템이면 rename이 실패하므로 복사 후 지운다 */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch {
    copyFileSync(from, to);
    rmSync(from, { force: true });
  }
}

const finished = (item: DownloadItem) => new Promise<string>((resolve) => item.once('done', (_e, state) => resolve(state)));

/**
 * R13: 에이전트 탭의 다운로드는 격리 폴더에 받고 사람에게 묻는다(ADR-0003).
 * 허용 → 다운로드 폴더로 옮김. 거부 → 취소하고 격리 폴더의 파일을 지움. 사람 창의 다운로드는 묻지 않는다.
 */
export interface DownloadOwners {
  /** 에이전트 세션의 탭이면 세션 id */
  sessionOf(contentsId: number): string | undefined;
  /** 사람 창의 탭인가 */
  isHuman(contentsId: number): boolean;
}

export function installDownloadGate(session: Session, owners: DownloadOwners, queue: ApprovalQueue, options: DownloadGateOptions): void {
  session.on('will-download', (event, item, contents) => {
    const name = safeFileName(item.getFilename());
    const contentsId = contents && !contents.isDestroyed() ? contents.id : undefined;
    const sessionId = contentsId === undefined ? undefined : owners.sessionOf(contentsId);
    if (!sessionId) {
      // 사람 창 탭으로 확인된 것만 묻지 않고 저장한다. 출처를 모르면(이미 닫힌 탭 등) 막는다(검증 2회차 P1)
      if (contentsId === undefined || !owners.isHuman(contentsId)) return event.preventDefault();
      mkdirSync(options.downloadsDir, { recursive: true });
      item.setSavePath(finalPath(options.downloadsDir, name));
      return;
    }
    mkdirSync(options.quarantineDir, { recursive: true, mode: 0o700 });
    const quarantined = join(options.quarantineDir, `${randomUUID()}-${name}`);
    item.setSavePath(quarantined);
    const done = finished(item);
    // 묻는 중에 다운로드가 버려지면(취소·끊긴 채 이어 받지 못함) 그 요청을 카드에서 뺀다(10분 동안 남지 않게. 작업 20261208-approval-group G10).
    // 연결이 끊기면 done이 아니라 updated의 'interrupted'(이어 받을 수 있음)로 온다(electron.d.ts DownloadItem 'updated')
    const gone = whenAbandoned(item, options.interruptGraceMs ?? DOWNLOAD_INTERRUPT_GRACE_MS);
    const decision = queue.ask({ sessionId, ...approvalOrigin(item.getURL(), item.getInitiatorOrigin()), kind: 'download', detail: name }, contentsId as number, gone);
    // 거부되면 받는 중이거나 끊긴 다운로드를 취소해 done이 오게 한다(격리 파일을 지운다). 다운로드 이벤트를 처리하는 도중에
    // 같은 다운로드를 건드리면 브라우저 내부 검사(observer_list 재진입)가 실패하므로 다음 차례로 미루고, 이미 사라졌으면 건드리지 않는다
    decision.then((allowed) => {
      if (allowed) return;
      setImmediate(() => { try { if (['progressing', 'interrupted'].includes(item.getState())) item.cancel(); } catch { /* 이미 사라진 다운로드 */ } });
    });
    Promise.all([decision, done]).then(([allowed, state]) => {
      try {
        if (allowed && state === 'completed') {
          mkdirSync(options.downloadsDir, { recursive: true }); // 다운로드 폴더가 아직 없을 수 있다
          moveFile(quarantined, finalPath(options.downloadsDir, name));
        } else rmSync(quarantined, { force: true });
      } catch (e) {
        console.error(`agent-browser: 다운로드를 옮기지 못했다: ${e instanceof Error ? e.message : String(e)}`);
        rmSync(quarantined, { force: true });
      }
    });
  });
}
