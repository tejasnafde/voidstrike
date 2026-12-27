/**
 * The frame time to hold, in ms: the display's own, or the player's frame limit if that is
 * slower. Nothing reports a display's rate, so it is the fastest pace seen so far. It starts
 * at 60 Hz: a slower machine is then helped from the start, a faster display found at once.
 */
export class Pace {
  private fastest = 1000 / 60;
  /** Running mean of the frame time, about a third of a second long at any rate. */
  average = this.fastest;

  add(dt: number): void {
    // One stall counts for little, but a machine that is always this slow must still be helped.
    this.average += (Math.min(dt, 0.06) * 1000 - this.average) * (1 - Math.exp(-3 * dt));
    this.fastest = Math.max(4, Math.min(this.fastest, this.average));
  }

  /** fpsCap: 0 or missing for none. */
  budget(fpsCap: number | undefined): number {
    return Math.max(this.fastest, fpsCap ? 1000 / fpsCap : 0);
  }

  /** The window may be on another display now. */
  forget(): void {
    this.fastest = this.average = 1000 / 60;
  }
}
