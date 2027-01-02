import { TICK_DT } from '../shared/constants';
import { damageTaken } from '../shared/map';
import type { CapitalState, MomentumState, Team, WorldState } from '../shared/types';
import type { Ctx } from './world';

// The rules of Fleet Assault. Kills push one bar. The side that fills its end
// attacks: only then can the other flagship be hurt. What is broken stays broken.

export const MOMENTUM = {
  /** Share of the way from the middle to an end that one kill is worth. */
  kill: 0.34,
  /** Seconds a full attack lasts when no defender scores. */
  attackSec: 90,
  /** Share of the attack a defender's kill takes. */
  defendKill: 0.04,
  /** The reactor opens below this share of the hull, once the generators are down. */
  reactorHull: 0.7,
  /** An attack that opens the reactor has at least this much left, so there is time for the run. */
  finaleLeft: 0.8,
  /** Where the bar stands after an attack, toward the side that held out. */
  rebound: 0.3,
} as const;

export const newMomentum = (): MomentumState => ({ bar: 0, attacker: null, strength: 0, finale: false });

/** The side whose enemy flagship can be hurt now, if any. In Last Light that is always the side of the waves. */
export const attackerOf = (state: WorldState): Team | null => (state.wave ? (state.wave.side === 0 ? 1 : 0) : (state.momentum?.attacker ?? null));

/** Is this flagship under attack right now? At any other time nothing harms it. */
export const underAttack = (state: WorldState, cap: CapitalState): boolean => {
  const attacker = attackerOf(state);
  return cap.alive && attacker !== null && attacker !== cap.team;
};

/** A kill that counts for `side`. */
export function momentumKill(state: WorldState, side: Team): void {
  const m = state.momentum;
  if (!m) return;
  if (m.attacker === null) m.bar = Math.max(-1, Math.min(1, m.bar + (side === 0 ? MOMENTUM.kill : -MOMENTUM.kill)));
  else if (side !== m.attacker) m.strength = Math.max(0, m.strength - MOMENTUM.defendKill);
}

/** Once per tick of the battle. */
export function stepMomentum(ctx: Ctx): void {
  const { state } = ctx;
  const m = (state.momentum ??= newMomentum());
  if (m.attacker === null) {
    if (Math.abs(m.bar) < 1 - 1e-6) return;
    m.attacker = m.bar > 0 ? 0 : 1;
    m.strength = 1;
    ctx.events.push({ type: 'momentum', attacker: m.attacker, finale: false });
  }
  const cap = state.capitals[m.attacker === 0 ? 1 : 0]!;
  m.strength = Math.max(0, m.strength - TICK_DT / MOMENTUM.attackSec);
  if (m.strength === 0) {
    m.bar = m.attacker === 0 ? -MOMENTUM.rebound : MOMENTUM.rebound;
    m.attacker = null;
    m.finale = false;
    ctx.events.push({ type: 'momentum', attacker: null, finale: false });
  } else if (!m.finale && cap.alive && !cap.shielded && cap.hull <= cap.hullMax * MOMENTUM.reactorHull) {
    m.finale = true;
    m.strength = Math.max(m.strength, MOMENTUM.finaleLeft);
    ctx.events.push({ type: 'momentum', attacker: m.attacker, finale: true });
  }
}

/** Who wins when the clock runs out: more damage to the other flagship, then the higher score. */
export function clockWinner(state: WorldState): Team | null {
  const lead = damageTaken(state.capitals[1]!) - damageTaken(state.capitals[0]!) || state.score[0] - state.score[1];
  return lead === 0 ? null : lead > 0 ? 0 : 1;
}
