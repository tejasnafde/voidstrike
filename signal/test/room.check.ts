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

let ips = 0;
const newIp = (): string => `198.51.100.${++ips}`;

class Peer {
  readonly got: FromServer[] = [];
  readonly closed: Promise<number>;
  private readonly socket: WebSocket;
  private wake: () => void = () => {};

  /** ip: the network this visitor comes from. By default everyone has their own. */
  constructor(path: string, ip = newIp()) {
    // Node's WebSocket takes headers; Cloudflare sets this one itself, whatever a visitor sends.
    this.socket = new WebSocket(`${base}room/${path}`, { headers: { 'CF-Connecting-IP': ip } } as never);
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
  async first(): Promise<FromServer> {
    while (this.got.length === 0) await new Promise<void>((resolve) => (this.wake = resolve));
    return this.got[0]!;
  }
  say(msg: ToServer | string): void {
    this.socket.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  close(): void {
    this.socket.close(1000);
  }
}

const enter = async (path: string, ip?: string): Promise<{ peer: Peer; me: Welcome }> => {
  const peer = new Peer(path, ip);
  return { peer, me: await peer.next('welcome') };
};
const refusal = async (path: string, ip?: string): Promise<string> => (await new Peer(path, ip).next('error')).code;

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

test('a new socket goes on with the message budget of the old one', async () => {
  const host = await enter('HHHHHH?create=1');
  const guest = await enter('HHHHHH');
  const again = `HHHHHH?id=${guest.me.id}&token=${guest.me.token}`;
  const flood = async (peer: Peer, count: number): Promise<void> => {
    for (let n = 0; n < count; n++) peer.say('{}');
    peer.say('ping');
    await peer.next('signal');
  };
  await flood(guest.peer, 120);
  // Once over a socket that is still open, once over one that was closed first.
  const second = await enter(again);
  await flood(second.peer, 30);
  second.peer.close();
  await host.peer.next('left');
  const third = await enter(again);
  for (let n = 0; n < 100; n++) third.peer.say('{}');
  expect((await third.peer.next('error')).code).toBe('flood');
});

test('coming back over and over is a flood too', async () => {
  await enter('JJJJJJ?create=1');
  const guest = await enter('JJJJJJ');
  const got: string[] = [];
  for (let n = 0; n < 30; n++) {
    const peer = new Peer(`JJJJJJ?id=${guest.me.id}&token=${guest.me.token}`);
    const first = await peer.first();
    got.push(first.t === 'error' ? first.code : first.t);
  }
  expect(got.slice(0, 10)).toEqual(Array(10).fill('welcome'));
  expect(got.at(-1)).toBe('flood');
});

test('the host removes a player, who cannot come back, and the place is free', async () => {
  const host = await enter('KKKKKK?create=1');
  const pest = await enter('KKKKKK', '203.0.113.5');
  for (let n = 0; n < 8; n++) await enter('KKKKKK');
  expect(await refusal('KKKKKK')).toBe('full');
  // Only the host can.
  pest.peer.say({ t: 'kick', id: host.me.id });
  host.peer.say({ t: 'kick', id: pest.me.id });
  expect((await pest.peer.next('error')).code).toBe('kicked');
  expect((await host.peer.next('left')).id).toBe(pest.me.id);
  expect(await refusal(`KKKKKK?id=${pest.me.id}&token=${pest.me.token}`)).toBe('not-found');
  expect(await refusal('KKKKKK', '203.0.113.5')).toBe('kicked');
  await enter('KKKKKK');
  expect(host.peer.got.filter((m) => m.t === 'left')).toEqual([]);
});

test('removing someone on the network of the host does not shut that network out', async () => {
  const host = await enter('QQQQQQ?create=1', '203.0.113.6');
  const guest = await enter('QQQQQQ', '203.0.113.6');
  host.peer.say({ t: 'kick', id: guest.me.id });
  expect((await guest.peer.next('error')).code).toBe('kicked');
  await enter('QQQQQQ', '203.0.113.6');
});

test('one network opens and guesses only so many rooms a minute, and its players still come back', async () => {
  const ip = '203.0.113.7';
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const first = await enter('MMMMMA?create=1', ip);
  for (let n = 1; n < 10; n++) await enter(`MMMMM${letters[n]}?create=1`, ip);
  expect(await refusal('MMMMMZ?create=1', ip)).toBe('too-many');
  expect(await refusal('MMMMMZ')).toBe('not-found');

  for (let n = 0; n < 20; n++) expect(await refusal(`NNNNN${letters[n]}`, ip)).toBe('not-found');
  // Even a right code is refused now, for this network only.
  expect(await refusal('MMMMMA', ip)).toBe('too-many');
  await enter('MMMMMA');
  await enter(`MMMMMA?id=${first.me.id}&token=${first.me.token}`, ip);
});

test('one IPv6 home is one network', async () => {
  for (let n = 0; n < 20; n++) await refusal('PPPPPP', `2001:db8:0:7::${n + 1}`);
  expect(await refusal('PPPPPP', '2001:0db8:0000:0007:aaaa:bbbb:cccc:dddd')).toBe('too-many');
  expect(await refusal('PPPPPP', '2001:db8:0:8::1')).toBe('not-found');
});
