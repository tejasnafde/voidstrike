import { afterAll, beforeAll, expect, test } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import type { FromServer, ToServer } from '../../src/net/signal-protocol';
import { SignalClient } from '../../src/net/signaling';

// Runs the real Worker in workerd on this machine and talks to it over sockets.

let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
let base: string;

beforeAll(async () => {
  worker = await unstable_startWorker({
    config: new URL('../wrangler.jsonc', import.meta.url).pathname,
    dev: { server: { port: 0 }, inspector: false, persist: false, watch: false, logLevel: 'error' },
  });
  base = (await worker.url).href.replace(/^http/, 'ws');
});
afterAll(() => worker?.dispose());

type Welcome = Extract<FromServer, { t: 'welcome' }>;

class Peer {
  readonly got: FromServer[] = [];
  readonly closed: Promise<number>;
  private readonly socket: WebSocket;
  private wake: () => void = () => {};

  constructor(path: string) {
    this.socket = new WebSocket(`${base}room/${path}`);
    this.socket.addEventListener('message', (e: MessageEvent) => {
      if (e.data === 'pong') this.got.push({ t: 'signal', from: 'server', data: 'pong' });
      else this.got.push(JSON.parse(String(e.data)) as FromServer);
      this.wake();
    });
    this.closed = new Promise((resolve) => this.socket.addEventListener('close', (e: CloseEvent) => resolve(e.code)));
  }

  /** The next message of this kind that was not taken yet. */
  async next<T extends FromServer['t']>(t: T): Promise<Extract<FromServer, { t: T }>> {
    for (;;) {
      const at = this.got.findIndex((m) => m.t === t);
      if (at >= 0) return this.got.splice(at, 1)[0] as Extract<FromServer, { t: T }>;
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }
  say(msg: ToServer | string): void {
    this.socket.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  close(): void {
    this.socket.close(1000);
  }
}

const enter = async (path: string): Promise<{ peer: Peer; me: Welcome }> => {
  const peer = new Peer(path);
  return { peer, me: await peer.next('welcome') };
};
const refusal = async (path: string): Promise<string> => (await new Peer(path).next('error')).code;

test('peers meet, exchange signals and hear about leaving', async () => {
  const host = await enter('AAAAAA?create=1');
  expect(host.me).toMatchObject({ hostId: host.me.id, peers: [] });
  const guest = await enter('AAAAAA');
  expect(guest.me).toMatchObject({ hostId: host.me.id, peers: [host.me.id] });
  expect((await host.peer.next('joined')).id).toBe(guest.me.id);

  const third = await enter('AAAAAA');
  guest.peer.say({ t: 'signal', to: host.me.id, data: { sdp: 'offer' } });
  expect(await host.peer.next('signal')).toEqual({ t: 'signal', from: guest.me.id, data: { sdp: 'offer' } });
  // Only the addressee sees it.
  expect(third.peer.got.filter((m) => m.t === 'signal')).toEqual([]);

  guest.peer.say('ping');
  expect((await guest.peer.next('signal')).data).toBe('pong');

  host.peer.close();
  expect((await guest.peer.next('left')).id).toBe(host.me.id);
});

test('rooms do not mix and codes are checked', async () => {
  await enter('BBBBBB?create=1');
  expect(await refusal('BBBBBB?create=1')).toBe('taken');
  expect(await refusal('CCCCCC')).toBe('not-found');
  expect(await refusal('BBB')).toBe('bad-code');
  expect(await refusal('BBBBB0')).toBe('bad-code');
});

test('ten peers fit, the eleventh does not', async () => {
  await enter('DDDDDD?create=1');
  for (let n = 0; n < 9; n++) await enter('DDDDDD');
  expect(await refusal('DDDDDD')).toBe('full');
});

test('a locked room only takes back who was in it', async () => {
  const host = await enter('EEEEEE?create=1');
  const guest = await enter('EEEEEE');
  await host.peer.next('joined');
  // Only the host can lock.
  guest.peer.say({ t: 'lock' });
  const second = await enter('EEEEEE');
  await host.peer.next('joined');
  host.peer.say({ t: 'lock' });
  host.peer.say({ t: 'signal', to: second.me.id, data: 1 });
  await second.peer.next('signal');
  expect(await refusal('EEEEEE')).toBe('locked');

  // Back with the old socket still open: the new one takes the seat, nobody hears of a leave.
  const back = await enter(`EEEEEE?id=${guest.me.id}&token=${guest.me.token}`);
  expect(back.me.id).toBe(guest.me.id);
  expect(await guest.peer.closed).toBe(4001);
  expect((await host.peer.next('joined')).id).toBe(guest.me.id);
  expect(host.peer.got.filter((m) => m.t === 'left')).toEqual([]);
  expect(await refusal(`EEEEEE?id=${guest.me.id}&token=wrong`)).toBe('not-found');
  expect(await refusal('EEEEEE?id=toString&token=x')).toBe('not-found');
});

test('an oversized message or a flood ends the connection', async () => {
  const host = await enter('FFFFFF?create=1');
  const big = await enter('FFFFFF');
  await host.peer.next('joined');
  big.peer.say('x'.repeat(20_000));
  expect((await big.peer.next('error')).code).toBe('flood');
  expect((await host.peer.next('left')).id).toBe(big.me.id);

  const fast = await enter('FFFFFF');
  for (let n = 0; n < 400; n++) fast.peer.say('{}');
  expect((await fast.peer.next('error')).code).toBe('flood');
});

test('the game client comes back to its seat after its socket drops, even to a locked room', async () => {
  const host = new SignalClient(base, 'GGGGGG');
  await host.open(true);
  const guest = new SignalClient(base, 'GGGGGG');
  await guest.open(false);
  const { id } = guest;
  host.send({ t: 'lock' });
  await expect(new SignalClient(base, 'GGGGGG').open(false)).rejects.toThrow('already started');

  // The socket drops, as on a network change.
  (guest as unknown as { socket: { close(): void } }).socket.close();
  await expect.poll(() => host.peers.has(id)).toBe(false);
  const heard = new Promise<unknown>((resolve) => (host.handlers = { onSignal: (from, data) => resolve([from, data]) }));
  // Said while offline: goes out once it is back.
  guest.send({ t: 'signal', to: host.id, data: 'hello again' });
  expect(await heard).toEqual([id, 'hello again']);
  expect(guest.id).toBe(id);
  expect(host.peers.has(id)).toBe(true);
  host.close();
  guest.close();
});
