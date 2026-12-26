// The voice cap: which sounds play when too many ask at once. Pure bookkeeping.

export interface Voice {
  id: number;
  /** Importance times loudness; the quietest unimportant voice goes first. */
  weight: number;
  endsAt: number;
}

export class VoicePool {
  private voices: Voice[] = [];
  private nextId = 1;
  constructor(readonly cap: number) {}

  /** Asks for a voice. Returns null when everything playing matters more. */
  request(now: number, duration: number, weight: number): { id: number; steal: number | null } | null {
    this.voices = this.voices.filter((v) => v.endsAt > now);
    let steal: number | null = null;
    if (this.voices.length >= this.cap) {
      // An old voice is mostly tail by now, so it counts for less.
      const value = (v: Voice): number => v.weight * Math.min(1, 0.25 + (v.endsAt - now) / 2);
      const weakest = this.voices.reduce((a, b) => (value(b) < value(a) ? b : a));
      if (value(weakest) >= weight) return null;
      steal = weakest.id;
      this.voices = this.voices.filter((v) => v !== weakest);
    }
    const id = this.nextId++;
    this.voices.push({ id, weight, endsAt: now + duration });
    return { id, steal };
  }

  get active(): number {
    return this.voices.length;
  }
}
