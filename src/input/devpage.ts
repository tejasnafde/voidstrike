// The controller test page behind dev/input.html: live values, feel tuning, rumble,
// and a small gunnery range, because a curve can only be judged by aiming with it.

import { TICK_DT, TICK_RATE } from '../shared/constants';
import { FEEL, LASER, SHIP_STATS } from '../shared/ships';
import { getSettings, saveSettings, type Settings } from '../shared/settings';
import type { InputCmd, ShipClassId, ShipState, Sim } from '../shared/types';
import { createSim } from '../sim';
import { createInput, NEUTRAL_INPUT, type FlightAction } from './index';
import { shapeStick, TUNING, type StickTuning } from './mapping';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const INK = '#e8e4da';
const DIM = '#5b646d';
const LINE = '#333a42';
const AMBER = '#ffb000';

const range = $<HTMLCanvasElement>('range');
const input = createInput(range);

const ACTIONS: [FlightAction, string, (c: InputCmd) => boolean][] = [
  ['firePrimary', 'Fire', (c) => c.firePrimary],
  ['fireSecondary', 'Missile', (c) => c.fireSecondary],
  ['boost', 'Boost', (c) => c.boost],
  ['brake', 'Brake', (c) => c.brake],
  ['evadeLeft', 'Evade left', (c) => c.evade === -1],
  ['evadeRight', 'Evade right', (c) => c.evade === 1],
  ['cycleTarget', 'Next target', (c) => c.cycleTarget],
  ['flare', 'Flares', (c) => !!c.flare],
];
const AXES: [string, FlightAction, (c: InputCmd) => number][] = [
  ['Pitch', 'steer', (c) => c.pitch],
  ['Yaw', 'steer', (c) => c.yaw],
  ['Roll', 'roll', (c) => c.roll],
  ['Throttle', 'throttle', (c) => c.throttle],
];
const RUMBLES: [string, number, number, number][] = [
  ['Laser shot', 0.2, 0.03, 45],
  ['Missile launch', 0.5, 0.55, 190],
  ['Flares', 0.4, 0.12, 110],
  ['Shield hit', 0.4, 0.1, 110],
  ['Hull hit', 0.55, 0.65, 160],
  ['Destroyed', 1, 1, 650],
  ['Light motor', 1, 0, 400],
  ['Heavy motor', 0, 1, 400],
];

/** Adds a labelled row and returns its cells. */
function row(parent: HTMLElement, name: string): { binding: HTMLElement; value: HTMLElement } {
  const label = document.createElement('dt');
  label.textContent = name;
  const binding = document.createElement('dd');
  binding.className = 'binding';
  const value = document.createElement('dd');
  parent.append(label, binding, value);
  return { binding, value };
}

const axisRows = AXES.map(([name, action, read]) => {
  const { binding, value } = row($('axes'), name);
  const bar = document.createElement('i');
  const text = document.createElement('span');
  value.className = 'bar';
  value.append(bar, text);
  return { action, read, binding, bar, text, centred: name !== 'Throttle' };
});
const actionRows = ACTIONS.map(([action, name, read]) => {
  const { binding, value } = row($('actions'), name);
  value.className = 'lamp';
  return { action, read, binding, value, count: 0, was: false };
});

function slider(parent: string, name: string, min: number, max: number, get: () => number, set: (v: number) => void): void {
  const label = document.createElement('label');
  label.className = 'slide';
  const range = document.createElement('input');
  range.type = 'range';
  range.min = String(min);
  range.max = String(max);
  range.step = '0.01';
  range.value = String(get());
  const out = document.createElement('output');
  out.textContent = get().toFixed(2);
  range.addEventListener('input', () => {
    set(Number(range.value));
    out.textContent = get().toFixed(2);
  });
  label.append(name, range, out);
  $(parent).append(label);
}

slider('tuning', 'Aim deadzone', 0, 0.3, () => TUNING.aim.inner, (v) => (TUNING.aim.inner = v));
slider('tuning', 'Aim centre slope', 0.1, 1, () => TUNING.aim.centre, (v) => (TUNING.aim.centre = v));
slider('tuning', 'Left stick deadzone', 0, 0.4, () => TUNING.lever.inner, (v) => (TUNING.lever.inner = v));
slider('tuning', 'Throttle speed', 0.4, 3, () => TUNING.throttleRate, (v) => (TUNING.throttleRate = v));
slider('tuning', 'Mouse travel (hold)', 200, 1200, () => TUNING.mouse.hold.radius, (v) => (TUNING.mouse.hold.radius = v));
slider('tuning', 'Mouse centre slope (hold)', 0.1, 1, () => TUNING.mouse.hold.centre, (v) => (TUNING.mouse.hold.centre = v));
slider('tuning', 'Mouse recentre (spring)', 0, 8, () => TUNING.mouse.recentre, (v) => (TUNING.mouse.recentre = v));
slider('tuning', 'Mouse centre slope (spring)', 0.1, 1, () => TUNING.mouse.centre, (v) => (TUNING.mouse.centre = v));
slider('tuning', 'Sensitivity', 0.5, 2, () => getSettings().sensitivity, (v) => void saveSettings({ sensitivity: v }));

const feel = (name: string, key: keyof typeof FEEL, min: number, max: number): void =>
  slider('handling', name, min, max, () => FEEL[key], (v) => (FEEL[key] = v));
feel('Pitch rate x', 'pitch', 0.4, 2);
feel('Yaw rate x', 'yaw', 0.4, 2);
feel('Roll rate x', 'roll', 0.4, 2);
feel('Grip x', 'grip', 0.3, 3);
feel('Stick response', 'response', 3, 60);
feel('Turn rate floor', 'turnFloor', 0.3, 1);
feel('Assist cone, rad', 'assistCone', 0.08, 0.35);
feel('Full gun bend, rad', 'assistFull', 0, 0.2);
feel('Turn rate on target', 'assistSlow', 0.2, 1);
feel('Pull to target, rad/s', 'assistPull', 0, 2.5);

const assist = $<HTMLSelectElement>('assist');
assist.value = getSettings().aimAssist;
assist.addEventListener('change', () => void saveSettings({ aimAssist: assist.value as Settings['aimAssist'] }));

/** What to send back: the values on the sliders, and what the multipliers come to for each class. */
function snippet(): string {
  const r = (v: number): number => Number(v.toFixed(3));
  const rates = Object.fromEntries(Object.entries(SHIP_STATS).map(([cls, s]) => [
    cls, { pitchRate: r(s.pitchRate * FEEL.pitch), yawRate: r(s.yawRate * FEEL.yaw), rollRate: r(s.rollRate * FEEL.roll), grip: r(s.grip * FEEL.grip) },
  ]));
  const stick = { aim: TUNING.aim, lever: TUNING.lever, throttleMode: TUNING.throttleMode, throttleRate: TUNING.throttleRate, mouseRecentre: TUNING.mouse.recentre, mouseCentre: TUNING.mouse.centre, mouseHold: TUNING.mouse.hold };
  const { sensitivity, aimAssist } = getSettings();
  return `Voidstrike feel\nFEEL = ${JSON.stringify(FEEL)}\nTUNING = ${JSON.stringify(stick)}\nsettings = ${JSON.stringify({ sensitivity, aimAssist })}\nresulting rates = ${JSON.stringify(rates)}`;
}
$('copy').addEventListener('click', () => {
  const out = $<HTMLTextAreaElement>('snippet');
  out.value = snippet();
  out.hidden = false;
  out.select();
  // Refused without focus or permission: the text is selected, so Ctrl+C still works.
  void navigator.clipboard?.writeText(out.value).catch(() => {});
});

const check = (id: string, get: () => boolean, set: (v: boolean) => void): void => {
  const box = $<HTMLInputElement>(id);
  box.checked = get();
  box.addEventListener('change', () => set(box.checked));
};
check('spring', () => TUNING.throttleMode === 'spring', (v) => (TUNING.throttleMode = v ? 'spring' : 'hold'));
check('invert', () => getSettings().invertY, (v) => void saveSettings({ invertY: v }));
check('rumble-on', () => getSettings().rumble, (v) => void saveSettings({ rumble: v }));

for (const [name, weak, strong, ms] of RUMBLES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.addEventListener('click', () => input.rumble(weak, strong, ms));
  $('rumbles').append(b);
}

function drawStick(id: string, x: number, y: number, t: StickTuning): void {
  const c = $<HTMLCanvasElement>(id);
  const g = c.getContext('2d')!;
  const r = c.width / 2;
  const R = r - 10;
  g.clearRect(0, 0, c.width, c.height);
  g.lineWidth = 2;
  g.strokeStyle = LINE;
  for (const k of [1, t.outer]) {
    g.beginPath();
    g.arc(r, r, R * k, 0, 7);
    g.stroke();
  }
  g.fillStyle = '#2a3037';
  g.beginPath();
  g.arc(r, r, R * t.inner, 0, 7);
  g.fill();
  const [sx, sy] = shapeStick(x, y, t, id === 'right' ? getSettings().sensitivity : 1);
  g.strokeStyle = DIM;
  g.beginPath();
  g.moveTo(r + x * R, r + y * R);
  g.lineTo(r + sx * R, r + sy * R);
  g.stroke();
  for (const [px, py, colour, size] of [[x, y, INK, 9], [sx, sy, AMBER, 7]] as const) {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(r + px * R, r + py * R, size, 0, 7);
    g.fill();
  }
}

function drawCurve(): void {
  const c = $<HTMLCanvasElement>('curve');
  const g = c.getContext('2d')!;
  const [w, h] = [c.width - 20, c.height - 20];
  const at = (x: number): number => Math.hypot(...shapeStick(x, 0, TUNING.aim, getSettings().sensitivity));
  g.clearRect(0, 0, c.width, c.height);
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  g.strokeRect(10, 10, w, h);
  g.setLineDash([6, 8]);
  g.beginPath();
  g.moveTo(10, 10 + h);
  g.lineTo(10 + w, 10);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = AMBER;
  g.lineWidth = 4;
  g.beginPath();
  for (let i = 0; i <= 100; i++) g.lineTo(10 + (w * i) / 100, 10 + h * (1 - at(i / 100)));
  g.stroke();
  const x = Math.min(1, Math.hypot(input.pad.rx, input.pad.ry));
  g.fillStyle = INK;
  g.beginPath();
  g.arc(10 + w * x, 10 + h * (1 - at(x)), 9, 0, 7);
  g.fill();
}

// The range: the real sim with one drone in it, so every slider here is what a match would feel like.
type V = [number, number, number];
const PILOT = 0;
const DRONE = 5;
const spread = (n: number, seed: number): V[] => Array.from({ length: n }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / n;
  const a = i * 2.399963 + seed;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), z, r * Math.sin(a)];
});
const stars = spread(420, 0);
/** Specks in space that repeat every DUST metres, so speed and sideways slide show. */
const DUST = 500;
const dust = Array.from({ length: 160 }, (_, i): V => [(i * 197.3) % DUST, (i * 311.7) % DUST, (i * 91.9) % DUST]);

let sim: Sim;
let shots = 0;
let hits = 0;
let onTarget = 0;
let timeAlive = 0;
let lit = 0;
let acc = 0;
/** Presses between two sim ticks. */
let taps = { evade: 0 as InputCmd['evade'], cycleTarget: false, flare: false };

/** A dogfight of ten people of whom only the pilot and the drone take part. */
function newRange(): void {
  const cls = $<HTMLSelectElement>('cls').value as ShipClassId;
  const players = Array.from({ length: 10 }, (_, i) => ({ pilotId: `p${i}`, name: `p${i}`, team: (i < 5 ? 0 : 1) as 0 | 1, cls }));
  sim = createSim({ seed: 1, mode: 'dogfight', players, durationSec: 1e6, botSkill: 0, killLimit: 1e9 });
  while (sim.state.phase === 'warmup') sim.step(new Map());
  for (const s of sim.state.ships) {
    s.alive = s.id === PILOT || s.id === DRONE;
    if (!s.alive) s.respawnIn = 1e9;
  }
  putPilot();
  putDrone();
}

function putPilot(): void {
  const s = sim.state.ships[PILOT]!;
  s.alive = true;
  s.pos = [0, 2500, 0];
  s.rot = [0, 0, 0, 1];
  s.vel = [0, 0, -120];
  s.angVel = [0, 0, 0];
}

/** In view, but far enough to one side that you have to swing and settle. */
function putDrone(): void {
  const me = sim.state.ships[PILOT]!;
  const d = sim.state.ships[DRONE]!;
  const [right, up, back] = axesOf(me);
  const a = sim.state.tick;
  const at = (k: 0 | 1 | 2): number => me.pos[k] - back[k] * 550 + right[k] * Math.cos(a) * 260 + up[k] * Math.sin(a) * 130;
  d.pos = [at(0), at(1), at(2)];
  d.rot = [...me.rot];
  d.vel = [me.vel[0], me.vel[1], me.vel[2]];
  d.angVel = [0, 0, 0];
  d.alive = true;
  d.hull = d.hullMax;
  d.shield = d.shieldMax;
}

/** Right, up and back of a ship in the world. */
function axesOf(s: ShipState): [V, V, V] {
  const [x, y, z, w] = s.rot;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
    [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
    [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
  ];
}
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Where to aim: the same sum as the marker in the game. */
function leadOf(me: ShipState, d: ShipState): V {
  let t = 0;
  let p: V = d.pos;
  for (let i = 0; i < 2; i++) {
    t = Math.hypot(...sub(p, me.pos)) / LASER.speed;
    p = [d.pos[0] + d.vel[0] * t, d.pos[1] + d.vel[1] * t, d.pos[2] + d.vel[2] * t];
  }
  return p;
}

function stepRange(cmd: InputCmd, dt: number): void {
  if (cmd.evade) taps.evade = cmd.evade;
  if (cmd.cycleTarget) taps.cycleTarget = true;
  if (cmd.flare) taps.flare = true;
  acc = Math.min(0.1, acc + dt);
  while (acc >= TICK_DT) {
    acc -= TICK_DT;
    const t = sim.state.tick / TICK_RATE;
    const weave: InputCmd = { ...NEUTRAL_INPUT, pitch: 0.16 * Math.sin(t * 0.9), yaw: 0.2 * Math.sin(t * 0.6 + 1), throttle: 0.5 };
    const mine = { ...cmd, evade: taps.evade || cmd.evade, cycleTarget: taps.cycleTarget || cmd.cycleTarget, flare: taps.flare || cmd.flare };
    taps = { evade: 0, cycleTarget: false, flare: false };
    for (const e of sim.step(new Map([[PILOT, mine], [DRONE, weave]]))) {
      if (e.type === 'fire' && e.ownerId === PILOT && e.kind === 'laser') {
        shots++;
        input.rumble(0.2, 0.03, 45);
      }
      if (e.type === 'hit' && e.targetId === DRONE && e.byId === PILOT) {
        hits++;
        lit = 0.08;
      }
      if (e.type === 'kill' && e.victimId === DRONE) input.rumble(0.5, 0.8, 260);
    }
    const me = sim.state.ships[PILOT]!;
    const d = sim.state.ships[DRONE]!;
    if (!me.alive || Math.hypot(...me.pos) > 4500) putPilot();
    if (!d.alive || Math.hypot(...sub(d.pos, me.pos)) > 1800) putDrone();
    lit = Math.max(0, lit - TICK_DT);
    timeAlive += TICK_DT;
    const to = sub(leadOf(me, d), me.pos);
    if (Math.acos(Math.min(1, -dot(to, axesOf(me)[2]) / Math.hypot(...to))) < 0.03) onTarget += TICK_DT;
  }
}

function drawRange(cmd: InputCmd): void {
  const g = range.getContext('2d')!;
  const { width: w, height: h } = range;
  const me = sim.state.ships[PILOT]!;
  const drone = sim.state.ships[DRONE]!;
  const [right, up, back] = axesOf(me);
  // The lens of the chase camera.
  const f = h / 2 / Math.tan((33 * Math.PI) / 180);
  const project = (v: V): [number, number] | null => {
    const z = -dot(v, back);
    return z > 0.05 ? [w / 2 + (dot(v, right) / z) * f, h / 2 - (dot(v, up) / z) * f] : null;
  };
  g.fillStyle = '#0b0d10';
  g.fillRect(0, 0, w, h);
  stars.forEach((s, i) => {
    const p = project(s);
    if (!p) return;
    g.fillStyle = i % 7 ? '#59626b' : '#c9c4b8';
    const d = i % 7 ? 2 : 3;
    g.fillRect(p[0], p[1], d, d);
  });
  const wrap = (v: number): number => v - Math.floor(v / DUST) * DUST - DUST / 2;
  g.strokeStyle = '#6f7881';
  g.lineWidth = 1.5;
  g.beginPath();
  for (const s of dust) {
    const v: V = [wrap(s[0] - me.pos[0]), wrap(s[1] - me.pos[1]), wrap(s[2] - me.pos[2])];
    const a = project(v);
    const b = project([v[0] - me.vel[0] * 0.04, v[1] - me.vel[1] * 0.04, v[2] - me.vel[2] * 0.04]);
    if (a && b) {
      g.moveTo(...a);
      g.lineTo(...b);
    }
  }
  g.stroke();
  g.strokeStyle = AMBER;
  g.lineWidth = 3;
  g.beginPath();
  for (const p of sim.state.projectiles) {
    if (p.ownerId !== PILOT) continue;
    const at = sub(p.pos, me.pos);
    const a = project(at);
    const b = project([at[0] + p.vel[0] * 0.02, at[1] + p.vel[1] * 0.02, at[2] + p.vel[2] * 0.02]);
    if (a && b) {
      g.moveTo(...a);
      g.lineTo(...b);
    }
  }
  g.stroke();

  const to = sub(drone.pos, me.pos);
  const t = project(to);
  const lead = project(sub(leadOf(me, drone), me.pos));
  g.lineWidth = 3;
  if (t && t[0] > 0 && t[0] < w && t[1] > 0 && t[1] < h) {
    // As big as the ship is, and never too small to see.
    const r = Math.max(9, (SHIP_STATS[drone.cls].radius / Math.hypot(...to)) * f);
    g.strokeStyle = lit > 0 ? '#ffffff' : '#ff4a3a';
    g.beginPath();
    g.moveTo(t[0] - r * 1.6, t[1]);
    g.lineTo(t[0], t[1] - r * 0.7);
    g.lineTo(t[0] + r * 1.6, t[1]);
    g.lineTo(t[0], t[1] + r * 0.7);
    g.closePath();
    g.stroke();
    if (lead) {
      g.beginPath();
      g.arc(lead[0], lead[1], 6, 0, 7);
      g.stroke();
    }
  } else {
    // Off screen: a marker on the edge shows which way to turn.
    const a = Math.atan2(-dot(to, up), dot(to, right));
    g.fillStyle = '#ff4a3a';
    g.beginPath();
    g.arc(w / 2 + Math.cos(a) * h * 0.42, h / 2 + Math.sin(a) * h * 0.42, 9, 0, 7);
    g.fill();
  }
  // Where aim assist starts, while the pilot is getting it.
  if (cmd.assist) {
    g.strokeStyle = LINE;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(w / 2, h / 2, Math.tan(FEEL.assistCone) * f, 0, 7);
    g.stroke();
    g.lineWidth = 3;
  }
  g.strokeStyle = cmd.firePrimary ? AMBER : INK;
  g.beginPath();
  g.arc(w / 2, h / 2, 0.02 * f, 0, 7);
  g.moveTo(w / 2 - 34, h / 2);
  g.lineTo(w / 2 - 20, h / 2);
  g.moveTo(w / 2 + 20, h / 2);
  g.lineTo(w / 2 + 34, h / 2);
  g.stroke();
}

newRange();
$('cls').addEventListener('change', newRange);
$('reset').addEventListener('click', () => {
  shots = hits = onTarget = timeAlive = 0;
});

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const cmd = input.poll(dt);
  const nav = input.pollMenu();
  const labels = input.labels;
  $('device').textContent = input.gamepadName
    ? `${input.gamepadName}${input.device === 'gamepad' ? ', in use' : ', idle: keyboard and mouse in use'}`
    : 'Keyboard and mouse. Press any button on a controller to connect it.';
  for (const r of axisRows) {
    const v = r.read(cmd);
    r.binding.textContent = labels[r.action];
    r.text.textContent = v.toFixed(2);
    r.bar.style.left = r.centred ? `${50 + Math.min(0, v) * 50}%` : '0';
    r.bar.style.width = `${Math.abs(v) * (r.centred ? 50 : 100)}%`;
  }
  for (const r of actionRows) {
    const on = r.read(cmd);
    if (on && !r.was) r.count++;
    r.was = on;
    r.binding.textContent = labels[r.action];
    r.value.dataset.on = String(on);
    r.value.textContent = String(r.count);
  }
  for (const [k, on] of Object.entries(nav)) if (on) $('nav').textContent = `Last menu input: ${k}`;
  drawStick('left', input.pad.lx, input.pad.ly, TUNING.lever);
  drawStick('right', input.pad.rx, input.pad.ry, TUNING.aim);
  $('triggers').textContent = `Left trigger ${input.pad.lt.toFixed(2)}, right trigger ${input.pad.rt.toFixed(2)}`;
  drawCurve();
  stepRange(cmd, dt);
  drawRange(cmd);
  $('score').textContent = `${hits} hits from ${shots} shots, on target ${Math.round((100 * onTarget) / Math.max(1, timeAlive))}% of the time`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
