import { LAST_WING, TEAM_SIZE, TICK_DT } from '../shared/constants';
import { CAPITALS, CAPITAL_HARDPOINTS } from '../shared/map';
import { shipRadius } from '../shared/ships';
import type { CapitalState, InputCmd, MatchConfig, PlayerSlot, ShipClassId, ShipState, Sim, SimEvent, Team, Vec3, WorldState } from '../shared/types';
import { type BotBrain, CALL_SIGNS, newBrain, thinkBot } from './bots';
import { CAPITAL_HULL_HP, aimAssist, breakLocks, damageShip, launch, stepProjectiles, stepTurrets, stepWeapons } from './combat';
import { clockWinner, newMomentum, stepMomentum } from './momentum';
import { bounce, collideHardpoints, collideTerrain, stepFlight } from './flight';
import { defendersOf, launchEnemy, launchWave, mayReturn, newWave, pilotsOf, stepWave, waveSkill } from './lastlight';
import { endRound, roundWinner } from './lastwing';
import { clamp, dist, normalize } from './vec';
import { type Ctx, NEUTRAL } from './world';

export const WARMUP_SEC = 5;
/** How long the finished match keeps flying before timeLeft reaches 0. */
const ENDED_SEC = 12;
const LAUNCH_SPEED = 150;
/** Class of the bot in each seat of a team. */
const BOT_CLASSES: readonly ShipClassId[] = ['fighter', 'interceptor', 'bomber', 'interceptor', 'fighter'];
const NO_ERROR = [0, 0] as const;
const colN: Vec3 = [0, 0, 0];
const colBack: Vec3 = [0, 0, 0];

type Brains = (BotBrain | null)[];

/** Deep copy of plain data. Faster than structuredClone at this size, and called for every snapshot. */
function copy<T>(v: T): T {
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = copy(v[i]);
    return out as T;
  }
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k in v) out[k] = copy(v[k]);
    return out as T;
  }
  return v;
}

const unit = (v: number): number => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);

/** Inputs arrive from other machines: keep them in range, writing into `out` when provided. */
function cleanInto(c: InputCmd, out: InputCmd): InputCmd {
  out.seq = c.seq;
  out.pitch = unit(c.pitch);
  out.yaw = unit(c.yaw);
  out.roll = unit(c.roll);
  out.throttle = Math.max(0, unit(c.throttle));
  out.boost = !!c.boost;
  out.brake = !!c.brake;
  out.firePrimary = !!c.firePrimary;
  out.fireSecondary = !!c.fireSecondary;
  out.evade = c.evade > 0 ? 1 : c.evade < 0 ? -1 : 0;
  out.cycleTarget = !!c.cycleTarget;
  out.flare = !!c.flare || undefined;
  out.assist = Math.max(0, unit(c.assist ?? 0)) || undefined;
  return out;
}

export function createSim(config: MatchConfig): Sim {
  const mode = config.mode ?? 'fleet';
  const seed = config.seed >>> 0;
  const skill = clamp(config.botSkill, 0, 1);
  const pilots = pilotsOf(config.players);

  const botName = (id: number): string => {
    const team = id < TEAM_SIZE ? 0 : 1;
    const names = CALL_SIGNS[team];
    return names[((seed % names.length) + (id % TEAM_SIZE)) % names.length]!;
  };

  let state: WorldState = {
    tick: 0,
    phase: 'warmup',
    timeLeft: WARMUP_SEC,
    score: [0, 0],
    winner: null,
    ships: [],
    projectiles: [],
    capitals: CAPITALS.map(
      (c): CapitalState => ({
        id: c.id,
        team: c.team,
        pos: [...c.pos],
        rot: [...c.rot],
        hull: CAPITAL_HULL_HP,
        hullMax: CAPITAL_HULL_HP,
        shielded: true,
        alive: true,
        hardpoints: CAPITAL_HARDPOINTS.map((h, i) => ({
          id: c.id + 1 + i,
          kind: h.kind,
          localPos: [...h.localPos],
          hp: h.hp,
          hpMax: h.hp,
          alive: true,
          cooldown: 0,
        })),
      }),
    ),
    ...(mode === 'fleet' && { momentum: newMomentum() }),
    rng: Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0,
    nextProjectileId: 0,
    ...(mode === 'lastwing' && { round: { n: 1, winner: null } }),
    ...(mode === 'lastlight' && { wave: newWave(defendersOf(config.players), pilots) }),
  };

  // A human's seat holds null.
  const brains = (): Brains => (state.bots ??= Array.from({ length: TEAM_SIZE * 2 }, () => null)) as Brains;

  const ctx: Ctx = {
    state,
    events: [],
    mode,
    killLimit: config.killLimit ?? 30,
    skill,
    aimError: (id) => brains()[id]?.err ?? NO_ERROR,
  };

  for (const team of [0, 1] as const) {
    const humans = config.players.filter((p) => (state.wave ? state.wave.side : p.team) === team).slice(0, TEAM_SIZE);
    for (let seat = 0; seat < TEAM_SIZE; seat++) {
      const id = team * TEAM_SIZE + seat;
      const human = humans[seat];
      state.ships.push(newShip(id, team, human, human?.cls ?? BOT_CLASSES[seat]!, human?.name ?? botName(id)));
    }
  }
  for (const s of state.ships) launch(ctx, s, 0);
  ctx.events = [];

  // Two ping-pong InputCmd slots per ship so step() allocates zero command objects
  // while stepFlight/stepWeapons still see the previous tick's s.lastInput untouched.
  const shipCount = TEAM_SIZE * 2;
  const cmdA: InputCmd[] = Array.from({ length: shipCount }, () => ({ ...NEUTRAL }));
  const cmdB: InputCmd[] = Array.from({ length: shipCount }, () => ({ ...NEUTRAL }));
  const stepCmds: InputCmd[] = new Array(shipCount);

  function setPhase(phase: WorldState['phase'], seconds: number): void {
    state.phase = phase;
    state.timeLeft = seconds;
    ctx.events.push({ type: 'phase', phase });
  }

  function end(winner: Team | null): void {
    state.winner = winner;
    setPhase('ended', ENDED_SEC);
  }

  /** Speed 0 holds everyone in the hangar. */
  function launchAll(speed: number): void {
    brains().fill(null);
    for (const s of state.ships) launch(ctx, s, speed);
  }

  // What a mode decides is here: who respawns (below), when the battle ends and who won (stepPhase).
  const respawns = mode !== 'lastwing';

  function stepPhase(): void {
    state.timeLeft = Math.max(0, state.timeLeft - TICK_DT);
    if (state.phase === 'warmup' && state.timeLeft === 0) {
      setPhase('battle', mode === 'lastwing' ? LAST_WING.roundSec : config.durationSec);
      launchAll(LAUNCH_SPEED);
      if (mode === 'lastlight') launchWave(ctx, pilots);
      return;
    }
    if (state.phase === 'roundover' && state.timeLeft === 0) {
      state.round!.n++;
      state.projectiles.length = 0;
      setPhase('warmup', LAST_WING.relaunchSec);
      return launchAll(0);
    }
    if (state.phase !== 'battle') return;
    if (mode === 'lastwing') {
      const round = roundWinner(state);
      if (round === undefined) return;
      const match = endRound(state, round);
      return match === undefined ? setPhase('roundover', LAST_WING.pauseSec) : end(match);
    }
    if (mode === 'lastlight') {
      const won = stepWave(ctx, pilots);
      return won === undefined ? undefined : end(won);
    }
    const [a, b] = state.score;
    if (mode === 'fleet') {
      stepMomentum(ctx);
      const lost0 = !state.capitals[0]!.alive;
      const lost1 = !state.capitals[1]!.alive;
      if (lost0 || lost1) return end(lost0 && lost1 ? null : lost0 ? 1 : 0);
    } else if (Math.max(a, b) >= ctx.killLimit) {
      return end(a === b ? null : a > b ? 0 : 1);
    }
    if (state.timeLeft === 0) end(mode === 'fleet' ? clockWinner(state) : a === b ? null : a > b ? 0 : 1);
  }

  function collideShips(): void {
    const n = colN;
    const back = colBack;
    for (let i = 0; i < state.ships.length; i++) {
      const a = state.ships[i]!;
      if (!a.alive) continue;
      for (let j = i + 1; j < state.ships.length; j++) {
        const b = state.ships[j]!;
        if (!b.alive) continue;
        const d = dist(a.pos, b.pos);
        const gap = d - shipRadius(a) - shipRadius(b);
        if (gap >= 0) continue;
        n[0] = a.pos[0] - b.pos[0];
        n[1] = a.pos[1] - b.pos[1];
        n[2] = a.pos[2] - b.pos[2];
        if (d < 0.01) n[1] = 1;
        normalize(n);
        for (let k = 0; k < 3; k++) {
          a.pos[k]! -= (n[k]! * gap) / 2;
          b.pos[k]! += (n[k]! * gap) / 2;
          back[k] = -n[k]!;
        }
        const speed = Math.max(0, -((a.vel[0] - b.vel[0]) * n[0] + (a.vel[1] - b.vel[1]) * n[1] + (a.vel[2] - b.vel[2]) * n[2]));
        bounce(a, n, 0.2);
        bounce(b, back, 0.2);
        if (speed < 15) continue;
        const pos: Vec3 = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2];
        ctx.events.push({ type: 'scrape', shipId: a.id, pos, speed }, { type: 'scrape', shipId: b.id, pos: [...pos], speed });
        if (a.team === b.team) continue;
        const damage = Math.min(100, speed * 0.3);
        damageShip(ctx, a, damage, b.id, pos);
        damageShip(ctx, b, damage, a.id, pos);
      }
    }
  }

  function step(inputs: ReadonlyMap<number, InputCmd>): SimEvent[] {
    ctx.events = [];
    state.tick++;
    stepPhase();

    if (state.phase === 'warmup') {
      // Clamped in the hangar. Buttons still register, so a held one is not a fresh press at launch.
      for (let i = 0; i < state.ships.length; i++) {
        const s = state.ships[i]!;
        const given = s.pilotId !== null ? inputs.get(s.id) : undefined;
        if (given) {
          const slot = s.lastInput === cmdA[s.id] ? cmdB[s.id]! : cmdA[s.id]!;
          s.lastInput = cleanInto(given, slot);
        }
      }
      return ctx.events;
    }

    const minds = brains();
    // Bots decide from the same picture before anyone moves.
    for (let i = 0; i < state.ships.length; i++) {
      const s = state.ships[i]!;
      const slot = s.lastInput === cmdA[s.id] ? cmdB[s.id]! : cmdA[s.id]!;
      let cmd: InputCmd | undefined;
      if (s.pilotId === null) {
        if (state.wave) ctx.skill = waveSkill(state.wave, s.team, skill);
        if (s.alive) cmd = thinkBot(ctx, s, (minds[s.id] ??= newBrain(ctx, s)), slot);
      } else {
        const given = inputs.get(s.id);
        if (given) cmd = cleanInto(given, slot);
      }
      stepCmds[s.id] = cmd ?? s.lastInput ?? cleanInto(NEUTRAL, slot);
    }

    for (let i = 0; i < state.ships.length; i++) {
      const s = state.ships[i]!;
      const cmd = stepCmds[s.id]!;
      if (!s.alive) {
        s.lastInput = cmd;
        s.respawnIn = Math.max(0, s.respawnIn - TICK_DT);
        if (respawns && s.respawnIn === 0 && state.phase === 'battle' && (!state.wave || mayReturn(state, s))) {
          minds[s.id] = null;
          if (state.wave && s.team !== state.wave.side) launchEnemy(ctx, s, pilots);
          else launch(ctx, s, LAUNCH_SPEED);
        }
        continue;
      }
      if (stepFlight(s, cmd, aimAssist(ctx, s, cmd))) {
        breakLocks(ctx, s);
        ctx.events.push({ type: 'evade', shipId: s.id, dir: cmd.evade as -1 | 1 });
      }
      const hit = Math.max(collideHardpoints(state.capitals, s), collideTerrain(s));
      if (hit > 12) {
        ctx.events.push({ type: 'scrape', shipId: s.id, pos: [...s.pos], speed: hit });
        damageShip(ctx, s, (hit - 12) * 1.15, s.id, s.pos);
      }
      if (s.alive) stepWeapons(ctx, s, cmd);
      s.lastInput = cmd;
    }
    collideShips();
    if (state.phase === 'battle') stepTurrets(ctx);
    stepProjectiles(ctx);
    return ctx.events;
  }

  return {
    get state() {
      return state;
    },
    step,
    shipIdForPilot: (pilotId) => state.ships.find((s) => s.pilotId === pilotId)?.id ?? null,
    setPilot(shipId, pilot) {
      const s = state.ships[shipId];
      if (!s) return;
      s.pilotId = pilot?.pilotId ?? null;
      s.name = pilot?.name ?? botName(shipId);
      if (pilot && pilot.cls !== s.cls) s.nextCls = pilot.cls;
      else delete s.nextCls;
      brains()[shipId] = null;
    },
    snapshot: () => copy(state),
    restore(next) {
      state = copy(next);
      ctx.state = state;
      if (state.rng === undefined) state.rng = Math.imul(seed ^ state.tick, 0x85ebca6b) >>> 0;
      state.nextProjectileId ??= state.projectiles.reduce((m, p) => Math.max(m, p.id - 999), 0) % 60000;
    },
  };
}

function newShip(id: number, team: Team, pilot: PlayerSlot | undefined, cls: ShipClassId, name: string): ShipState {
  return {
    id,
    pilotId: pilot?.pilotId ?? null,
    name,
    team,
    cls,
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    vel: [0, 0, 0],
    throttle: 0,
    boosting: false,
    hull: 0,
    hullMax: 0,
    shield: 0,
    shieldMax: 0,
    energy: 1,
    heat: 0,
    missiles: 0,
    lockTargetId: -1,
    lockProgress: 0,
    alive: true,
    respawnIn: 0,
    kills: 0,
    deaths: 0,
  };
}
