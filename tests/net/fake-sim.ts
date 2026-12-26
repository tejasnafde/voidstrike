import { TEAM_SIZE, TICK_DT } from '../../src/shared/constants';
import type { InputCmd, MatchConfig, ShipState, Sim, SimEvent, Team, WorldState } from '../../src/shared/types';

const SHOT_SPEED = 1150;
const SHOT_LIFE = 1.2;

/**
 * Small deterministic Sim for net tests: ships yaw and fly, lasers go straight,
 * missiles curve, and every SCORE_EVERY ticks a ship dies and team 0 scores.
 */
export const SCORE_EVERY = 90;

export function createFakeSim(config: MatchConfig): Sim {
  const ship = (id: number): ShipState => {
    const team: Team = id < TEAM_SIZE ? 0 : 1;
    const human = config.players.filter((p) => p.team === team)[id % TEAM_SIZE];
    return {
      id,
      pilotId: human?.pilotId ?? null,
      name: human?.name ?? `Bot ${id}`,
      team,
      cls: human?.cls ?? 'fighter',
      pos: [id * 120 - 500, 0, team ? 900 : -900],
      rot: [0, 0, 0, 1],
      vel: [0, 0, -100],
      throttle: 0.5,
      boosting: false,
      hull: 100,
      hullMax: 100,
      shield: 80,
      shieldMax: 80,
      energy: 1,
      heat: 0,
      missiles: 4,
      lockTargetId: -1,
      lockProgress: 0,
      alive: true,
      respawnIn: 0,
      kills: 0,
      deaths: 0,
      angVel: [0, 0, 0],
      fireCooldown: 0,
    };
  };
  let state: WorldState = {
    tick: 0,
    phase: 'battle',
    timeLeft: config.durationSec,
    score: [0, 0],
    winner: null,
    ships: Array.from({ length: TEAM_SIZE * 2 }, (_, id) => ship(id)),
    projectiles: [],
    capitals: ([0, 1] as const).map((team) => ({
      id: 100 + team * 100,
      team,
      pos: [0, 0, team ? 2100 : -2100],
      rot: [0, 0, 0, 1],
      hull: 12000,
      hullMax: 12000,
      shielded: true,
      alive: true,
      hardpoints: Array.from({ length: 15 }, (_, n) => ({
        id: 101 + team * 100 + n,
        kind: 'turret' as const,
        localPos: [n, 0, 0] as [number, number, number],
        hp: 160,
        hpMax: 160,
        alive: true,
      })),
    })),
    nextProjectileId: 0,
  };

  const botInput = (id: number): InputCmd => ({
    seq: 0,
    pitch: 0,
    yaw: Math.sin(state.tick / 40 + id),
    roll: 0,
    throttle: 0.7,
    boost: false,
    brake: false,
    firePrimary: (state.tick + id * 7) % 60 < 30,
    fireSecondary: state.tick % 240 === id * 5,
    evade: 0,
    cycleTarget: false,
  });

  function step(inputs: ReadonlyMap<number, InputCmd>): SimEvent[] {
    const events: SimEvent[] = [];
    state.tick++;
    state.timeLeft = Math.max(0, state.timeLeft - TICK_DT);
    if (state.phase === 'battle' && state.timeLeft === 0) {
      state.phase = 'ended';
      events.push({ type: 'phase', phase: 'ended' });
    }
    for (const s of state.ships) {
      const cmd = s.pilotId === null ? botInput(s.id) : (inputs.get(s.id) ?? s.lastInput);
      if (!cmd) continue;
      const av = (s.angVel ??= [0, 0, 0]);
      av[1] += (-cmd.yaw * 1.5 - av[1]) * 0.12;
      const [, y, , w] = s.rot;
      const h = (av[1] * TICK_DT) / 2;
      const l = Math.hypot(y + w * h, w - y * h);
      s.rot = [0, (y + w * h) / l, 0, (w - y * h) / l];
      const speed = 60 + cmd.throttle * 130;
      const fx = -2 * s.rot[3] * s.rot[1];
      const fz = -(1 - 2 * s.rot[1] * s.rot[1]);
      s.vel = [fx * speed, 0, fz * speed];
      for (let k = 0; k < 3; k++) s.pos[k]! += s.vel[k]! * TICK_DT;
      s.throttle = cmd.throttle;
      if (cmd.evade !== 0 && (s.lastInput?.evade ?? 0) === 0) events.push({ type: 'evade', shipId: s.id, dir: cmd.evade });
      s.fireCooldown = Math.max(0, (s.fireCooldown ?? 0) - TICK_DT);
      const shoot = (kind: 'laser' | 'missile', v: number, life: number): void => {
        const id = 1000 + state.nextProjectileId!;
        state.nextProjectileId = (state.nextProjectileId! + 1) % 60000;
        state.projectiles.push({ id, kind, ownerId: s.id, team: s.team, pos: [...s.pos], vel: [fx * v, 0, fz * v], targetId: kind === 'missile' ? 3 : -1, life, damage: 9, capitalDamage: 1 });
        events.push({ type: 'fire', ownerId: s.id, kind, pos: [...s.pos], dir: [fx, 0, fz], team: s.team });
      };
      if (cmd.firePrimary && s.fireCooldown === 0) {
        shoot('laser', SHOT_SPEED, SHOT_LIFE);
        s.fireCooldown = 0.13;
      }
      if (cmd.fireSecondary && !s.lastInput?.fireSecondary) shoot('missile', 430, 3);
      s.lastInput = cmd;
    }
    for (const p of state.projectiles) {
      if (p.kind === 'missile') p.vel = [p.vel[0] + 2, p.vel[1] + 1, p.vel[2]];
      for (let k = 0; k < 3; k++) p.pos[k]! += p.vel[k]! * TICK_DT;
      p.life! -= TICK_DT;
    }
    state.projectiles = state.projectiles.filter((p) => p.life! > 0);
    if (state.tick % SCORE_EVERY === 0) {
      const victim = 5 + ((state.tick / SCORE_EVERY) % 5);
      state.score[0]++;
      state.ships[0]!.kills++;
      state.ships[victim]!.deaths++;
      events.push({ type: 'kill', killerId: 0, victimId: victim }, { type: 'explode', what: 'ship', id: victim, pos: [...state.ships[victim]!.pos], team: 1 });
    }
    return events;
  }

  return {
    get state() {
      return state;
    },
    step,
    shipIdForPilot: (pilotId) => state.ships.find((s) => s.pilotId === pilotId)?.id ?? null,
    setPilot(shipId, pilot) {
      const s = state.ships[shipId]!;
      s.pilotId = pilot?.pilotId ?? null;
      s.name = pilot?.name ?? `Bot ${shipId}`;
    },
    snapshot: () => structuredClone(state),
    restore(next) {
      state = structuredClone(next);
      state.nextProjectileId ??= state.projectiles.reduce((m, p) => Math.max(m, p.id - 999), 0);
    },
  };
}
