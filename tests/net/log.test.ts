import { afterEach, describe, expect, test, vi } from 'vitest';
import { consoleLog } from '../../src/net/log';
import { WebRtcTransport, routeOf } from '../../src/net/webrtc';
import { SignalClient } from '../../src/net/signaling';
import { type Player, World } from './harness';

afterEach(() => vi.unstubAllGlobals());

test('lines go to the console the way the desktop shell keeps them', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleLog('hello');
  consoleLog('careful', true);
  expect(info.mock.calls).toEqual([['[vs] net hello']]);
  expect(warn.mock.calls).toEqual([['[vs] net careful']]);
  vi.restoreAllMocks();
});

describe('session', () => {
  test('says which rule lost the host, every change of stage, and the numbers every 10 s', async () => {
    const w = new World({ latency: 40 });
    await w.start(1);
    const [host, a] = w.players as [Player, Player];
    await w.run(21);
    const stats = w.log.filter((l) => l.startsWith('stat '));
    expect(stats).toHaveLength(4);
    expect(stats.find((l) => l.startsWith('stat client'))).toMatch(/^stat client ping=\d+ms received=\d{3} largest=\d+B waiting=0B$/);
    expect(stats.find((l) => l.startsWith('stat host'))).toMatch(/^stat host sent=\d{3} largest=\d+B waiting=0B$/);
    // Nothing per packet: 21 s of match are a handful of lines.
    expect(w.log.length).toBeLessThan(12);

    w.log.length = 0;
    w.net.pause(host.id, a.id, 4000);
    await w.run(6);
    const said = w.log.join('\n');
    expect(said).toMatch(/host lost rule="silence" silent=30\d\dms host=p1 inRoom=true signal=online/);
    expect(said).toContain('stage client -> moving ask=p1 (same host) for=5.0s');
    expect(said).toContain('player p2 left');
    expect(said).toContain('player p2 is back');
    expect(said).toContain('stage moving -> client host=p1');

    w.log.length = 0;
    w.kill(host);
    await w.run(2);
    expect(w.log.join('\n')).toMatch(/rule="link closed"[^]*stage client -> host waiting=0[^]*match goes on as host/);
  });

  test('names the other rules too', async () => {
    const lost = async (after: number, how: { silent?: boolean }): Promise<string> => {
      const w = new World({ latency: 40 });
      await w.start(1);
      await w.run(after);
      w.kill(w.players[0]!, how);
      await w.run(21);
      expect(w.log.at(-1)).toBe('stage host -> lost');
      return w.log.join('\n');
    };
    expect(await lost(0, { silent: true })).toContain('rule="no first snapshot"');
    expect(await lost(2, { silent: true })).toContain('rule="silence"');
  });
});

describe('network', () => {
  class FakeSocket {
    static readonly OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 1;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    readonly sent: string[] = [];
    constructor(readonly url: string) {
      FakeSocket.all.push(this);
    }
    send(text: string): void {
      this.sent.push(text);
    }
    close(code = 1000): void {
      this.onclose?.({ code });
    }
    say(msg: object): void {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }
  }

  const TOKEN = 'secret-token';
  const signedIn = (log: string[]): { client: SignalClient; socket: FakeSocket } => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const client = new SignalClient('ws://test', 'KX7M2Q', (l) => log.push(l));
    client.open(false).catch(() => {});
    const socket = FakeSocket.all.at(-1)!;
    socket.say({ t: 'welcome', id: 'me', token: TOKEN, hostId: 'boss', peers: ['boss'] });
    return { client, socket };
  };

  test('the signaling socket says when it opens and closes, never its token', () => {
    const log: string[] = [];
    const { client, socket } = signedIn(log);
    expect(log[0]).toMatch(/^signal open room=KX7-M2Q self=me host=boss peers=1 after=\d+ms$/);
    socket.close(1006);
    expect(log[1]).toMatch(/^signal close room=KX7-M2Q code=1006 refused=no after=0\.\ds$/);
    client.close();
    expect(log.join()).not.toContain(TOKEN);
  });

  test('a restarted game asks for its old seat, and a window that lost the seat to another stays away', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    const log: string[] = [];
    const client = new SignalClient('ws://test', 'KX7M2Q', (l) => log.push(l));
    client.reopen('me', TOKEN).catch(() => {});
    const socket = FakeSocket.all.at(-1)!;
    expect(socket.url).toBe(`ws://test/room/KX7M2Q?id=me&token=${TOKEN}`);
    socket.say({ t: 'welcome', id: 'me', token: TOKEN, hostId: 'boss', peers: [] });
    expect(client.pass).toEqual({ code: 'KX7-M2Q', id: 'me', token: TOKEN });
    const dials = FakeSocket.all.length;
    socket.close(4001);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(dials);
    expect(log.join()).not.toContain(TOKEN);
    vi.useRealTimers();
  });

  test('a refused socket says why', () => {
    const log: string[] = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    new SignalClient('ws://test', 'KX7M2Q', (l) => log.push(l)).open(false).catch(() => {});
    const socket = FakeSocket.all.at(-1)!;
    socket.say({ t: 'error', code: 'locked' });
    socket.close(4000);
    expect(log).toHaveLength(1);
    expect(log[0]).toContain('code=4000 refused=locked');
  });

  const STATS: [string, object][] = [
    ['T', { type: 'transport', selectedCandidatePairId: 'P2' }],
    ['P1', { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'L1', remoteCandidateId: 'R1' }],
    ['P2', { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'L2', remoteCandidateId: 'R1' }],
    ['L1', { type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '192.0.2.1' }],
    ['L2', { type: 'local-candidate', candidateType: 'srflx', protocol: 'udp', address: '192.0.2.2' }],
    ['R1', { type: 'remote-candidate', candidateType: 'host', protocol: 'udp', address: '192.0.2.3' }],
  ];

  test('the chosen route, with and without a transport entry', () => {
    expect(routeOf(STATS)).toBe('local=srflx remote=host protocol=udp');
    expect(routeOf(STATS.slice(1))).toBe('local=host remote=host protocol=udp');
    expect(routeOf([])).toBe('local=unknown remote=unknown protocol=unknown');
  });

  test('a link says how its states change, how long it took and which way it goes', async () => {
    interface Channel {
      readyState: string;
      bufferedAmount: number;
      onopen?: () => void;
    }
    const pcs: FakePc[] = [];
    class FakePc {
      connectionState = 'new';
      iceConnectionState = 'new';
      onconnectionstatechange?: () => void;
      oniceconnectionstatechange?: () => void;
      localDescription = null;
      readonly channels: Channel[] = [];
      constructor() {
        pcs.push(this);
      }
      createDataChannel(): Channel {
        const ch = { readyState: 'connecting', bufferedAmount: 0 };
        this.channels.push(ch);
        return ch;
      }
      async setLocalDescription(): Promise<void> {}
      getStats(): Promise<Map<string, object>> {
        return Promise.resolve(new Map(STATS));
      }
      close(): void {}
    }
    const log: string[] = [];
    const { client } = signedIn(log);
    vi.stubGlobal('RTCPeerConnection', FakePc);
    const t = new WebRtcTransport(client, [], (l) => log.push(l));
    log.length = 0;
    const joined = t.connect('boss');
    const pc = pcs[0]!;
    pc.iceConnectionState = 'checking';
    pc.oniceconnectionstatechange!();
    pc.connectionState = 'connected';
    pc.onconnectionstatechange!();
    for (const ch of pc.channels) {
      ch.readyState = 'open';
      ch.onopen!();
    }
    await joined;
    await Promise.resolve();
    pc.channels[0]!.bufferedAmount = 1234;
    expect(t.waitingBytes).toBe(1234);
    pc.connectionState = 'failed';
    pc.onconnectionstatechange!();
    expect(log.map((l) => l.replace(/\d+ms/, 'Nms'))).toEqual([
      'link boss calling',
      'link boss ice=checking',
      'link boss state=connected',
      'link boss open after=Nms local=srflx remote=host protocol=udp',
      'link boss state=failed',
      'link boss closed why="failed" after=Nms wasOpen=true',
    ]);
    expect(log.join()).not.toContain('192.0.2');
    t.close();
  });
});
