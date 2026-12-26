// The controller test page behind dev/input.html: live values, feel tuning, rumble,
// and a small gunnery range, because a curve can only be judged by aiming with it.

import { SHIP_STATS } from '../shared/ships';
import { getSettings, saveSettings } from '../shared/settings';
import type { InputCmd, ShipClassId } from '../shared/types';
import { createInput, type FlightAction } from './index';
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
slider('tuning', 'Mouse recentre', 0, 8, () => TUNING.mouse.recentre, (v) => (TUNING.mouse.recentre = v));
slider('tuning', 'Sensitivity', 0.5, 2, () => getSettings().sensitivity, (v) => void saveSettings({ sensitivity: v }));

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

// The range: rotation only, with the turn rates of the real ship classes.
type V = [number, number, number];
const spread = (n: number, seed: number): V[] => Array.from({ length: n }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / n;
  const a = i * 2.399963 + seed;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), z, r * Math.sin(a)];
});
const stars = spread(420, 0);
let axesNow: [V, V, V] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const rates = { pitch: 0, yaw: 0, roll: 0 };
const target = { dir: [0.35, 0.15, -1] as V, phase: 0, hits: 0, lit: 0 };
let shots = 0;
let cool = 0;
let onTarget = 0;
let timeAlive = 0;

const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v: V): V => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Rotates b toward a by an angle in their plane; both are unit and at right angles. */
const swing = (a: V, b: V, by: number): [V, V] => {
  const [c, s] = [Math.cos(by), Math.sin(by)];
  return [[a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s], [b[0] * c - a[0] * s, b[1] * c - a[1] * s, b[2] * c - a[2] * s]];
};

function stepRange(cmd: InputCmd, dt: number): void {
  const s = SHIP_STATS[$<HTMLSelectElement>('cls').value as ShipClassId];
  // The hull takes a moment to follow the stick.
  const k = 1 - Math.exp(-dt / 0.11);
  rates.pitch += (cmd.pitch * s.pitchRate - rates.pitch) * k;
  rates.yaw += (cmd.yaw * s.yawRate - rates.yaw) * k;
  rates.roll += (cmd.roll * s.rollRate - rates.roll) * k;
  let [right, up, back] = axesNow;
  // Nose up swings back toward down; nose right swings it to the left; rolling right drops the right wing.
  [up, back] = swing(up, back, rates.pitch * dt);
  [back, right] = swing(back, right, -rates.yaw * dt);
  [right, up] = swing(right, up, -rates.roll * dt);
  back = norm(back);
  right = norm(cross(up, back));
  up = cross(back, right);
  axesNow = [right, up, back];

  target.phase += dt;
  const p = target.phase;
  target.dir = norm([
    target.dir[0] + dt * 0.22 * Math.sin(p * 0.7), target.dir[1] + dt * 0.14 * Math.cos(p * 1.1), target.dir[2] + dt * 0.12 * Math.sin(p * 0.4 + 1),
  ]);
  target.lit = Math.max(0, target.lit - dt);
  timeAlive += dt;
  const off = Math.acos(Math.min(1, -dot(target.dir, back)));
  if (off < 0.02) onTarget += dt;
  cool -= dt;
  if (cmd.firePrimary && cool <= 0) {
    cool = s.laserInterval;
    shots++;
    input.rumble(0.2, 0.03, 45);
    if (off < 0.02) {
      target.hits++;
      target.lit = 0.08;
      if (target.hits % 12 === 0) {
        input.rumble(0.5, 0.8, 260);
        // Next drone: somewhere else in view, so you have to swing and settle again.
        const a = target.phase * 7;
        target.dir = norm([right[0] * Math.cos(a) * 0.5 - back[0], right[1] * Math.cos(a) * 0.5 - back[1] + Math.sin(a) * 0.3, right[2] * Math.cos(a) * 0.5 - back[2]]);
      }
    }
  }
}

function drawRange(cmd: InputCmd): void {
  const g = range.getContext('2d')!;
  const { width: w, height: h } = range;
  const [right, up, back] = axesNow;
  const f = h * 0.8;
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
  const t = project(target.dir);
  g.lineWidth = 3;
  if (t && t[0] > 0 && t[0] < w && t[1] > 0 && t[1] < h) {
    g.strokeStyle = target.lit > 0 ? '#ffffff' : '#ff4a3a';
    g.beginPath();
    g.moveTo(t[0] - 34, t[1]);
    g.lineTo(t[0], t[1] - 13);
    g.lineTo(t[0] + 34, t[1]);
    g.lineTo(t[0], t[1] + 13);
    g.closePath();
    g.stroke();
  } else {
    // Off screen: a marker on the edge shows which way to turn.
    const a = Math.atan2(-dot(target.dir, up), dot(target.dir, right));
    g.fillStyle = '#ff4a3a';
    g.beginPath();
    g.arc(w / 2 + Math.cos(a) * h * 0.42, h / 2 + Math.sin(a) * h * 0.42, 9, 0, 7);
    g.fill();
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

$('reset').addEventListener('click', () => {
  shots = target.hits = onTarget = timeAlive = 0;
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
  $('score').textContent = `${target.hits} hits from ${shots} shots, on target ${Math.round((100 * onTarget) / Math.max(1, timeAlive))}% of the time`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
