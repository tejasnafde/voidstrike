// The flight HUD, drawn on one canvas so nothing on the page ever has to be laid
// out again. It is one instrument: an eight-sided gauge ring round the gunsight,
// with your ship on the left, its speed on the right, missiles below and warnings
// above. Only the match itself (score, flagships, kills) sits at the screen edge.

import { ARENA_RADIUS, TEAM_NAMES } from '../../shared/constants';
import { LASER, SHIP_STATS } from '../../shared/ships';
import type { BindingAction, CapitalState, FrameResult, GameMode, GameSession, HardpointKind, HardpointState, InputSource, ShipState, SimEvent, Team, UIDeps, Vec3, WorldState } from '../../shared/types';
import { CLASS_NAMES } from '../board';
import { h } from '../dom';
import { labelFor } from '../labels';
import { FLAGSHIP_BOXES, FLAGSHIP_MARKS } from '../plans';
import { clamp, clock, dist, leadPoint, metres, radarPoint, rotate, screenAngle, toLocal } from './math';
import { DANGER, INK, Pen, sideOf } from './pen';

const RING = 172;
const TAN = Math.SQRT2 - 1; // tan(22.5 deg), half the side of an octagon with inner radius 1
const FEED_LIFE = 7;
const FEED_MAX = 5;
const HIT_LIFE = 0.9;
const RADAR_RANGE = 3200;

const POINT_NAMES: Readonly<Record<HardpointKind, string>> = { turret: 'Turret', shieldgen: 'Shield generator', engine: 'Engine', bridge: 'Bridge' };

export interface MatchRules {
  mode: GameMode;
  killLimit: number;
}

interface FeedLine {
  by: string;
  byTeam: Team;
  who: string;
  whoTeam: Team;
  mine: boolean;
  age: number;
}

interface Target {
  id: number;
  name: string;
  sub: string;
  team: Team;
  pos: Vec3;
  vel: Vec3;
  radius: number;
  hull: number;
  shield: number | null;
}

type Pts = [number, number][];
const STILL: Vec3 = [0, 0, 0];

/** Octagon round a point, starting at the left end of its top side, clockwise. */
const octagon = (x: number, y: number, r: number): Pts => {
  const s = r * TAN;
  return [[x - s, y - r], [x + s, y - r], [x + r, y - s], [x + r, y + s], [x + s, y + r], [x - s, y + r], [x - r, y + s], [x - r, y - s]];
};

/** One flank of the ring, bottom end first: half a corner, the upright side, half a corner. */
const flank = (x: number, y: number, r: number, side: 1 | -1): Pts => {
  const s = r * TAN;
  const m = (r + s) / 2;
  return [[x + side * m, y + m], [x + side * r, y + s], [x + side * r, y - s], [x + side * m, y - m]];
};

export class Hud {
  readonly el: HTMLCanvasElement;
  private readonly pen: Pen;
  private w = 0;
  private hgt = 0;
  private time = 0;
  private feed: FeedLine[] = [];
  private hits: { angle: number; age: number; weight: number }[] = [];
  private hitMark = 9;
  private killMark = 9;
  private say: { text: string; color: string; age: number } | null = null;
  private downBy = '';
  /** Damage shows as a pale stretch that drains after the bar has moved. */
  private ghost = { hull: 1, shield: 1 };
  private sightY = 0;
  private readonly off = new AbortController();

  constructor(
    private readonly project: UIDeps['project'],
    private readonly input: InputSource,
  ) {
    this.el = h('canvas.hud');
    this.pen = new Pen(this.el.getContext('2d')!);
    window.addEventListener('resize', () => this.resize(), { signal: this.off.signal });
    this.resize();
  }

  private resize(): void {
    this.w = window.innerWidth;
    this.hgt = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.el.width = Math.round(this.w * dpr);
    this.el.height = Math.round(this.hgt * dpr);
    this.pen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.pen.u = Math.max(0.72, Math.min(this.w / 1440, this.hgt / 900));
    this.sightY = this.hgt / 2;
  }

  /** Forget the last match. */
  reset(): void {
    this.feed = [];
    this.hits = [];
    this.say = null;
    this.downBy = '';
    this.hitMark = this.killMark = 9;
    this.ghost = { hull: 1, shield: 1 };
    this.clear();
  }

  clear(): void {
    this.pen.c.clearRect(0, 0, this.w, this.hgt);
  }

  dispose(): void {
    this.off.abort();
  }

  // ------------------------------------------------------------------ events

  private nameOf(state: WorldState, id: number): { name: string; team: Team } | null {
    const ship = state.ships.find((s) => s.id === id);
    if (ship) return ship;
    const cap = state.capitals.find((c) => c.hardpoints.some((p) => p.id === id));
    return cap ? { name: 'Flagship guns', team: cap.team } : null;
  }

  private posOf(state: WorldState, id: number): Vec3 | null {
    const ship = state.ships.find((s) => s.id === id);
    if (ship) return ship.pos;
    for (const c of state.capitals) for (const p of c.hardpoints) if (p.id === id) return pointPos(c, p);
    return null;
  }

  private announce(text: string, color = INK): void {
    this.say = { text, color, age: 0 };
  }

  /** Events must arrive even while a menu covers the HUD. */
  take(events: readonly SimEvent[], state: WorldState, me: ShipState | undefined): void {
    for (const e of events) {
      if (e.type === 'kill') {
        const victim = this.nameOf(state, e.victimId);
        if (!victim) continue;
        const crash = e.killerId === e.victimId;
        const killer = crash ? null : this.nameOf(state, e.killerId);
        const mine = !!me && (e.killerId === me.id || e.victimId === me.id);
        this.feed.unshift({ by: killer?.name ?? '', byTeam: killer?.team ?? victim.team, who: victim.name, whoTeam: victim.team, mine, age: 0 });
        this.feed.length = Math.min(this.feed.length, FEED_MAX);
        if (me && e.victimId === me.id) this.downBy = killer ? `Shot down by ${killer.name}` : 'You crashed';
        else if (me && e.killerId === me.id) {
          this.killMark = 0;
          this.announce(`${victim.name} destroyed`);
        }
      } else if (e.type === 'hit' && me) {
        if (e.byId === me.id && e.targetId !== me.id) this.hitMark = 0;
        if (e.targetId === me.id && e.byId !== me.id) {
          const from = this.posOf(state, e.byId) ?? e.pos;
          this.hits.push({ angle: screenAngle(toLocal(me.pos, me.rot, from)), age: 0, weight: clamp(e.damage / 30, 0.4, 1) });
          if (this.hits.length > 6) this.hits.shift();
        }
      } else if (e.type === 'explode' && e.what === 'hardpoint') {
        const cap = state.capitals.find((c) => c.hardpoints.some((p) => p.id === e.id));
        const point = cap?.hardpoints.find((p) => p.id === e.id);
        if (!cap || point?.kind !== 'shieldgen') continue;
        const left = cap.hardpoints.filter((p) => p.kind === 'shieldgen' && p.alive).length;
        const whose = me ? (cap.team === me.team ? 'Our flagship' : 'Enemy flagship') : `${TEAM_NAMES[cap.team]} flagship`;
        this.announce(left ? `${whose}: ${left} generator${left > 1 ? 's' : ''} left` : `${whose}: hull open`, sideOf(cap.team));
      } else if (e.type === 'phase' && e.phase === 'battle') {
        this.feed = [];
      } else if (e.type === 'spawn' && e.shipId === me?.id) {
        this.ghost = { hull: 1, shield: 1 };
      }
    }
  }

  // ------------------------------------------------------------------- frame

  draw(frame: FrameResult, session: GameSession, dt: number, rules: MatchRules): void {
    const { state } = frame;
    const { pen } = this;
    const { u } = pen;
    const me = state.ships.find((s) => s.id === session.localShipId);
    this.time += dt;
    this.hitMark += dt;
    this.killMark += dt;
    for (const f of this.feed) f.age += dt;
    this.feed = this.feed.filter((f) => f.age < FEED_LIFE);
    for (const x of this.hits) x.age += dt;
    this.hits = this.hits.filter((x) => x.age < HIT_LIFE);
    if (this.say && (this.say.age += dt) > 2.6) this.say = null;

    this.clear();
    pen.c.lineJoin = 'miter';
    pen.c.lineCap = 'butt';
    const cx = this.w / 2;
    this.drawMatch(state, rules, me);
    this.drawFeed();
    if (session.role === 'client') {
      const slow = session.pingMs > 140;
      pen.text(`${Math.round(session.pingMs)} ms`, this.w - 34 * u, this.hgt - 30 * u, 14, slow ? DANGER : INK, 'right', 'text', slow ? 1 : 0.7);
    }

    if (me?.alive && state.phase !== 'ended') {
      const nose = rotate(me.rot, [0, 0, -1000]);
      const p = this.project([me.pos[0] + nose[0], me.pos[1] + nose[1], me.pos[2] + nose[2]]);
      const sight: [number, number] = p.behind ? [cx, this.hgt / 2] : [p.x, p.y];
      // The ring is a dial to read, so it only drifts after the sight.
      this.sightY += (clamp(sight[1], this.hgt * 0.3, this.hgt * 0.6) - this.sightY) * Math.min(1, dt * 2.5);
      const target = this.findTarget(state, me);
      if (state.phase === 'battle') {
        this.drawShips(state, me, target);
        this.drawObjectives(state, me, rules, target);
      }
      if (target) this.drawTarget(me, target, session, sight);
      this.drawRing(state, me, cx, this.sightY);
      this.drawSight(me, sight);
      if (state.phase === 'battle') this.drawRadar(state, me, cx, this.hgt - 92 * u, target);
      if (Math.hypot(...me.pos) > ARENA_RADIUS * 0.96) pen.text('Leaving the battle. Turning back.', cx, this.sightY + (RING + 58) * u, 17, DANGER, 'center');
    } else if (me && !me.alive && state.phase === 'battle') {
      this.drawDown(me, cx);
    } else if (!me) {
      this.drawShips(state, null, null);
    }

    if (state.phase === 'warmup') this.drawWarmup(state, me, cx);
    if (state.phase === 'ended') this.drawVerdict(state, me, cx);
    else if (this.say && me?.alive) {
      const { text, color, age } = this.say;
      pen.text(text, cx, this.sightY - (RING + 34) * u, 19, color, 'center', 'strong', clamp((2.6 - age) * 3, 0, 1));
    }
    if (session.notice) this.drawNotice(session.notice.text, cx);
  }

  // -------------------------------------------------------- score, flagships

  private drawMatch(state: WorldState, rules: MatchRules, me: ShipState | undefined): void {
    const { pen } = this;
    const { u } = pen;
    const cx = this.w / 2;
    const y = 52 * u;
    const last = state.phase === 'battle' && state.timeLeft <= 30;
    pen.text(state.phase === 'warmup' ? 'LAUNCH' : clock(state.phase === 'battle' ? state.timeLeft : 0), cx, y, state.phase === 'warmup' ? 22 : 30, last ? DANGER : INK, 'center', 'hull');
    for (const team of [0, 1] as const) {
      const side = team ? 1 : -1;
      pen.text(String(state.score[team]), cx + side * 74 * u, y, 30, sideOf(team), team ? 'left' : 'right', 'hull');
      // A short bar under the side you fly for.
      if (me?.team === team) {
        const wide = pen.width(String(state.score[team]), 30, 'hull');
        const x = cx + side * 74 * u;
        pen.path([[x, y + 11 * u], [x + side * wide, y + 11 * u]]);
        pen.line(sideOf(team), 3);
      }
    }
    if (rules.mode === 'dogfight') {
      pen.text(`First to ${rules.killLimit}`, cx, y + 24 * u, 14, INK, 'center', 'text', 0.85);
      return;
    }
    for (const c of state.capitals) this.drawFlagship(c, cx + (c.team ? 1 : -1) * 250 * u, 44 * u);
  }

  /** Plan of the flagship lying on its side, bow to the clock, with a mark for every hardpoint. */
  private drawFlagship(c: CapitalState, x: number, y: number): void {
    const { pen } = this;
    const { u } = pen;
    const g = pen.c;
    const k = 0.18 * u;
    const dir = c.team ? -1 : 1;
    // Ship space is bow up (negative y); lay it down so the bow points at the clock.
    const at = (px: number, py: number): [number, number] => [x - py * k * dir, y + px * k * 0.62];
    const color = sideOf(c.team);
    g.beginPath();
    for (const [bx, by, bw, bh] of FLAGSHIP_BOXES) {
      const [x0, y0] = at(bx, by);
      const [x1, y1] = at(bx + bw, by + bh);
      g.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    g.globalAlpha = c.alive ? 0.34 : 0.12;
    g.fillStyle = '#05080a';
    g.lineWidth = 3 * u;
    g.strokeStyle = '#05080a';
    g.stroke();
    g.globalAlpha = c.alive ? 0.42 : 0.15;
    g.fillStyle = color;
    g.fill();
    g.globalAlpha = 1;
    c.hardpoints.forEach((p, i) => {
      const m = FLAGSHIP_MARKS[i];
      if (!m) return;
      const [px, py] = at(m.x, m.y);
      if (p.kind === 'shieldgen') {
        const r = 5 * u;
        pen.path(octagon(px, py, r), true);
        if (!p.alive) return pen.line(INK, 1.2, 0.6);
        pen.fill(INK);
        const lost = 1 - p.hp / p.hpMax;
        if (lost > 0.02) {
          g.fillStyle = '#05080a';
          g.fillRect(px - r, py - r, r * 2, r * 2 * lost);
          pen.path(octagon(px, py, r), true);
          pen.line(INK, 1.2);
        }
        return;
      }
      if (!p.alive || p.kind === 'engine') return;
      const r = (p.kind === 'bridge' ? 2.2 : 1.5) * u;
      g.fillStyle = INK;
      g.globalAlpha = 0.9;
      g.fillRect(px - r, py - r, r * 2, r * 2);
      g.globalAlpha = 1;
    });

    const half = 74 * u;
    const by = y + 31 * u;
    const frac = c.hull / c.hullMax;
    const from = c.team ? x - half : x + half;
    pen.path([[x - half, by], [x + half, by]]);
    pen.line(color, 1.2, 0.5);
    if (frac > 0) {
      pen.path([[from, by], [from + (c.team ? 1 : -1) * half * 2 * frac, by]]);
      pen.line(color, 4);
    }
    const gens = c.hardpoints.filter((p) => p.kind === 'shieldgen' && p.alive).length;
    const text = !c.alive ? 'Destroyed' : c.shielded ? `${gens} generator${gens > 1 ? 's' : ''} left` : `Hull ${Math.ceil(frac * 100)}%`;
    pen.text(text, from, by + 18 * u, 14, c.shielded || !c.alive ? INK : color, c.team ? 'left' : 'right', c.shielded ? 'text' : 'strong', c.shielded ? 0.85 : 1);
  }

  private drawFeed(): void {
    const { pen } = this;
    const { u } = pen;
    this.feed.forEach((f, i) => {
      const a = clamp((FEED_LIFE - f.age) * 2, 0, 1);
      const slide = (1 - clamp(f.age * 7, 0, 1)) ** 2 * 26 * u;
      const right = this.w - 34 * u + slide;
      const y = (44 + i * 25) * u;
      const wWho = pen.width(f.who, 16);
      const wBy = pen.width(f.by, 16);
      const gap = 24 * u;
      const lost = f.by ? 0 : pen.width('crashed', 16, 'text') + 8 * u;
      if (f.mine) {
        const wide = wWho + lost + (f.by ? wBy + gap : 0) + 30 * u;
        pen.plate(right + 13 * u - wide, y - 17.5 * u, wide, 24 * u, '#05080a', 0.72 * a);
      }
      if (!f.by) {
        pen.text('crashed', right, y, 16, INK, 'right', 'text', a * 0.85);
        pen.text(f.who, right - lost, y, 16, sideOf(f.whoTeam), 'right', 'strong', a);
        return;
      }
      pen.text(f.who, right, y, 16, sideOf(f.whoTeam), 'right', 'strong', a);
      // The cut: whoever stands left of it did it.
      const x = right - wWho - gap / 2;
      pen.path([[x + 2.6 * u, y - 13 * u], [x - 1.8 * u, y + 2.5 * u]]);
      pen.line(INK, 2, a * 0.9);
      pen.text(f.by, right - wWho - gap, y, 16, sideOf(f.byTeam), 'right', 'strong', a);
    });
  }

  // ------------------------------------------------------- the ring and sight

  private drawRing(state: WorldState, me: ShipState, x: number, y: number): void {
    const { pen } = this;
    const { u } = pen;
    const st = SHIP_STATS[me.cls];
    const r = RING * u;
    const hull = clamp(me.hull / me.hullMax, 0, 1);
    const shield = clamp(me.shield / me.shieldMax, 0, 1);
    this.ghost.hull = Math.max(hull, this.ghost.hull - 0.006);
    this.ghost.shield = Math.max(shield, this.ghost.shield - 0.01);
    const low = hull < 0.3;
    const pulse = low ? 0.65 + 0.35 * Math.sin(this.time * 9) : 1;

    const gauge = (pts: Pts, v: number, wide: number, color: string, alpha = 1, was = v): void => {
      pen.part(pts, 0, 1);
      pen.line(INK, 1, 0.34);
      if (was > v + 0.004) {
        pen.part(pts, v, was);
        pen.line(DANGER, wide, 0.75);
      }
      if (v > 0.002) {
        pen.part(pts, 0, v);
        pen.line(color, wide, alpha);
      }
    };
    const left = flank(x, y, r, -1);
    const leftOut = flank(x, y, r + 10 * u, -1);
    const right = flank(x, y, r, 1);
    const rightOut = flank(x, y, r + 10 * u, 1);
    gauge(left, hull, 5.5, low ? DANGER : INK, pulse, this.ghost.hull);
    gauge(leftOut, shield, 2.6, INK, 0.95, this.ghost.shield);

    const speed = Math.hypot(...me.vel);
    const top = st.boostSpeed;
    gauge(rightOut, clamp(speed / top, 0, 1), 2.6, INK, 0.95);
    const dry = !!me.boostLock || me.energy < 0.04;
    gauge(right, me.energy, 5.5, dry ? DANGER : INK, me.boosting ? 1 : 0.8);
    // The notch is the speed the throttle asks for.
    const want = (st.minSpeed + (st.maxSpeed - st.minSpeed) * me.throttle) / top;
    this.notch(rightOut, want, 1);

    const foot = leftOut[0]!;
    const head = leftOut[3]!;
    const pad = 11 * u;
    pen.text(String(Math.ceil(me.hull)), foot[0] - pad, foot[1] + 17 * u, 21, low ? DANGER : INK, 'right');
    pen.text('Hull', foot[0] - pad - pen.width(String(Math.ceil(me.hull)), 21) - 7 * u, foot[1] + 17 * u, 14, INK, 'right', 'text', 0.8);
    pen.text(String(Math.ceil(me.shield)), head[0] - pad, head[1] - 6 * u, 21, shield <= 0 ? DANGER : INK, 'right');
    pen.text('Shield', head[0] - pad - pen.width(String(Math.ceil(me.shield)), 21) - 7 * u, head[1] - 6 * u, 14, INK, 'right', 'text', 0.8);
    const rf = rightOut[0]!;
    const rh = rightOut[3]!;
    const sw = pen.text(String(Math.round(speed)), rh[0] + pad, rh[1] - 6 * u, 21);
    pen.text('m/s', rh[0] + pad + sw + 7 * u, rh[1] - 6 * u, 14, INK, 'left', 'text', 0.8);
    pen.text(dry ? 'Boost empty' : 'Boost', rf[0] + pad, rf[1] + 17 * u, 14, dry ? DANGER : INK, 'left', dry ? 'strong' : 'text', dry ? 1 : 0.8);

    this.drawMissiles(me, x, y + r);

    // Danger: hits and homing missiles, on a wider ring, at the side they come from.
    for (const hit of this.hits) {
      const a = 1 - hit.age / HIT_LIFE;
      const rr = r + 36 * u;
      const span = 0.13 + 0.12 * hit.weight;
      pen.path([-1, -0.33, 0.33, 1].map((k) => [x + Math.cos(hit.angle + k * span) * rr, y + Math.sin(hit.angle + k * span) * rr]));
      pen.line(DANGER, 3 + 7 * hit.weight, a);
    }
    let nearest = Infinity;
    for (const p of state.projectiles) {
      if (p.kind !== 'missile' || p.targetId !== me.id || p.team === me.team) continue;
      const d = dist(p.pos, me.pos);
      nearest = Math.min(nearest, d);
      const on = this.project(p.pos);
      if (!on.behind && this.inView(on.x, on.y)) {
        pen.path([[on.x, on.y - 8 * u], [on.x + 8 * u, on.y], [on.x, on.y + 8 * u], [on.x - 8 * u, on.y]], true);
        pen.line(DANGER, 2);
      }
      this.arrow(x, y, r + 50 * u, screenAngle(toLocal(me.pos, me.rot, p.pos)), DANGER, true);
    }
    if (nearest < Infinity) {
      const beat = Math.sin(this.time * (nearest < 500 ? 26 : 13)) > -0.4;
      pen.text(`Missile ${metres(nearest)}`, x, y - r + 5 * u, 19, DANGER, 'center', 'strong', beat ? 1 : 0.55);
    }
  }

  private notch(pts: Pts, v: number, alpha: number): void {
    const { pen } = this;
    const at = clamp(v, 0.004, 0.996);
    let total = 0;
    const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]));
    for (const l of lens) total += l;
    let left = at * total;
    for (let i = 0; i < lens.length; i++) {
      const l = lens[i]!;
      if (left > l) {
        left -= l;
        continue;
      }
      const [x0, y0] = pts[i]!;
      const [x1, y1] = pts[i + 1]!;
      const dx = (x1 - x0) / l;
      const dy = (y1 - y0) / l;
      const px = x0 + dx * left;
      const py = y0 + dy * left;
      const out = Math.sign(pts[1]![0] - this.w / 2);
      const nx = Math.abs(dy) * out;
      const ny = -Math.sign(dy || 1) * dx * out;
      const k = 9 * pen.u;
      pen.path([[px - nx * 2 * pen.u, py - ny * 2 * pen.u], [px + nx * k, py + ny * k]]);
      pen.line(INK, 2.4, alpha);
      return;
    }
  }

  /** Leaning strokes, one per missile; the next one fills as it is restocked. Chevrons: evade is ready. */
  private drawMissiles(me: ShipState, x: number, y: number): void {
    const { pen } = this;
    const { u } = pen;
    const st = SHIP_STATS[me.cls];
    const step = 13 * u;
    const x0 = x - ((st.missiles - 1) * step) / 2;
    const tall = 17 * u;
    const lean = tall * 0.249;
    const pip = (px: number, k: number): void => pen.path([[px - lean / 2, y + tall / 2], [px - lean / 2 + lean * k, y + tall / 2 - tall * k]]);
    for (let i = 0; i < st.missiles; i++) {
      const px = x0 + i * step;
      if (i < me.missiles) {
        pip(px, 1);
        pen.line(INK, 5);
        continue;
      }
      pip(px, 1);
      pen.line(INK, 1.2, 0.4);
      if (i === me.missiles && me.missileReload !== undefined && me.missileReload > 0) {
        pip(px, 1 - clamp(me.missileReload / st.missileReload, 0, 1));
        pen.line(INK, 2.4, 0.8);
      }
    }
    const ready = !me.evadeCooldown;
    const gap = ((st.missiles - 1) * step) / 2 + 25 * u;
    for (const s of [-1, 1]) {
      pen.path([[x + s * gap, y - 6 * u], [x + s * (gap + 6 * u), y], [x + s * gap, y + 6 * u]]);
      pen.line(INK, 2, ready ? 1 : 0.28);
    }
  }

  private drawSight(me: ShipState, [x, y]: [number, number]): void {
    const { pen } = this;
    const { u } = pen;
    const arms: Pts[] = [[[x - 24 * u, y], [x - 11 * u, y]], [[x + 11 * u, y], [x + 24 * u, y]], [[x, y + 11 * u], [x, y + 18 * u]]];
    for (const a of arms) {
      pen.path(a);
      pen.line(INK, 2.2);
    }
    pen.path(octagon(x, y, 1.9 * u), true);
    pen.fill(INK);

    // Guns: a bar under the sight that is only there while it says something.
    if (me.heat > 0.03 || me.overheated) {
      const half = 34 * u;
      const by = y + 34 * u;
      const hot = me.heat > 0.72 || me.overheated;
      pen.path([[x - half, by], [x + half, by]]);
      pen.line(INK, 1, 0.35);
      pen.path([[x - half * me.heat, by], [x + half * me.heat, by]]);
      pen.line(hot ? DANGER : INK, 3.4);
      if (me.overheated) pen.text('Guns too hot', x, by + 21 * u, 15, DANGER, 'center');
    }
    const flash = (age: number, life: number, from: number, len: number, wide: number): void => {
      if (age > life) return;
      const k = age / life;
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const a = (from + k * 5) * u;
        pen.path([[x + sx * a, y + sy * a], [x + sx * (a + len * u), y + sy * (a + len * u)]]);
        pen.line(INK, wide, 1 - k);
      }
    };
    flash(this.hitMark, 0.18, 8, 7, 2.2);
    flash(this.killMark, 0.55, 13, 13, 4);
  }

  // ------------------------------------------------------- marks in the world

  private inView(x: number, y: number, pad = 0): boolean {
    return x > pad && x < this.w - pad && y > pad && y < this.hgt - pad;
  }

  /** Radius in pixels of something `radius` metres across at `pos`. */
  private spread(pos: Vec3, radius: number, me: ShipState | null, x: number, y: number): number {
    if (!me) return 0;
    const up = rotate(me.rot, [0, radius, 0]);
    const q = this.project([pos[0] + up[0], pos[1] + up[1], pos[2] + up[2]]);
    return Math.hypot(q.x - x, q.y - y);
  }

  private drawShips(state: WorldState, me: ShipState | null, target: Target | null): void {
    const { pen } = this;
    const { u } = pen;
    for (const s of state.ships) {
      if (!s.alive || s === me || s.id === target?.id) continue;
      const p = this.project(s.pos);
      if (p.behind || !this.inView(p.x, p.y)) continue;
      const d = me ? dist(s.pos, me.pos) : 1500;
      const a = clamp(1.15 - d / 5000, 0.4, 1);
      const top = p.y - Math.min(60 * u, this.spread(s.pos, SHIP_STATS[s.cls].radius, me, p.x, p.y)) - 9 * u;
      if (me && s.team === me.team) {
        // Friends: a flat dash, and a name only when they are close.
        pen.path([[p.x - 6 * u, top], [p.x + 6 * u, top]]);
        pen.line(sideOf(s.team), 2.4, a * 0.85);
        if (d < 700) pen.text(s.name, p.x, top - 7 * u, 13, sideOf(s.team), 'center', 'text', 0.9);
      } else {
        const k = (d < 900 ? 7.5 : 6) * u;
        pen.path([[p.x - k, top - k], [p.x, top], [p.x + k, top - k]]);
        pen.line(sideOf(s.team), 2.6, a);
      }
    }
  }

  private drawObjectives(state: WorldState, me: ShipState, rules: MatchRules, target: Target | null): void {
    if (rules.mode !== 'fleet') return;
    const { pen } = this;
    const { u } = pen;
    const foe = state.capitals.find((c) => c.team !== me.team);
    if (!foe?.alive) return;
    const away = dist(foe.pos, me.pos);
    if (away > 1600) {
      const p = this.project(foe.pos);
      if (!p.behind && this.inView(p.x, p.y, 40 * u)) {
        pen.path(octagon(p.x, p.y, 7 * u), true);
        pen.line(sideOf(foe.team), 2);
        pen.text(`Flagship ${metres(away)}`, p.x + 14 * u, p.y + 5 * u, 14, sideOf(foe.team), 'left', 'text');
      }
      return;
    }
    // One caption at a time: a locked hardpoint already has its own.
    const quiet = target !== null && target.vel === STILL;
    const locked = quiet ? this.project(target.pos) : null;
    for (const g of foe.hardpoints) {
      if (!g.alive || g.id === target?.id || (foe.shielded ? g.kind !== 'shieldgen' : g.kind !== 'bridge' && g.kind !== 'engine')) continue;
      const pos = pointPos(foe, g);
      const p = this.project(pos);
      if (p.behind || !this.inView(p.x, p.y, 20 * u)) continue;
      if (locked && Math.abs(p.x - locked.x) < 200 * u && Math.abs(p.y - locked.y) < 30 * u) continue;
      pen.path(octagon(p.x, p.y, 7 * u), true);
      pen.line(sideOf(foe.team), 2);
      if (!quiet) pen.text(foe.shielded ? `Generator ${metres(dist(pos, me.pos))}` : POINT_NAMES[g.kind], p.x + 13 * u, p.y + 5 * u, 13, sideOf(foe.team), 'left', 'text');
    }
  }

  private findTarget(state: WorldState, me: ShipState): Target | null {
    const id = me.lockTargetId;
    if (id < 0) return null;
    const s = state.ships.find((x) => x.id === id);
    if (s) {
      if (!s.alive) return null;
      return { id, name: s.name, sub: CLASS_NAMES[s.cls], team: s.team, pos: s.pos, vel: s.vel, radius: SHIP_STATS[s.cls].radius, hull: s.hull / s.hullMax, shield: s.shield / s.shieldMax };
    }
    for (const c of state.capitals) {
      const p = c.hardpoints.find((x) => x.id === id);
      if (p?.alive) return { id, name: POINT_NAMES[p.kind], sub: 'Flagship', team: c.team, pos: pointPos(c, p), vel: STILL, radius: p.kind === 'turret' ? 12 : 26, hull: p.hp / p.hpMax, shield: null };
    }
    return null;
  }

  private drawTarget(me: ShipState, t: Target, session: GameSession, sight: [number, number]): void {
    const { pen } = this;
    const { u } = pen;
    const color = sideOf(t.team);
    const d = dist(t.pos, me.pos);
    const p = this.project(t.pos);
    if (p.behind || !this.inView(p.x, p.y, 8 * u)) {
      const a = screenAngle(toLocal(me.pos, me.rot, t.pos));
      const x = this.w / 2;
      const r = (RING + 34) * u;
      this.arrow(x, this.sightY, r, a, color, false);
      const tx = x + Math.cos(a) * (r + 40 * u);
      const align = Math.cos(a) > 0.35 ? 'left' : Math.cos(a) < -0.35 ? 'right' : 'center';
      pen.text(metres(d), tx, this.sightY + Math.sin(a) * (r + 36 * u) + 5 * u, 15, color, align);
      return;
    }

    // Four cut corners. As the lock builds they grow along the sides until the shape closes.
    const r = clamp(this.spread(t.pos, t.radius, me, p.x, p.y) * 1.25, 17 * u, 92 * u);
    const o = octagon(p.x, p.y, r);
    const lock = clamp(me.lockProgress, 0, 1);
    const locked = lock >= 1;
    if (locked) {
      pen.path(o, true);
      pen.line(color, 3);
    } else {
      for (const i of [1, 3, 5, 7]) {
        const a = o[i]!;
        const b = o[(i + 1) % 8]!;
        const before = o[(i + 7) % 8]!;
        const after = o[(i + 2) % 8]!;
        const k = lock / 2;
        const mix = (q: [number, number], w: [number, number]): [number, number] => [q[0] + (w[0] - q[0]) * k, q[1] + (w[1] - q[1]) * k];
        pen.path([mix(a, before), a, b, mix(b, after)]);
        pen.line(color, 2.2);
      }
    }

    // Name and state stand on the side the lead marker is not.
    const lead = leadPoint(me.pos, t.pos, t.vel, LASER.speed, session.remoteDelaySec ?? 0);
    const q = this.project(lead);
    const flip = p.x + r + 150 * u > this.w || (q.x > p.x + 4 * u && p.x - r > 150 * u);
    const s = flip ? -1 : 1;
    const x = p.x + s * (r + 12 * u);
    const align = flip ? 'right' : 'left';
    pen.text(t.name, x, p.y - 7 * u, 17, color, align);
    pen.text(locked ? `Locked, ${metres(d)}` : `${t.sub}, ${metres(d)}`, x, p.y + 10 * u, 14, INK, align, locked ? 'strong' : 'text', 0.95);
    const bar = (y: number, v: number, wide: number): void => {
      const l = 62 * u * s;
      pen.path([[x, y], [x + l, y]]);
      pen.line(INK, 1, 0.35);
      if (v > 0.005) {
        pen.path([[x, y], [x + l * clamp(v, 0, 1), y]]);
        pen.line(INK, wide);
      }
    };
    if (t.shield !== null) bar(p.y + 20 * u, t.shield, 2);
    bar(p.y + (t.shield === null ? 21 : 26) * u, t.hull, 3.6);

    if (t.vel === STILL && d < LASER.range) return;
    const far = d > LASER.range;
    if (d > LASER.range * 1.3) return;
    if (q.behind) return;
    const on = Math.hypot(q.x - sight[0], q.y - sight[1]) < 15 * u;
    const lr = 7 * u;
    const gap = Math.hypot(q.x - p.x, q.y - p.y);
    if (gap > r + lr) {
      const ux = (q.x - p.x) / gap;
      const uy = (q.y - p.y) / gap;
      pen.path([[p.x + ux * r, p.y + uy * r], [q.x - ux * lr, q.y - uy * lr]]);
      pen.line(color, 1, far ? 0.3 : 0.6);
    }
    pen.c.beginPath();
    pen.c.arc(q.x, q.y, lr, 0, Math.PI * 2);
    if (on && !far) pen.fill(color);
    else pen.line(color, 2.2, far ? 0.4 : 1);
  }

  private arrow(x: number, y: number, r: number, a: number, color: string, solid: boolean): void {
    const { pen } = this;
    const { u } = pen;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const at = (f: number, k: number): [number, number] => [x + c * f - s * k, y + s * f + c * k];
    if (solid) {
      pen.path([at(r + 13 * u, 0), at(r, 9 * u), at(r, -9 * u)], true);
      pen.fill(color);
      return;
    }
    pen.path([at(r, 12 * u), at(r + 13 * u, 0), at(r, -12 * u)]);
    pen.line(color, 4);
  }

  // ------------------------------------------------------------------- radar

  private drawRadar(state: WorldState, me: ShipState, x: number, y: number, target: Target | null): void {
    const { pen } = this;
    const { u } = pen;
    const g = pen.c;
    const r = 66 * u;
    pen.path(octagon(x, y, r), true);
    g.globalAlpha = 0.46;
    g.fillStyle = '#05080a';
    g.fill();
    g.globalAlpha = 1;
    pen.line(INK, 1.2, 0.6);
    // Inside the small ring is in front of you; outside it is behind.
    pen.path(octagon(x, y, r / 2), true);
    pen.line(INK, 1, 0.34);
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
      pen.path([[x + dx * r * 0.93, y + dy * r * 0.93], [x + dx * r, y + dy * r]]);
      pen.line(INK, 1.2, 0.6);
    }
    const put = (pos: Vec3): [number, number, number] => {
      const l = toLocal(me.pos, me.rot, pos);
      const [px, py] = radarPoint(l);
      return [x + px * r * 0.94, y + py * r * 0.94, Math.hypot(...l)];
    };
    for (const c of state.capitals) {
      if (!c.alive) continue;
      const [px, py] = put(c.pos);
      pen.path([[px - 7 * u, py], [px + 7 * u, py]]);
      pen.line(sideOf(c.team), 4, 0.95);
    }
    for (const s of state.ships) {
      if (!s.alive || s === me) continue;
      const [px, py, d] = put(s.pos);
      const near = clamp(1 - d / RADAR_RANGE, 0, 1);
      const k = (1.6 + near * 1.8) * u;
      g.globalAlpha = 0.5 + near * 0.5;
      g.fillStyle = sideOf(s.team);
      g.fillRect(px - k, py - k, k * 2, k * 2);
      g.globalAlpha = 1;
      if (s.id === target?.id) {
        pen.path(octagon(px, py, 7 * u), true);
        pen.line(INK, 1.4);
      }
    }
    for (const p of state.projectiles) {
      if (p.kind !== 'missile' || p.targetId !== me.id) continue;
      const [px, py] = put(p.pos);
      pen.path([[px, py - 5 * u], [px + 5 * u, py], [px, py + 5 * u], [px - 5 * u, py]], true);
      pen.fill(DANGER);
    }
  }

  // ---------------------------------------------------------- larger messages

  private drawDown(me: ShipState, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const y = this.hgt * 0.4;
    pen.text(this.downBy || 'Ship lost', x, y, 24, INK, 'center');
    pen.text(String(Math.max(1, Math.ceil(me.respawnIn))), x, y + 104 * u, 112, INK, 'center', 'hull');
    pen.text(`Next ${CLASS_NAMES[me.nextCls ?? me.cls].toLowerCase()} launches from your flagship`, x, y + 142 * u, 17, INK, 'center', 'text', 0.9);
  }

  private drawWarmup(state: WorldState, me: ShipState | undefined, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const left = Math.max(1, Math.ceil(state.timeLeft));
    const beat = clamp((state.timeLeft % 1) * 4 - 3, 0, 1);
    pen.text(String(left), x, this.hgt * 0.29, 96 + beat * 14, INK, 'center', 'hull');
    if (!me) return;
    const y = this.hgt - 64 * u;
    const row: [BindingAction, string][] = [['firePrimary', 'Fire'], ['fireSecondary', 'Missile'], ['boost', 'Boost'], ['evadeLeft', 'Evade'], ['cycleTarget', 'Next target']];
    const cells = row.map(([a, text]) => {
      const key = a === 'evadeLeft' ? `${labelFor(this.input, 'evadeLeft')} / ${labelFor(this.input, 'evadeRight')}` : labelFor(this.input, a);
      return { key, text, kw: pen.width(key, 15), tw: pen.width(text, 15, 'text') };
    });
    const pad = 9 * u;
    const gap = 26 * u;
    let at = x - (cells.reduce((n, c) => n + c.kw + c.tw + pad * 3, 0) + gap * (cells.length - 1)) / 2;
    for (const c of cells) {
      pen.plate(at, y - 17 * u, c.kw + pad * 2, 25 * u, INK);
      pen.plain(c.key, at + pad, y, 15, '#14191c');
      pen.text(c.text, at + c.kw + pad * 3, y, 15, INK, 'left', 'text');
      at += c.kw + c.tw + pad * 3 + gap;
    }
  }

  private drawVerdict(state: WorldState, me: ShipState | undefined, x: number): void {
    const { pen } = this;
    const word = state.winner === null ? 'DRAW' : !me ? TEAM_NAMES[state.winner].toUpperCase() : state.winner === me.team ? 'VICTORY' : 'DEFEAT';
    pen.text(word, x, this.hgt * 0.46, 132, INK, 'center', 'hull');
  }

  private drawNotice(text: string, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const w = pen.width(text, 24) + 96 * u;
    const y = 122 * u;
    pen.plate(x - w / 2 - 6 * u, y, w + 12 * u, 62 * u, DANGER);
    pen.plate(x - w / 2, y, w, 62 * u, '#0b0f11');
    pen.text(text, x, y + 34 * u, 24, INK, 'center');
    const k = (this.time * 0.7) % 1;
    pen.path([[x - w * 0.36 + w * 0.58 * k, y + 48 * u], [x - w * 0.36 + w * 0.58 * k + w * 0.14, y + 48 * u]]);
    pen.line(DANGER, 3);
  }
}

function pointPos(c: CapitalState, p: HardpointState): Vec3 {
  const l = rotate(c.rot, p.localPos);
  return [c.pos[0] + l[0], c.pos[1] + l[1], c.pos[2] + l[2]];
}
