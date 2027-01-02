import type { MatchConfig } from '../shared/types';
import type { Log } from './log';
import { PROTOCOL, control, readControl } from './protocol';
import type { Seat } from './snapshot';
import type { Transport } from './transport';

/** All a peer needs that has nothing but its seat. */
export interface Found {
  config: MatchConfig;
  order: string[];
  seats: Seat[];
}

/** To a peer that looks for a match this room is done with. */
export const MATCH_OVER = 'That match is over.';

/** Long enough for a change of host, which the others may be in the middle of. */
const GIVE_UP_MS = 30_000;
/** A peer that is signed in but does not pick up may be gone too: try the next. */
const CALL_MS = 6000;
const ANSWER_MS = 2500;
const PAUSE_MS = 500;
/** With nobody else in the room for this long, there is nothing to go back to. */
const ALONE_MS = 5000;

/**
 * Asks the peers of a room, the likely host first, until the one who hosts now
 * takes us back. `take` runs inside the message handler, so that it can listen
 * to the transport before the next packet arrives.
 */
export async function findMatch<T>(
  transport: Transport,
  hostId: string,
  deps: { now(): number; wait(ms: number): Promise<void>; log: Log },
  take: (found: Found) => T,
): Promise<T> {
  const { now, wait, log } = deps;
  let asked = '';
  let answer: (next: string | { taken: T } | Error) => void = () => {};
  const back = control({ t: 'back', protocol: PROTOCOL });
  let over = false;
  transport.listen({
    onJoin() {},
    onLeave() {},
    onMessage(from, data) {
      const msg = over ? null : readControl(data);
      if (!msg) return;
      // They hope that we still host. They must know that this game starts from nothing.
      if (msg.t === 'rejoin') transport.send(from, back, true);
      if (from !== asked) return;
      if (msg.t === 'host') answer(msg.id);
      else if (msg.t === 'reject') answer(new Error(msg.reason));
      else if (msg.t === 'match' && msg.order[0] === from && msg.order.includes(transport.selfId)) {
        over = true;
        answer({ taken: take(msg) });
      }
    },
  });

  const start = now();
  let seen = start;
  let next = hostId;
  const tried = new Set<string>();
  while (now() - start < GIVE_UP_MS) {
    const { peers } = transport;
    if (peers.length > 0) seen = now();
    else if (now() - seen > ALONE_MS) break;
    if (!peers.includes(next)) {
      if (peers.every((id) => tried.has(id))) tried.clear();
      next = peers.find((id) => !tried.has(id)) ?? '';
    }
    asked = next;
    next = '';
    if (asked === '') {
      await wait(PAUSE_MS);
      continue;
    }
    tried.add(asked);
    const linked = transport.linked(asked) || (await Promise.race([transport.connect(asked).then(() => true, () => false), wait(CALL_MS).then(() => false)]));
    if (!linked) {
      await wait(PAUSE_MS);
      continue;
    }
    const heard = new Promise<string | { taken: T } | Error>((resolve) => (answer = resolve));
    transport.send(asked, back, true);
    const got = await Promise.race([heard, wait(ANSWER_MS).then(() => null)]);
    // It may have answered while the clock ran out.
    const last = got ?? (over ? await heard : null);
    if (last instanceof Error) throw last;
    if (typeof last === 'object' && last !== null) return last.taken;
    log(`asked ${asked} for the match: ${last === null ? 'no answer' : `host is ${last}`}`);
    if (last !== null) next = last === transport.selfId ? '' : last;
    await wait(PAUSE_MS);
  }
  throw new Error(transport.peers.length === 0 ? 'Nobody else is in that match now.' : 'The match does not answer. Try again.');
}
