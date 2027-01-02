import type { WorldState } from './types';

/** The wreck is shown this long before the view goes to a teammate. */
const WRECK_SEC = 2.5;

/**
 * Whom a dead pilot watches who does not launch again soon (Last Wing, or Last Light with no lives left): a living teammate, and
 * the target button goes on to the next one. Null: watch the own ship.
 */
export class Watcher {
  private id = -1;
  private deadFor = 0;
  private held = false;

  update(state: WorldState, localShipId: number | null, cycle: boolean, dtSec: number): number | null {
    const pressed = cycle && !this.held;
    this.held = cycle;
    const me = localShipId === null ? undefined : state.ships[localShipId];
    const out = state.round || state.wave?.lives === 0;
    if (!out || !me || me.alive) {
      this.id = -1;
      this.deadFor = 0;
      return null;
    }
    this.deadFor += dtSec;
    // A press does not have to wait for the wreck.
    if (this.id < 0 && this.deadFor < WRECK_SEC && !pressed) return null;
    if (this.id < 0 || pressed || !state.ships[this.id]?.alive) {
      const wing = state.ships.filter((s) => s.team === me.team && s.alive);
      this.id = (wing.find((s) => s.id > this.id) ?? wing[0])?.id ?? -1;
    }
    return this.id < 0 ? null : this.id;
  }
}
