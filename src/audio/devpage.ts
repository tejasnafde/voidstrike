// The soundboard behind dev/audio.html, and the offline checks a script can call
// through window.audioCheck.

import type { ShipClassId, Vec3 } from '../shared/types';
import { BALANCE, largestStep, levels, measure, spectrogram, type Metrics } from './analysis';
import { fillBank, renderSfx } from './bank';
import { renderMusic, STATES, VOLUMES, type StateId, type Step } from './check';
import { CueTracker, type Cue } from './cues';
import { Engine, engineParams, type EngineParams } from './engine';
import { RENDER_ORDER, renderInstrument, type SampleSet } from './instruments';
import { IntensityMeter } from './intensity';
import { Mixer, type Bank } from './mixer';
import { MusicPlayer } from './player';
import { FORM_BARS, type Instrument, type Theme } from './score';
import { SFX, SFX_IDS, type SfxGroup, type SfxId } from './sfx';
import { Skirmish, SKIRMISH_SECONDS } from './skirmish';
import type { Listener } from './space';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const bank: Bank = new Map();
const samples: SampleSet = new Map();

let ctx: AudioContext | null = null;
let mixer: Mixer | null = null;
let music: MusicPlayer | null = null;
let engine: Engine | null = null;
let scope: AnalyserNode | null = null;

const HERE: Listener = { pos: [0, 0, 0], rot: [0, 0, 0, 1] };
const RADAR_REACH = 1500;
/** Where the next placed sound comes from; null is your own cockpit. */
let spot: Vec3 | null = null;
let theme: Theme | null = null;
/** The scripted dogfight. It drives the music, or only plays its effects over the state you picked. */
let fight: { sim: Skirmish; cues: CueTracker; meter: IntensityMeter; drives: boolean } | null = null;
const flight: EngineParams = { throttle: 0.5, speed: 0.5, boost: false, strain: 0, damage: 0, running: false, cls: 'fighter' };

const slider = (id: string): number => Number($<HTMLInputElement>(id).value) / 100;

function start(): void {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    mixer = new Mixer(ctx, bank);
    music = new MusicPlayer(ctx, mixer.music, samples);
    scope = ctx.createAnalyser();
    scope.fftSize = 4096;
    scope.smoothingTimeConstant = 0.75;
    mixer.output.connect(scope);
    volumes();
    $('gate').hidden = true;
  }
  void ctx.resume();
}

function volumes(): void {
  mixer?.setVolumes(slider('vol-master'), slider('vol-sfx'), slider('vol-music'));
}

function playSfx(id: SfxId): void {
  start();
  const cue: Cue = { sound: id, gain: 0.8, rate: 1, priority: 9 };
  if (spot) Object.assign(cue, { pos: spot, reach: SFX[id].group === 'Explosions' ? 480 : 200 });
  mixer!.play(cue, HERE);
}

function setTheme(next: Theme | null): void {
  start();
  theme = next;
  music!.play(next, undefined, 0.8);
  mark();
}

/** Shows which state the music is in: the slider can move it from one combat level to another. */
function mark(): void {
  const heat = slider('intensity');
  let state: string = theme ?? 'stop';
  if (theme === 'battle') state = heat < LEVELS_FROM.low ? 'cruise' : heat < LEVELS_FROM.medium ? 'low' : heat < LEVELS_FROM.high ? 'medium' : 'high';
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-state]')) b.setAttribute('aria-pressed', String(b.dataset.state === state && state !== 'stop'));
}

/** Halfway between the intensities the buttons stand for. */
const LEVELS_FROM = {
  low: (STATES.cruise.intensity + STATES.low.intensity) / 2,
  medium: (STATES.low.intensity + STATES.medium.intensity) / 2,
  high: (STATES.medium.intensity + STATES.high.intensity) / 2,
};

function pick(state: string): void {
  if (fight?.drives) endFight();
  if (state === 'stop') return setTheme(null);
  const known = STATES[state as StateId] as (typeof STATES)[StateId] | undefined;
  if (known) $<HTMLInputElement>('intensity').value = String(known.intensity * 100);
  setTheme(known ? known.theme : (state as Theme));
}

function drawWave(canvas: HTMLCanvasElement, buffer: AudioBuffer): void {
  const g = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const data = buffer.getChannelData(0);
  g.clearRect(0, 0, width, height);
  g.fillStyle = getComputedStyle(canvas).color;
  const per = data.length / width;
  for (let x = 0; x < width; x++) {
    let hi = 0;
    for (let i = Math.floor(x * per); i < (x + 1) * per; i += 4) hi = Math.max(hi, Math.abs(data[i] ?? 0));
    const h = Math.max(1, hi ** 0.7 * height);
    g.fillRect(x, (height - h) / 2, 1, h);
  }
}

function buildBoard(): void {
  const board = $('board');
  const groups = [...new Set(SFX_IDS.map((id) => SFX[id].group))] as SfxGroup[];
  for (const name of groups) {
    const section = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = name;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const id of SFX_IDS.filter((s) => SFX[s].group === name)) {
      const b = document.createElement('button');
      b.className = 'pad';
      b.dataset.sfx = id;
      const label = document.createElement('span');
      label.textContent = SFX[id].label;
      const wave = document.createElement('canvas');
      wave.width = 260;
      wave.height = 44;
      b.append(label, wave);
      b.addEventListener('click', () => playSfx(id));
      grid.append(b);
    }
    section.append(h, grid);
    board.append(section);
  }
}

function drawRadar(): void {
  const c = $<HTMLCanvasElement>('radar');
  const g = c.getContext('2d')!;
  const r = c.width / 2;
  g.clearRect(0, 0, c.width, c.height);
  g.strokeStyle = '#3a4149';
  g.lineWidth = 2;
  for (const k of [1 / 3, 2 / 3, 1]) {
    g.beginPath();
    g.arc(r, r, (r - 4) * k, 0, 7);
    g.stroke();
  }
  // Your ship, nose up the page.
  g.fillStyle = '#e8e4da';
  g.beginPath();
  g.moveTo(r, r - 14);
  g.lineTo(r + 9, r + 10);
  g.lineTo(r - 9, r + 10);
  g.fill();
  if (spot) {
    g.fillStyle = '#ffb000';
    g.beginPath();
    g.arc(r + (spot[0] / RADAR_REACH) * r, r + (spot[2] / RADAR_REACH) * r, 9, 0, 7);
    g.fill();
  }
  $('place').textContent = spot ? `${Math.round(Math.hypot(...spot))} m away` : 'In your cockpit';
}

const TIER_NAMES = ['cruise', 'combat low', 'combat medium', 'combat high'];

function status(): string {
  if (!theme || !music?.theme) return 'Music is off';
  const bar = `bar ${((music.bar - 1 + FORM_BARS) % FORM_BARS) + 1} of ${FORM_BARS}`;
  if (music.theme === 'victory') return 'Victory, then the menu music';
  if (music.theme === 'defeat') return 'Defeat, then the menu music';
  return music.theme === 'menu' ? `Playing menu, ${bar}` : `Playing ${TIER_NAMES[music.tier]}, ${bar}`;
}

function drawScope(): void {
  if (!scope || !ctx) return;
  const c = $<HTMLCanvasElement>('scope');
  const g = c.getContext('2d')!;
  const bins = new Uint8Array(scope.frequencyBinCount);
  scope.getByteFrequencyData(bins);
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#ffb000';
  const n = 64;
  for (let i = 0; i < n; i++) {
    const f = 25 * 640 ** (i / n);
    const next = 25 * 640 ** ((i + 1) / n);
    const from = Math.floor((f / ctx.sampleRate) * scope.fftSize);
    const to = Math.max(from + 1, Math.ceil((next / ctx.sampleRate) * scope.fftSize));
    let v = 0;
    for (let k = from; k < to; k++) v = Math.max(v, bins[k] ?? 0);
    const h = (v / 255) * c.height;
    g.fillRect((i * c.width) / n, c.height - h, c.width / n - 2, h);
  }
}

let last = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (ctx && mixer && music) {
    if (fight) {
      const f = fight.sim.step(dt || 1 / 60);
      const me = f.state.ships[0]!;
      for (const cue of fight.cues.step(f, 0, dt)) mixer.play(cue, { pos: me.pos, rot: me.rot });
      (engine ??= new Engine(ctx, mixer.engine)).set(engineParams(me));
      const heat = fight.meter.step(f, 0, dt);
      if (fight.drives) {
        $<HTMLInputElement>('intensity').value = String(heat * 100);
        $('fight').textContent = `Stop the dogfight (${Math.ceil(SKIRMISH_SECONDS - fight.sim.time)} s)`;
      }
      music.intensity = slider('intensity');
      if (fight.sim.time >= SKIRMISH_SECONDS) {
        if (fight.drives) stopFight();
        else startFight(false);
      }
    } else {
      music.intensity = slider('intensity');
      if (flight.running || engine) {
        // Speed lags behind the throttle, as in the game.
        const want = flight.boost ? 1.8 : 0.35 + 0.65 * flight.throttle;
        flight.speed += (want - flight.speed) * Math.min(1, dt * 1.2);
        (engine ??= new Engine(ctx, mixer.engine)).set(flight);
      }
    }
    music.schedule(ctx.currentTime + 0.35);
    drawScope();
    $('voices').textContent = `Sounds playing: ${mixer.voices}`;
  }
  $('now').textContent = status();
  if (theme === 'battle') mark();
  $('intensity-out').textContent = `${Math.round(Number($<HTMLInputElement>('intensity').value))}%`;
  requestAnimationFrame(frame);
}

function startFight(drives: boolean): void {
  start();
  fight = { sim: new Skirmish(), cues: new CueTracker(), meter: new IntensityMeter(), drives };
  $<HTMLInputElement>('effects').checked = !drives;
}

function endFight(): void {
  fight = null;
  engine?.stop();
  engine = null;
  $<HTMLInputElement>('effects').checked = false;
  $('fight').textContent = FIGHT_LABEL;
}

const FIGHT_LABEL = 'Play a 60 second dogfight';

function stopFight(): void {
  endFight();
  setTheme('victory');
}

function wire(): void {
  addEventListener('pointerdown', start, { once: true });
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-state]')) b.addEventListener('click', () => pick(b.dataset.state!));
  // Moving the slider is asking for a match: from the menu it starts one.
  $('intensity').addEventListener('input', () => {
    if (fight?.drives) endFight();
    if (theme !== 'battle') setTheme('battle');
  });
  $<HTMLInputElement>('effects').addEventListener('change', (e) => {
    if ((e.target as HTMLInputElement).checked) startFight(false);
    else endFight();
  });
  for (const id of ['vol-master', 'vol-sfx', 'vol-music']) $(id).addEventListener('input', volumes);
  $('fight').addEventListener('click', () => {
    if (fight?.drives) return stopFight();
    startFight(true);
    setTheme('battle');
  });
  $('engine').addEventListener('click', () => {
    start();
    flight.running = !flight.running;
    $('engine').textContent = flight.running ? 'Stop the engine' : 'Start the engine';
  });
  const live = (): void => {
    flight.throttle = slider('throttle');
    flight.strain = slider('strain');
    flight.damage = slider('damage');
    flight.cls = $<HTMLSelectElement>('cls').value as ShipClassId;
  };
  for (const id of ['throttle', 'strain', 'damage', 'cls']) $(id).addEventListener('input', live);
  const boost = $<HTMLInputElement>('boost');
  boost.addEventListener('change', () => {
    flight.boost = boost.checked;
    if (flight.running) mixer?.play({ sound: boost.checked ? 'boostOn' : 'boostOff', gain: 0.8, rate: 1, priority: 8 }, null);
  });
  const radar = $<HTMLCanvasElement>('radar');
  radar.addEventListener('pointerdown', (e) => {
    const k = 2 / radar.clientWidth;
    spot = [(e.offsetX * k - 1) * RADAR_REACH, 0, (e.offsetY * k - 1) * RADAR_REACH];
    if (Math.hypot(...spot) < 90) spot = null;
    drawRadar();
  });
  $('here').addEventListener('click', () => {
    spot = null;
    drawRadar();
  });
}

async function load(): Promise<void> {
  const note = $('loading');
  const drawn = new Set<SfxId>();
  const draw = (): void => {
    for (const [id, takes] of bank) {
      if (drawn.has(id)) continue;
      drawn.add(id);
      drawWave(document.querySelector<HTMLCanvasElement>(`[data-sfx="${id}"] canvas`)!, takes[0]!);
    }
  };
  const t = setInterval(() => {
    draw();
    note.textContent = `Building effects, ${bank.size} of ${SFX_IDS.length}`;
  }, 100);
  await fillBank(bank);
  clearInterval(t);
  draw();
  for (const inst of RENDER_ORDER) {
    note.textContent = `Building instruments, ${samples.size} of ${RENDER_ORDER.length}`;
    samples.set(inst, await renderInstrument(inst));
  }
  note.textContent = `${SFX_IDS.length} effects and ${RENDER_ORDER.length} instruments ready`;
  document.body.dataset.ready = 'yes';
}

// Offline checks.

interface Offline {
  metrics: Metrics;
  /** 16-bit stereo WAV as base64, for listening or a deeper look outside the page. */
  wav?: string;
  spectrogram?: string;
}

function toWav(b: AudioBuffer): string {
  const n = b.length;
  const view = new DataView(new ArrayBuffer(44 + n * 4));
  const text = (at: number, s: string): void => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + n * 4, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, b.sampleRate, true);
  view.setUint32(28, b.sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, n * 4, true);
  const [l, r] = [b.getChannelData(0), b.getChannelData(1)];
  for (let i = 0; i < n; i++) {
    view.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i]!)) * 32767, true);
    view.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i]!)) * 32767, true);
  }
  const bytes = new Uint8Array(view.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

/** Log-frequency spectrogram as a PNG data URL: 30 Hz at the bottom, 16 kHz at the top, 80 dB range. */
function picture(b: AudioBuffer, width = 900, height = 240): string {
  const size = 4096;
  const frames = spectrogram(b, size, Math.max(256, Math.floor(b.length / width)));
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d')!;
  let top = 1e-9;
  for (const f of frames) for (const p of f) top = Math.max(top, p);
  for (let x = 0; x < width; x++) {
    const f = frames[Math.floor((x / width) * frames.length)]!;
    for (let y = 0; y < height; y++) {
      const hz = 30 * (16000 / 30) ** (1 - y / height);
      const level = 1 + (10 * Math.log10((f[Math.round((hz * size) / b.sampleRate)] ?? 0) / top + 1e-12)) / 80;
      if (level <= 0) continue;
      g.fillStyle = `hsl(${40 - level * 10} 90% ${level * 75}%)`;
      g.fillRect(x, y, 1, 1);
    }
  }
  return c.toDataURL('image/png');
}

const report = (b: AudioBuffer, full: boolean): Offline => (full ? { metrics: measure(b), wav: toWav(b), spectrogram: picture(b) } : { metrics: measure(b) });

const audioCheck = {
  ids: SFX_IDS,
  instruments: RENDER_ORDER,
  async sfx(id: SfxId, full = false): Promise<Offline> {
    return report((bank.get(id) ?? (await renderSfx(id)))[0]!, full);
  },
  instrument(inst: Instrument): Metrics[] {
    return (samples.get(inst) ?? []).map((s) => measure(s.buffer));
  },
  /** Music by state or by a list of steps, alone or under the dogfight's effects. */
  async music(what: StateId | Step[], seconds: number, effects = false, full = false): Promise<Offline & { balance: number[]; step: number }> {
    const steps: Step[] = typeof what === 'string' ? [[0, STATES[what].theme, STATES[what].intensity]] : what;
    const b = await renderMusic({ seconds, steps, samples, bank: effects ? bank : undefined });
    return { ...report(b, full), balance: levels(b, BALANCE), step: largestStep(b) };
  },
  async engine(steps: [number, Partial<EngineParams>][], seconds: number, full = false): Promise<Offline> {
    const off = new OfflineAudioContext(2, seconds * 48000, 48000);
    const mix = new Mixer(off, bank);
    const e = new Engine(off, mix.engine);
    let p: EngineParams = { ...flight, running: true };
    for (const [at, patch] of steps) e.set((p = { ...p, ...patch }), at);
    return report(await off.startRendering(), full);
  },
  /** The whole mix of the scripted fight, exactly as the live page plays it. */
  async fight(full = false, parts = { sfx: true, engine: true, music: true }): Promise<Offline & { cues: Record<string, number>; intensity: number[] }> {
    const off = new OfflineAudioContext(2, SKIRMISH_SECONDS * 48000, 48000);
    const mix = new Mixer(off, bank);
    mix.setVolumes(...VOLUMES);
    const player = new MusicPlayer(off, mix.music, samples);
    if (parts.music) player.play('battle', 0, 0);
    const e = new Engine(off, mix.engine);
    const sim = new Skirmish();
    const tracker = new CueTracker();
    const meter = new IntensityMeter();
    const count: Record<string, number> = {};
    const curve: number[] = [];
    const second = (s: number): void => {
      for (let i = s * 60; i < (s + 1) * 60; i++) {
        const t = i / 60;
        const f = sim.step(1 / 60);
        const me = f.state.ships[0]!;
        for (const cue of tracker.step(f, 0, 1 / 60)) {
          count[cue.sound] = (count[cue.sound] ?? 0) + 1;
          if (parts.sfx) mix.play(cue, { pos: me.pos, rot: me.rot }, t);
        }
        player.intensity = meter.step(f, 0, 1 / 60);
        if (i % 120 === 0) curve.push(Math.round(player.intensity * 100) / 100);
        if (parts.engine) e.set(engineParams(me), t);
        player.schedule(t + 0.1);
      }
    };
    second(0);
    // One second at a time, so finished voices are let go as they are in live play.
    for (let s = 1; s < SKIRMISH_SECONDS; s++) {
      void off.suspend(s).then(() => {
        second(s);
        return off.resume();
      });
    }
    return { ...report(await off.startRendering(), full), cues: count, intensity: curve };
  },
};

declare global {
  interface Window {
    audioCheck: typeof audioCheck;
  }
}
window.audioCheck = audioCheck;

buildBoard();
wire();
drawRadar();
requestAnimationFrame(frame);
void load();
