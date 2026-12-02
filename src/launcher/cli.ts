import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type RunningApp } from './app';
import { parseCliArgs } from './cliArgs';
import { claimLock, isOurLauncher, lockHolder, markAck, markStopping, recordLauncher, releaseLock } from '../app/launcherLock';
import { LAUNCHER_LOCK_ENV, LAUNCHER_LOCK_NAME } from '../shared/constants';

async function main(): Promise<void> {
  // 런처는 브라우저의 원본 CDP(모든 탭·쿠키)를 쥔다. Node 모드(ELECTRON_RUN_AS_NODE)에서는 nodeCliInspect 퓨즈를 꺼도
  // SIGUSR1이 디버거(127.0.0.1:9229)를 켠다. 처리기를 달면 Node가 디버거를 켜지 않는다(작업 20261202-hardening H4, ADR-0013)
  process.on('SIGUSR1', () => undefined);
  const options = parseCliArgs(process.argv.slice(2), process.env);
  mkdirSync(options.profile, { recursive: true, mode: 0o700 });

  // 한 프로필에 런처는 하나다(ADR-0008). 묶은 앱은 시작 프로세스가 이미 잡아 경로를 넘긴다.
  // 직접 실행(npm start)이면 여기서 잡는다. 런처가 끝날 때(어떤 경로든) 지운다.
  let lock = process.env[LAUNCHER_LOCK_ENV];
  if (!lock) {
    lock = join(options.profile, LAUNCHER_LOCK_NAME);
    if (!claimLock(lock, isOurLauncher)) throw new Error(`이 프로필은 이미 다른 런처(pid ${lockHolder(lock) ?? '?'})가 쓰고 있다: ${options.profile}`);
  }
  const heldLock = lock;
  process.on('exit', () => releaseLock(heldLock, process.pid));

  // 묶은 앱을 다시 열면 시작 프로세스가 보내는 신호. 사람 창을 앞으로 가져온다(준비 전이면 무시: 창이 곧 뜬다).
  // 처리기를 단 뒤에야 pid를 적는다. 시작 프로세스는 pid가 적힌 런처에만 신호를 보내므로, 기본 동작(종료)으로 꺼지지 않는다
  const started: { app?: RunningApp } = {};
  let stopping = false;
  process.on('SIGUSR2', () => {
    if (stopping || !started.app) return; // 받음 표시가 없으면 시작 프로세스가 잠시 뒤 끄는 중인지 다시 본다
    // 창을 앞으로 가져왔다고 브라우저가 답한 뒤에만 받음 표시를 남긴다. 시작 프로세스는 이것을 보는 즉시 끝난다(spec-start-fixes D2).
    // 사람이 앱을 끄는 중이면(브라우저가 먼저 끝남) 답이 없으므로 표시가 없고, 시작 프로세스는 끄는 중 표시를 보고 새로 띄운다
    started.app.request({ type: 'focus' }, 'done')
      .then(() => { if (!stopping) markAck(heldLock, process.pid); })
      .catch(() => undefined);
  });
  recordLauncher(heldLock, process.pid);

  // 끄는 신호는 시작하기 전부터 받는다. 준비 전에 받으면 다 뜬 뒤 끈다(기본 동작으로 죽으면 브라우저가 남는다, 카드 20261122-start-signal)
  const startup = startApp({
    userDataDir: options.profile,
    controlPort: options.controlPort,
    hidden: options.hidden,
    onBlocked: options.logBlocked ? (e) => console.error(`agent-browser: 막음 [세션 ${e.sessionId}] ${e.method} — ${e.reason}`) : undefined,
  });
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    // 끄는 중에 앱을 다시 열면 시작 프로세스가 이 표시를 보고 끝나기를 기다렸다가 새로 띄운다(spec-cleanup-five C1)
    try { markStopping(heldLock, process.pid); } catch { /* 표시 실패는 끄기를 막지 않는다 */ }
    // 시작이 실패했으면 startApp이 이미 정리했다(아래 main().catch가 1로 끝낸다)
    const running = await startup.catch(() => undefined);
    if (!running) return;
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const app = await startup;
  started.app = app;
  if (stopping) return; // 준비 중에 끄라는 신호를 받았다: stop이 마무리한다
  console.log(`agent-browser 실행 중. 제어 파일(포트·토큰): ${app.controlFile}`);
  app.exited.then(stop); // 사람이 사람 창을 닫아 브라우저가 끝나면 런처도 끝낸다
}

main().catch((e: unknown) => {
  console.error(`agent-browser: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
