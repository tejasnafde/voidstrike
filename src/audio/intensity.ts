// How hot the fight around the local ship is, 0..1. The score follows this.

import type { FrameResult, Vec3 } from '../shared/types';

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export class IntensityMeter {
  /** Smoothed value. */
  value = 0;
  /** Heat from hits, shots and explosions, which fades in a few seconds. */
  private action = 0;

  step(frame: FrameResult, localShipId: number | null, dt: number): number {
    const { state, events } = frame;
    const me = state.ships.find((s) => s.id === localShipId);
    let target = 0;
    this.action *= Math.exp(-dt / 5);
    if (state.phase === 'battle' && me) {
      for (const e of events) {
        if (e.type === 'hit' && e.targetId === me.id) this.action += 0.07;
        else if (e.type === 'hit' && e.byId === me.id) this.action += 0.035;
        else if (e.type === 'fire' && e.ownerId === me.id) this.action += 0.007;
        else if (e.type === 'kill' && (e.killerId === me.id || e.victimId === me.id)) this.action += 0.25;
        else if (e.type === 'explode' && dist(e.pos, me.pos) < 1200) this.action += e.what === 'missile' ? 0.05 : 0.15;
        else if (e.type === 'explode' && e.what !== 'missile') this.action += e.what === 'capital' ? 1 : 0.04;
      }
      this.action = Math.min(1, this.action);
      let near = 0;
      for (const s of state.ships) {
        if (!s.alive || s.team === me.team) continue;
        near += Math.max(0, 1 - dist(s.pos, me.pos) / 1800) * 0.3;
      }
      const hunted = state.projectiles.some((p) => p.kind === 'missile' && p.targetId === me.id) ? 0.2 : 0;
      const hurt = me.alive ? 0.18 * (1 - me.hull / Math.max(1, me.hullMax)) : 0;
      // The last minute never goes quiet.
      const finale = state.timeLeft < 60 ? 0.28 : 0;
      target = Math.min(1, 0.1 + Math.min(0.45, near) + 0.42 * this.action + hunted + hurt + finale);
      if (!me.alive) target = Math.min(target, 0.4);
    }
    // Quick to rise, slow to fall: one quiet second must not switch the music off.
    const tau = target > this.value ? 1.1 : 7;
    this.value += (target - this.value) * (1 - Math.exp(-dt / tau));
    return this.value;
  }
}
