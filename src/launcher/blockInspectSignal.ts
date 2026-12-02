// 런처 진입(cli.ts)이 가장 먼저 불러온다. 다른 모듈을 적재하는 사이에도 SIGUSR1로 디버거가 켜지지 않게 한다.
// 런처는 브라우저의 원본 CDP(모든 탭·쿠키)를 쥔다. Node 모드(ELECTRON_RUN_AS_NODE)에서는 nodeCliInspect 퓨즈를 꺼도
// SIGUSR1이 디버거(127.0.0.1:9229)를 켠다. 처리기를 달면 Node가 디버거를 켜지 않는다(작업 20261202-hardening H4, ADR-0013)
process.on('SIGUSR1', () => undefined);
