import { describe, expect, it } from 'vitest';
import type { HeldSession } from './attach';
import { IDLE_URL, Relay, type RelayChild } from './relay';

interface Fake extends RelayChild { url: string; got: { id?: number; method?: string }[]; killed: boolean; ended: boolean; say(m: object): void; exit(code: number): void }

/** 흉내 낸 MCP 서버들과 앱. connect는 시험이 직접 풀거나 실패시킨다 */
function world() {
  const children: Fake[] = [];
  const out: { id?: number; method?: string; result?: { isError?: boolean; content?: { text: string }[]; from?: string } }[] = [];
  const exits: number[] = [];
  const waits: { ok(h: HeldSession): void; fail(e: Error): void }[] = [];
  const relay = new Relay({
    start: (url, onLine, onExit) => {
      const c: Fake = {
        url, got: [], killed: false, ended: false,
        send: (l) => { c.got.push(JSON.parse(l) as Fake['got'][number]); },
        end: () => { c.ended = true; },
        kill: () => { c.killed = true; },
        say: (m) => onLine(JSON.stringify(m)),
        exit: (code) => onExit(code),
      };
      children.push(c);
      return c;
    },
    connect: () => new Promise((ok, fail) => { waits.push({ ok, fail }); }),
    toClient: (l) => { out.push(JSON.parse(l) as (typeof out)[number]); },
    onExit: (code) => { exits.push(code); },
  });
  const send = (m: object) => relay.fromClient(JSON.stringify({ jsonrpc: '2.0', ...m }));
  const hello = () => {
    send({ id: 0, method: 'initialize', params: {} });
    children[0].say({ id: 0, result: { from: 'idle' } });
    send({ method: 'notifications/initialized' });
  };
  return { relay, children, out, exits, waits, send, hello };
}
const held = { id: 's1', browserUrl: 'http://127.0.0.1:5/x/', close: () => undefined, closed: new Promise<void>(() => undefined) };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('도구를 처음 쓸 때 앱에 붙는다 (ADR-0015)', () => {
  it('initialize·도구 목록은 앱 없이 답한다', () => {
    const w = world();
    w.hello();
    w.send({ id: 1, method: 'tools/list' });
    w.children[0].say({ id: 1, result: {} });
    expect(w.waits).toHaveLength(0);
    expect(w.children.map((c) => c.url)).toEqual([IDLE_URL]);
    expect(w.out.map((m) => m.id)).toEqual([0, 1]);
  });

  it('첫 도구에서 한 번만 붙고, 새 서버에 인사를 되풀이한 뒤 밀린 줄을 차례대로 넘긴다', async () => {
    const w = world();
    w.hello();
    w.send({ id: 2, method: 'tools/call' });
    w.send({ id: 3, method: 'tools/call' });
    w.send({ method: 'notifications/cancelled' });
    expect(w.waits).toHaveLength(1);
    expect(w.children[0].got.some((m) => m.method === 'tools/call')).toBe(false);
    w.waits[0].ok(held);
    await flush();
    const real = w.children[1];
    expect(real.url).toBe(held.browserUrl);
    expect(real.got.map((m) => m.method)).toEqual(['initialize']); // 답을 받기 전에는 더 보내지 않는다
    real.say({ id: 0, result: { from: 'real' } });
    expect(real.got.map((m) => m.id ?? m.method)).toEqual([0, 'notifications/initialized', 2, 3, 'notifications/cancelled']);
    expect(w.out.filter((m) => m.id === 0).map((m) => m.result?.from)).toEqual(['idle']); // 두 번째 인사의 답은 클라이언트에 가지 않는다
    expect(w.children[0].killed).toBe(true);
    real.say({ id: 2, result: {} });
    w.send({ id: 4, method: 'tools/call' });
    expect(w.waits).toHaveLength(1);
    expect(real.got.at(-1)?.id).toBe(4);
    expect(w.out.at(-1)?.id).toBe(2);
  });

  it('바꿀 때 첫 서버가 아직 답하지 않은 요청이 있으면 답을 넘긴 뒤 끝낸다', async () => {
    const w = world();
    w.hello();
    w.send({ id: 1, method: 'tools/list' });
    w.send({ id: 2, method: 'tools/call' });
    w.waits[0].ok(held);
    await flush();
    w.children[1].say({ id: 0, result: {} });
    expect(w.children[0].killed).toBe(false);
    w.children[0].say({ id: 1, result: {} });
    expect(w.out.map((m) => m.id)).toContain(1);
    expect(w.children[0].killed).toBe(true);
    w.children[0].exit(1); // 물러난 서버가 끝나도 붙이기 명령은 남는다
    expect(w.exits).toEqual([]);
  });

  it('붙지 못하면 밀린 도구마다 이유를 답하고, 다음 도구에서 다시 붙어 본다', async () => {
    const w = world();
    w.hello();
    w.send({ id: 2, method: 'tools/call' });
    w.send({ id: 3, method: 'tools/list' });
    w.send({ id: 4, method: 'tools/call' });
    w.waits[0].fail(new Error('앱을 켜지 못했다'));
    await flush();
    for (const id of [2, 4]) {
      const m = w.out.find((x) => x.id === id);
      expect(m?.result?.isError).toBe(true);
      expect(m?.result?.content?.[0].text).toContain('앱을 켜지 못했다');
    }
    expect(w.children[0].got.at(-1)?.id).toBe(3); // 도구가 아닌 것은 첫 서버가 답한다
    w.send({ id: 5, method: 'tools/call' });
    expect(w.waits).toHaveLength(2);
  });

  it('쓰고 있는 서버가 끝나면 그 코드로 끝난다', async () => {
    const a = world();
    a.children[0].exit(3);
    expect(a.exits).toEqual([3]);
    const b = world();
    b.hello();
    b.send({ id: 2, method: 'tools/call' });
    b.waits[0].ok(held);
    await flush();
    b.children[1].say({ id: 0, result: {} });
    b.children[1].exit(4);
    expect(b.exits).toEqual([4]);
  });

  it('붙는 동안 클라이언트가 끝나면 새 서버를 띄우지 않고 세션을 놓는다', async () => {
    const w = world();
    let closed = 0;
    w.hello();
    w.send({ id: 2, method: 'tools/call' });
    w.relay.end();
    expect(w.children[0].ended).toBe(true);
    w.waits[0].ok({ ...held, close: () => { closed++; } });
    await flush();
    expect(w.children).toHaveLength(1);
    expect(closed).toBe(1);
  });
});
