// 도구를 처음 쓸 때 앱에 붙는 중계(ADR-0015). 프로세스·앱 연결은 밖에서 받아 시험한다. 실제 연결은 cli.ts가 한다.
// 1) 앱 없이 띄운 MCP 서버가 initialize와 도구 목록을 답한다(chrome-devtools-mcp는 도구를 부를 때만 브라우저에 붙는다).
// 2) 첫 tools/call에서 앱에 세션을 열고, 그 주소로 MCP 서버를 새로 띄워 인사를 되풀이한 뒤 바꿔 끼운다.
import type { HeldSession } from './attach';

/** 앱에 붙기 전의 MCP 서버에 주는 주소. 도구를 넘기지 않으므로 여기로 연결하는 일은 없다 */
export const IDLE_URL = 'http://127.0.0.1:9/';

export interface RelayChild {
  send(line: string): void;
  /** 입력을 닫는다 */
  end(): void;
  kill(signal?: NodeJS.Signals): void;
}

export interface RelayDeps {
  /** 이 주소에 붙는 MCP 서버를 띄운다 */
  start(browserUrl: string, onLine: (line: string) => void, onExit: (code: number) => void): RelayChild;
  /** 앱에 세션을 연다. 꺼져 있으면 켠다 */
  connect(): Promise<HeldSession>;
  toClient(line: string): void;
  /** 쓰고 있던 MCP 서버가 끝났다 */
  onExit(code: number): void;
}

type Id = number | string;
interface Message { id?: Id; method?: string }

function parse(line: string): Message {
  try {
    const m = JSON.parse(line) as Message | null;
    return m && typeof m === 'object' ? m : {};
  } catch {
    return {};
  }
}

export class Relay {
  private child: RelayChild;
  /** 앱에 붙은 세션. 붙기 전에는 undefined */
  private held: HeldSession | undefined;
  /** 붙는 동안 받은 줄. 붙는 중이 아니면 undefined */
  private queue: string[] | undefined;
  /** 새 서버에 되풀이할 인사 */
  private initLine: string | undefined;
  private initializedLine: string | undefined;
  /** 첫 서버가 아직 답하지 않은 요청 */
  private readonly pending = new Set<Id>();
  private ended = false;

  constructor(private readonly deps: RelayDeps) {
    const idle: RelayChild = deps.start(IDLE_URL, (line) => this.fromIdle(idle, line), (code) => { if (this.child === idle) deps.onExit(code); });
    this.child = idle;
  }

  fromClient(line: string): void {
    if (this.queue) { this.queue.push(line); return; }
    if (this.held) { this.child.send(line); return; }
    const m = parse(line);
    if (m.method === 'tools/call') {
      this.queue = [line];
      void this.attach();
      return;
    }
    this.toIdle(line, m);
  }

  /** 클라이언트가 입력을 닫았다 */
  end(): void {
    this.ended = true;
    this.child.end();
  }

  /** 지금 서버를 끝내고 세션을 놓는다 */
  stop(signal?: NodeJS.Signals): void {
    this.ended = true;
    this.held?.close();
    this.child.kill(signal);
  }

  private toIdle(line: string, m: Message): void {
    if (m.method === 'initialize') this.initLine = line;
    if (m.method === 'notifications/initialized') this.initializedLine = line;
    if (m.method && m.id !== undefined) this.pending.add(m.id);
    this.child.send(line);
  }

  private fromIdle(idle: RelayChild, line: string): void {
    const m = parse(line);
    if (!m.method && m.id !== undefined) this.pending.delete(m.id);
    this.deps.toClient(line);
    this.retire(idle);
  }

  /** 바꿔 끼운 뒤, 첫 서버가 남은 답을 다 했으면 끝낸다 */
  private retire(idle: RelayChild): void {
    if (this.child !== idle && this.pending.size === 0) idle.kill();
  }

  private async attach(): Promise<void> {
    let held: HeldSession;
    try {
      held = await this.deps.connect();
    } catch (e) {
      this.refuse(e instanceof Error ? e.message : String(e));
      return;
    }
    if (this.ended) { held.close(); return; }
    this.held = held;
    const idle = this.child;
    const initId = this.initLine === undefined ? undefined : parse(this.initLine).id;
    let greeted = false;
    const ready = () => {
      greeted = true;
      if (this.initializedLine !== undefined) real.send(this.initializedLine);
      const queue = this.queue ?? [];
      this.queue = undefined;
      for (const line of queue) real.send(line);
      this.retire(idle);
    };
    const real: RelayChild = this.deps.start(held.browserUrl, (line) => {
      // 되풀이한 인사의 답은 클라이언트가 이미 받았다
      if (!greeted && parse(line).id === initId) { ready(); return; }
      this.deps.toClient(line);
    }, (code) => this.deps.onExit(code));
    this.child = real;
    if (this.initLine === undefined) ready();
    else real.send(this.initLine);
  }

  /** 붙지 못했다: 밀린 도구에는 이유를 답하고 나머지는 첫 서버에 넘긴다. 다음 도구에서 다시 붙어 본다 */
  private refuse(reason: string): void {
    const queue = this.queue ?? [];
    this.queue = undefined;
    for (const line of queue) {
      const m = parse(line);
      if (m.method === 'tools/call') {
        this.deps.toClient(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `agent-browser: ${reason}` }], isError: true } }));
      } else this.toIdle(line, m);
    }
  }
}
