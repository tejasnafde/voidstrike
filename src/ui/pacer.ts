// Fixed-cadence frame pacer for high-refresh displays (120/144/180/240 Hz).
// Skips early rAF callbacks without drifting and without dropping frames on 60 Hz displays.

export type FpsCap = 60 | 120 | 0;

export function normalizeFpsCap(v: unknown): FpsCap {
  return v === 120 || v === 0 ? v : 60;
}

export interface FramePacer {
  setCap(cap: FpsCap): void;
  /** Returns true if this rAF timestamp should render/simulate a frame, false to skip. */
  shouldRun(nowMs: number): boolean;
}

export function createFramePacer(initialCap: FpsCap = 60): FramePacer {
  let cap: FpsCap = normalizeFpsCap(initialCap);
  let nextAt = 0;

  return {
    setCap(next: FpsCap): void {
      const clean = normalizeFpsCap(next);
      if (clean === cap) return;
      cap = clean;
      nextAt = 0;
    },
    shouldRun(nowMs: number): boolean {
      if (cap === 0) return true;
      const step = 1000 / cap;
      // Small slack prevents jittery 60 Hz / 120 Hz vblanks (e.g. 16.3 ms) from skipping a frame,
      // while staying well below a 180 Hz (5.56 ms) or 240 Hz (4.17 ms) vblank period.
      const slack = Math.min(1.5, step * 0.1);
      if (nextAt === 0) {
        nextAt = nowMs + step;
        return true;
      }
      if (nowMs + slack < nextAt) return false;
      // Advance on the fixed cadence so 144 Hz / 180 Hz do not drift; re-anchor after long stalls.
      if (nowMs - nextAt > step * 2) nextAt = nowMs + step;
      else nextAt += step;
      return true;
    },
  };
}
