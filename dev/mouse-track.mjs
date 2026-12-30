// Can a mouse track a target at human hand speeds? node dev/mouse-track.mjs [seeds] [seconds]
//
// A script flies a fighter in real bot matches: the real sim, and the real mouse code of
// src/input/mapping.ts, without a browser. It sees the lead point of its target 133 ms late,
// moves the mouse at a limited speed and fires while the point looks near the crosshair.
//   chase  moves the mouse toward the point by a share of the error, as on a desktop
//   steer  knows the mouse is a stick: moves it to where the turn fits the error
// A script is not a hand: it shows whether tracking is possible, not whether it feels good.
import { createServer } from 'vite';

const seeds = Number(process.argv[2] ?? 8);
const seconds = Number(process.argv[3] ?? 75);
const DT = 1 / 60;
const DELAY = 8; // ticks
const FIRE_AT = 0.12; // radians
const GUN_CONE = 0.075; // GUN_BEND.cone in src/sim/combat.ts: the guns without assist
const PX = 620; // counts per radian of error for `chase`, about one per pixel of a 720p picture
/** Each hand is tried with each of these, and every setup is shown at its best. */
const GAINS = { chase: [0.005, 0.01, 0.02, 0.05, 0.1], steer: [1.5, 3, 5, 8] };

const server = await createServer({ logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
const load = (p) => server.ssrLoadModule(p);
const { createSim } = await load('/src/sim/index.ts');
const { sightTo } = await load('/src/sim/combat.ts');
const { stepMouseStick, shapeMouse, TUNING } = await load('/src/input/mapping.ts');
const { leadPoint, toLocal } = await load('/src/ui/hud/math.ts');
const { LASER, SHIP_STATS } = await load('/src/shared/ships.ts');

/** Stick travel that gives a turn of this strength. */
function travelFor(want, mode) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (shapeMouse([mid, 0], mode)[0] < want) lo = mid;
    else hi = mid;
  }
  return hi;
}

function fly(seed, { mode, assist, hand, speed, gain }) {
  const sim = createSim({ seed, mode: 'dogfight', killLimit: 999, durationSec: 600, botSkill: 0.6, players: [{ pilotId: 'local', name: 'Hand', team: 0, cls: 'fighter' }] });
  const id = sim.shipIdForPilot('local');
  const radius = mode === 'hold' ? TUNING.mouse.hold.radius : TUNING.mouse.radius;
  const n = { engaged: 0, cone: 0, off: 0, shots: 0, hits: 0, deaths: 0 };
  let stick = [0, 0];
  let seen = [];
  for (let tick = 0; tick < (5 + seconds) * 60; tick++) {
    const me = sim.state.ships[id];
    const target = me.alive ? sim.state.ships[me.lockTargetId] : undefined;
    // Without a target it turns to the nearest enemy, as the radar would tell it.
    const prey = target ?? sim.state.ships.filter((s) => s.alive && s.team !== me.team).sort((a, b) => far(a, me) - far(b, me))[0];
    let now = null;
    if (me.alive && prey) {
      const l = toLocal(me.pos, me.rot, leadPoint(me.pos, prey.pos, prey.vel, LASER.speed));
      const side = Math.hypot(l[0], l[1]) || 1;
      const off = Math.atan2(side, -l[2]);
      now = { x: (l[0] / side) * off, y: (-l[1] / side) * off, off, real: !!target };
      if (target && sim.state.phase === 'battle' && far(target, me) < LASER.range && sightTo(me.pos, target.pos)) {
        n.engaged++;
        n.off += off;
        if (off < GUN_CONE) n.cone++;
      }
    }
    if (!me.alive) { stick = [0, 0]; seen = []; }
    seen.push(now);
    const late = seen.length > DELAY ? seen.shift() : null;
    let dx = 0;
    let dy = 0;
    if (late) {
      if (hand === 'chase') {
        dx = late.x * PX * gain;
        dy = late.y * PX * gain;
      } else {
        const travel = travelFor(Math.min(1, (late.off * gain) / SHIP_STATS.fighter.yawRate), mode);
        dx = ((late.x / late.off) * travel - stick[0]) * radius;
        dy = ((late.y / late.off) * travel - stick[1]) * radius;
      }
      const over = Math.max(1, Math.hypot(dx, dy) / (speed * DT));
      dx /= over;
      dy /= over;
    }
    stick = stepMouseStick(stick, dx, dy, DT, 1, mode);
    const [yaw, down] = shapeMouse(stick, mode);
    const events = sim.step(new Map([[id, {
      seq: tick, pitch: -down, yaw, roll: 0, throttle: 0.6, boost: false, brake: false,
      firePrimary: !!late?.real && late.off < FIRE_AT, fireSecondary: false, evade: 0, cycleTarget: false, assist,
    }]]));
    for (const e of events) {
      if (e.type === 'fire' && e.ownerId === id && e.kind === 'laser') n.shots++;
      else if (e.type === 'hit' && e.byId === id && e.targetId !== id) n.hits++;
      else if (e.type === 'kill' && e.victimId === id) n.deaths++;
    }
  }
  return n;
}
function far(a, b) { return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]); }

const SETUPS = [
  ['before: spring, no assist', 'spring', 0],
  ['        spring, assist', 'spring', 1],
  ['        hold, no assist', 'hold', 0],
  ['after:  hold, assist', 'hold', 1],
];
console.log(`${seeds} seeds, ${seconds} s each; best gain per line, by hits`);
for (const hand of ['chase', 'steer']) for (const speed of [1500, 3000]) {
  console.log(`\n${hand}, ${speed} counts/s`);
  for (const [name, mode, assist] of SETUPS) {
    const tries = GAINS[hand].map((gain) => {
      const sum = { gain, engaged: 0, cone: 0, off: 0, shots: 0, hits: 0, deaths: 0 };
      for (let seed = 1; seed <= seeds; seed++) for (const [k, v] of Object.entries(fly(seed, { mode, assist, hand, speed, gain }))) sum[k] += v;
      return sum;
    });
    const b = tries.reduce((a, t) => (t.hits > a.hits ? t : a));
    console.log(`${name.padEnd(27)} in cone ${((100 * b.cone) / b.engaged).toFixed(0).padStart(3)}%  off ${((b.off / b.engaged) * 57.3).toFixed(1).padStart(5)} deg  shots ${String(b.shots).padStart(5)}  hits ${String(b.hits).padStart(4)} (${((100 * b.hits) / Math.max(1, b.shots)).toFixed(0)}%)  engaged ${(b.engaged / 60).toFixed(0)} s  deaths ${b.deaths}  gain ${b.gain}  hits per gain ${tries.map((t) => t.hits).join('/')}`);
  }
}
await server.close();
process.exit(0);
