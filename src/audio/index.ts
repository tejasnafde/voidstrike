import { getSettings, onSettingsChange } from '../shared/settings';
import type { FrameResult, GameAudio, Phase } from '../shared/types';
import { fillBank } from './bank';
import { CueTracker } from './cues';
import { Engine, engineParams } from './engine';
import { renderInstrument, RENDER_ORDER, type SampleSet } from './instruments';
import { IntensityMeter } from './intensity';
import { Mixer, ROOM, type Bank } from './mixer';
import { HALL, MusicPlayer } from './player';
import { canRender } from './render';
import type { Instrument } from './score';
import type { Listener } from './space';
import { prepareImpulse, prepareNoise } from './synth';

/** Seconds without update() after which the game counts as being in menus. */
const MATCH_TIMEOUT = 0.6;
/**
 * What every buffer is made at, and nearly every output runs at. The browser converts for the
 * others: at their own rate the rooms and the engine's noise would be made again, in mid-game.
 */
const RATE = 48000;

export function createAudio(): GameAudio {
  const bank: Bank = new Map();
  const samples: SampleSet = new Map();
  let cues = new CueTracker();
  let meter = new IntensityMeter();
  let ctx: AudioContext | null = null;
  let mixer: Mixer | null = null;
  let engine: Engine | null = null;
  let music: MusicPlayer | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let master = getSettings().masterVolume;
  let sinceUpdate = Infinity;
  let lastTick = 0;
  let phase: Phase | null = null;
  let localId: number | null = null;
  /** Where you last were, so the world keeps sounding from there while you wait to respawn. */
  let listener: Listener | null = null;
  let disposed = false;

  async function render(): Promise<void> {
    const add = async (inst: Instrument): Promise<void> => {
      if (!disposed) samples.set(inst, await renderInstrument(inst));
    };
    // The menu is heard first, so its bed comes before everything else.
    const [pad, drone, ...others] = RENDER_ORDER;
    await Promise.all([add(pad), add(drone), prepareImpulse(RATE, ...HALL), prepareImpulse(RATE, ...ROOM)]);
    const band = async (): Promise<void> => {
      for (const inst of others) await add(inst);
    };
    // The engine's noise, or the first launch would stop to make it.
    await Promise.all([fillBank(bank, () => disposed), band(), prepareNoise('pink', RATE), prepareNoise('brown', RATE)]);
  }
  // Rendering needs no user gesture, so it starts now and is done by the time someone plays.
  if (canRender()) void render().catch((e: unknown) => console.warn('Audio could not be prepared; the game goes on without some sounds.', e));

  const applyVolumes = (): void => {
    const s = getSettings();
    mixer?.setVolumes(master, s.sfxVolume, s.musicVolume);
  };
  const offSettings = onSettingsChange((s) => {
    master = s.masterVolume;
    applyVolumes();
  });

  /** The music runs on its own timer, so menus need no update() call. */
  function tick(): void {
    if (!ctx || !music) return;
    // The opening chord needs its pad and floor; starting without them would be silence.
    const ready = samples.has('pad') && samples.has('drone');
    const now = ctx.currentTime;
    sinceUpdate += now - lastTick;
    lastTick = now;
    if (sinceUpdate > MATCH_TIMEOUT) {
      if (phase !== null) {
        // The match is over and gone: the next one starts clean.
        phase = null;
        listener = null;
        localId = null;
        cues = new CueTracker();
        meter = new IntensityMeter();
      }
      engine?.stop();
      engine = null;
      if (ready && music.theme === null) music.play('menu');
      else if (music.theme === 'battle') music.play('menu');
    }
    // Far enough ahead to play on while the game holds the thread for 0.4 s.
    // Timers of a hidden window fire about once a second, so it writes further ahead.
    music.schedule(now + (typeof document !== 'undefined' && document.hidden ? 1.6 : 0.5));
  }

  function resume(): void {
    // Rejected without a user gesture; the next click calls again.
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
  }

  function unlock(): void {
    if (disposed) return;
    if (!ctx) {
      if (typeof AudioContext !== 'function' || !canRender()) return;
      try {
        // Balanced: a few ms later than the shortest delay, which breaks up on a busy processor.
      ctx = new AudioContext({ latencyHint: 'balanced', sampleRate: RATE });
      } catch (e) {
        console.warn('No audio output is available.', e);
        return;
      }
      mixer = new Mixer(ctx, bank);
      music = new MusicPlayer(ctx, mixer.music, samples);
      applyVolumes();
      timer = setInterval(tick, 100);
    }
    resume();
  }

  function matchMusic(frame: FrameResult): void {
    const next = frame.state.phase;
    if (!music || next === phase) return;
    phase = next;
    if (next !== 'ended') music.play('battle');
    else {
      const team = frame.state.ships.find((s) => s.id === localId)?.team;
      // A spectator hears the winner's side of it.
      const lost = frame.state.winner === null || (team !== undefined && team !== frame.state.winner);
      music.play(lost ? 'defeat' : 'victory', undefined, 0.6);
    }
  }

  return {
    unlock,
    update(frame, localShipId, dtSec) {
      sinceUpdate = 0;
      localId = localShipId;
      const me = frame.state.ships.find((s) => s.id === localShipId);
      if (me) listener = { pos: [...me.pos], rot: [...me.rot] };
      // These track the match even while locked, so unlocking late does not replay the past.
      const list = cues.step(frame, localShipId, dtSec);
      const heat = meter.step(frame, localShipId, dtSec);
      if (!ctx || !mixer || !music || ctx.state !== 'running') return;
      music.intensity = heat;
      matchMusic(frame);
      list.sort((a, b) => b.priority - a.priority);
      for (const cue of list) mixer.play(cue, listener);
      if (me) {
        engine ??= new Engine(ctx, mixer.engine);
        engine.set(engineParams(me));
      } else {
        engine?.stop();
        engine = null;
      }
    },
    uiClick() {
      unlock();
      mixer?.play({ sound: 'uiClick', gain: 0.7, rate: 1, priority: 9 }, null, undefined, mixer.ui);
    },
    setVolume(value) {
      master = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : master;
      applyVolumes();
    },
    dispose() {
      disposed = true;
      offSettings();
      if (timer) clearInterval(timer);
      engine?.stop();
      engine = null;
      music?.play(null);
      void ctx?.close();
      ctx = null;
      mixer = null;
      music = null;
    },
  };
}
