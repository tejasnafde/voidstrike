// Fixed-cadence frame pacer for high-refresh displays (60/120/144/180/240 Hz).
// Skips early rAF callbacks by accumulated cadence without drift and without setTimeout.

export type FpsCap = 0 | 60 | 120 | 144 | 240;

export function normalizeFpsCap(v: unknown): FpsCap {
  return v === 60 || v === 120 || v === 144 || v === 240 ? v : 0;
}

export interface FramePacer {
  setCap(cap: FpsCap): void;
  /** Returns true if this rAF timestamp should render/simulate a frame, false to skip. */
  shouldRun(nowMs: number): boolean;
}

export function createFramePacer(initialCap: FpsCap = 0): FramePacer {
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
      // Small slack prevents jittery vblanks matching the cap (e.g. 16.3 ms at 60 Hz) from skipping,
      // while staying well below the next higher refresh step.
      const slack = Math.min(1.5, step * 0.1);
      if (nextAt === 0) {
        nextAt = nowMs + step;
        return true;
      }
      if (nowMs + slack < nextAt) return false;
      // Advance on the fixed cadence so 144/180/240 Hz displays do not drift; re-anchor after stalls.
      if (nowMs - nextAt > step * 2) nextAt = nowMs + step;
      else nextAt += step;
      return true;
    },
  };
}
