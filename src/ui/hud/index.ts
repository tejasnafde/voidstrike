// The flight HUD, drawn on one canvas so nothing on the page ever has to be laid
// out again. It is one instrument: an eight-sided gauge ring round the gunsight,
// with your ship on the left, its speed on the right, missiles below and warnings
// above. Only the match itself (score, flagships, kills) sits at the screen edge.

import { ARENA_RADIUS, isBossWave, LAST_LIGHT, LAST_WING, TEAM_NAMES, TEAM_SIZE } from '../../shared/constants';
import { REACTOR } from '../../shared/map';
import { FLARE, LASER, SHIP_STATS, shipRadius } from '../../shared/ships';
import type { BindingAction, CapitalState, FrameResult, GameMode, GameSession, HardpointKind, HardpointState, InputSource, MomentumState, ShipState, SimEvent, Team, UIDeps, Vec3, WaveState, WorldState } from '../../shared/types';
import { CLASS_NAMES } from '../board';
import { h } from '../dom';
import { labelFor } from '../labels';
import { FLAGSHIP_BOXES, FLAGSHIP_MARKS } from '../plans';
import { captionSide, clamp, clock, dist, HIT_RING, hitWidth, leadPointInto, metres, MISSILE_RING, type MissileRefusal, missileRefusal, overlaps, radarPointInto, RING, rotateInto, screenAngle, toLocalInto } from './math';
import { isOccluded } from './occlusion';
import { DANGER, INK, Pen, sideOf } from './pen';

const TAN = Math.SQRT2 - 1; // tan(22.5 deg), half the side of an octagon with inner radius 1
const FEED_LIFE = 7;
const FEED_MAX = 5;
const HIT_LIFE = 0.9;
const REFUSED_LIFE = 1;
const BANNER_SEC = 2.4;
const RADAR_RANGE = 3200;
/** Full deflection of the mouse's virtual stick, in design pixels from the sight. */
const STICK_RING = 84;

const POINT_NAMES: Readonly<Record<HardpointKind, string>> = { turret: 'Turret', shieldgen: 'Shield generator', engine: 'Engine', bridge: 'Bridge' };
const HIT_K = [-1, -0.33, 0.33, 1] as const;
const LOCK_CORNERS = [1, 3, 5, 7] as const;
const RADAR_TICKS: readonly (readonly [number, number])[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const FLASH_SIGNS: readonly (readonly [number, number])[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const WARMUP_ROW: readonly (readonly [BindingAction, string])[] = [
  ['firePrimary', 'Fire'],
  ['fireSecondary', 'Missile'],
  ['boost', 'Boost'],
  ['evadeLeft', 'Evade'],
  ['flare', 'Flares'],
  ['cycleTarget', 'Next target'],
];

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

const STILL: Vec3 = [0, 0, 0];

/** What to do now, for a pilot of this team (null = spectator). */
export function orderFor(m: MomentumState, team: Team | null): string {
  if (m.attacker === null) return team === null ? 'Dogfight' : 'Win the dogfight';
  if (team === null) return `${TEAM_NAMES[m.attacker]} attack`;
  if (m.attacker === team) return m.finale ? 'Hit the reactor in their hangar' : 'Attack their flagship';
  return m.finale ? 'Defend our hangar' : 'Defend our flagship';
}

/** Write an octagon's 8 vertices into a flat 16-number buffer, clockwise from top-left. */
function writeOctagon(buf: Float64Array, x: number, y: number, r: number): void {
  const s = r * TAN;
  buf[0] = x - s; buf[1] = y - r;
  buf[2] = x + s; buf[3] = y - r;
  buf[4] = x + r; buf[5] = y - s;
  buf[6] = x + r; buf[7] = y + s;
  buf[8] = x + s; buf[9] = y + r;
  buf[10] = x - s; buf[11] = y + r;
  buf[12] = x - r; buf[13] = y + s;
  buf[14] = x - r; buf[15] = y - s;
}

/** Write one flank of the ring (4 points, bottom end first) into a flat 8-number buffer. */
function writeFlank(buf: Float64Array, x: number, y: number, r: number, side: 1 | -1): void {
  const s = r * TAN;
  const m = (r + s) / 2;
  buf[0] = x + side * m; buf[1] = y + m;
  buf[2] = x + side * r; buf[3] = y + s;
  buf[4] = x + side * r; buf[5] = y - s;
  buf[6] = x + side * m; buf[7] = y - m;
}

function shipById(state: WorldState, id: number | null): ShipState | undefined {
  if (id === null || id < 0) return undefined;
  const direct = state.ships[id];
  if (direct && direct.id === id) return direct;
  for (let i = 0; i < state.ships.length; i++) {
    const s = state.ships[i]!;
    if (s.id === id) return s;
  }
  return undefined;
}

function aliveOn(state: WorldState, team: Team): number {
  let n = 0;
  for (let i = 0; i < state.ships.length; i++) if (state.ships[i]!.alive && state.ships[i]!.team === team) n++;
  return n;
}

export class Hud {
  readonly el: HTMLCanvasElement;
  private readonly pen: Pen;
  private w = 0;
  private hgt = 0;
  private dpr = 1;
  private time = 0;
  private feed: FeedLine[] = [];
  private hits: { angle: number; age: number; weight: number }[] = [];
  private hitMark = 9;
  private killMark = 9;
  private say: { text: string; color: string; age: number } | null = null;
  /** A moment of Last Light in large letters: a wave begins or is cleared. */
  private banner: { text: string; color: string; age: number } | null = null;
  private downBy = '';
  /** Why the last missile press did nothing, shown under the sight for a moment. */
  private refused: MissileRefusal | null = null;
  private refusedAge = 0;
  private missileHeld = false;
  /** Damage shows as a pale stretch that drains after the bar has moved. */
  private ghost = { hull: 1, shield: 1 };
  private sightY = 0;
  private dirty = false;
  private readonly off = new AbortController();

  // Offscreen cached layers for HUD chrome that only changes infrequently or on resize.
  private readonly topCanvas: HTMLCanvasElement;
  private readonly topPen: Pen;
  private topW = 0;
  private topH = 0;
  private topValid = false;
  private topPhase = '';
  private topClock = -1;
  private topS0 = -1;
  private topS1 = -1;
  private topMeTeam = -2;
  private topMode = '';
  private topLimit = -1;
  private topCapSig = 0;
  private topBar = NaN;
  private topOrder = '';
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarPen: Pen;
  private readonly radarFullCanvas: HTMLCanvasElement;
  private readonly radarFullPen: Pen;
  private radarSize = 0;
  private radarReady = false;
  private radarFullReady = false;
  private radarAcc = 1;

  // Offscreen cache for the gauge ring (hull/shield/speed/boost/missiles/text/hit arcs), updated at <= 60 Hz.
  private readonly ringCanvas: HTMLCanvasElement;
  private readonly ringPen: Pen;
  private ringW = 0;
  private ringH = 0;
  private ringReady = false;
  private ringAcc = 1;

  // 60 Hz cache for line-of-sight occlusion queries so high-refresh frames do not repeat map raycasts.
  private readonly occCache = new Map<number, boolean>();
  private occTick = -1;
  private occAcc = 1;

  // Scratch buffers reused every frame to keep GC quiet.
  private readonly vNose: Vec3 = [0, 0, 0];
  private readonly vProj: Vec3 = [0, 0, 0];
  private readonly vLocal: Vec3 = [0, 0, 0];
  private readonly vLead: Vec3 = [0, 0, 0];
  private readonly vPt: Vec3 = [0, 0, 0];
  private readonly vTargetPos: Vec3 = [0, 0, 0];
  private readonly radarOut: [number, number] = [0, 0];
  private readonly sightPt: [number, number] = [0, 0];
  private readonly leftFlank = new Float64Array(8);
  private readonly leftOutFlank = new Float64Array(8);
  private readonly rightFlank = new Float64Array(8);
  private readonly rightOutFlank = new Float64Array(8);
  private readonly octBuf = new Float64Array(16);
  /** Where the target's bracket and caption stand this frame: [left, top, right, bottom], empty if nowhere. */
  private readonly captionBox = new Float64Array(4);
  private readonly targetBuf: Target = {
    id: -1, name: '', sub: '', team: 0, pos: STILL, vel: STILL, radius: 0, hull: 0, shield: null,
  };

  // Cached formatted labels for values that change infrequently.
  private lastClockSec = -1;
  private lastClockStr = '0:00';
  private lastScore0 = -1;
  private lastScore0Str = '0';
  private lastScore1 = -1;
  private lastScore1Str = '0';
  private lastHull = -1;
  private lastHullStr = '0';
  private lastShield = -1;
  private lastShieldStr = '0';
  private lastSpeed = -1;
  private lastSpeedStr = '0';
  private lastPing = -1;
  private lastPingStr = '0 ms';

  constructor(
    private readonly project: UIDeps['project'],
    private readonly input: InputSource,
  ) {
    this.el = h('canvas.hud');
    this.pen = new Pen(this.el.getContext('2d')!);
    this.topCanvas = document.createElement('canvas');
    this.topPen = new Pen(this.topCanvas.getContext('2d')!);
    this.radarCanvas = document.createElement('canvas');
    this.radarPen = new Pen(this.radarCanvas.getContext('2d')!);
    this.radarFullCanvas = document.createElement('canvas');
    this.radarFullPen = new Pen(this.radarFullCanvas.getContext('2d')!);
    this.ringCanvas = document.createElement('canvas');
    this.ringPen = new Pen(this.ringCanvas.getContext('2d')!);
    window.addEventListener('resize', () => this.resize(), { signal: this.off.signal });
    this.resize();
  }

  /** Clear cached text widths after custom fonts load. */
  onFontsReady(): void {
    this.pen.clearWidths();
    this.topPen.clearWidths();
    this.ringPen.clearWidths();
    this.topValid = false;
    this.ringReady = false;
  }

  private resize(): void {
    this.w = window.innerWidth;
    this.hgt = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    const u = Math.max(0.72, Math.min(this.w / 1440, this.hgt / 900));
    this.el.width = Math.round(this.w * dpr);
    this.el.height = Math.round(this.hgt * dpr);
    this.pen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.pen.resetState(u);
    this.pen.c.lineJoin = 'miter';
    this.pen.c.lineCap = 'butt';

    // Top match bar cache (scores, clock, flagships), sized in exact device pixels for 1:1 blit.
    const topPxW = Math.max(1, Math.round(Math.min(this.w, Math.ceil(720 * u)) * dpr));
    const topPxH = Math.max(1, Math.round(Math.ceil(116 * u) * dpr));
    this.topCanvas.width = topPxW;
    this.topCanvas.height = topPxH;
    this.topW = topPxW / dpr;
    this.topH = topPxH / dpr;
    this.topPen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.topPen.resetState(u);
    this.topPen.c.lineJoin = 'miter';
    this.topPen.c.lineCap = 'butt';
    this.topValid = false;

    // Static radar background cache + 60 Hz composite cache (exact device pixels).
    const radarPx = Math.max(1, Math.round(Math.ceil(76 * u) * 2 * dpr));
    this.radarCanvas.width = radarPx;
    this.radarCanvas.height = radarPx;
    this.radarFullCanvas.width = radarPx;
    this.radarFullCanvas.height = radarPx;
    this.radarSize = radarPx / dpr;
    this.radarPen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.radarPen.resetState(u);
    this.radarPen.c.lineJoin = 'miter';
    this.radarPen.c.lineCap = 'butt';
    this.radarFullPen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.radarFullPen.resetState(u);
    this.radarFullPen.c.lineJoin = 'miter';
    this.radarFullPen.c.lineCap = 'butt';
    this.radarReady = false;
    this.radarFullReady = false;

    // 60 Hz gauge ring cache (flanks, hull/shield/speed/boost labels, missiles, evade, hit arcs).
    const ringPxW = Math.max(1, Math.round(Math.ceil(580 * u) * dpr));
    const ringPxH = Math.max(1, Math.round(Math.ceil(472 * u) * dpr));
    this.ringCanvas.width = ringPxW;
    this.ringCanvas.height = ringPxH;
    this.ringW = ringPxW / dpr;
    this.ringH = ringPxH / dpr;
    this.ringPen.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ringPen.resetState(u);
    this.ringPen.c.lineJoin = 'miter';
    this.ringPen.c.lineCap = 'butt';
    this.ringReady = false;

    this.sightY = this.hgt / 2;
    this.dirty = false;
  }

  /** Forget the last match. */
  reset(): void {
    this.feed.length = 0;
    this.hits.length = 0;
    this.say = this.banner = null;
    this.downBy = '';
    this.refused = null;
    this.missileHeld = false;
    this.hitMark = this.killMark = 9;
    this.ghost.hull = 1;
    this.ghost.shield = 1;
    this.topValid = false;
    this.radarFullReady = false;
    this.ringReady = false;
    this.occCache.clear();
    this.occTick = -1;
    this.clear();
  }

  clear(): void {
    if (!this.dirty) return;
    this.pen.c.clearRect(0, 0, this.w, this.hgt);
    this.dirty = false;
  }

  dispose(): void {
    this.off.abort();
  }

  // ------------------------------------------------------------------ events

  private nameOf(state: WorldState, id: number): { name: string; team: Team } | null {
    const ship = shipById(state, id);
    if (ship) return ship;
    for (let i = 0; i < state.capitals.length; i++) {
      const c = state.capitals[i]!;
      for (let j = 0; j < c.hardpoints.length; j++) {
        if (c.hardpoints[j]!.id === id) return { name: 'Flagship guns', team: c.team };
      }
    }
    return null;
  }

  private posOf(state: WorldState, id: number): Vec3 | null {
    const ship = shipById(state, id);
    if (ship) return ship.pos;
    for (let i = 0; i < state.capitals.length; i++) {
      const c = state.capitals[i]!;
      for (let j = 0; j < c.hardpoints.length; j++) {
        const p = c.hardpoints[j]!;
        if (p.id === id) return pointPosInto(c, p, this.vPt);
      }
    }
    return null;
  }

  private announce(text: string, color = INK): void {
    this.say = { text, color, age: 0 };
  }

  /** Events must arrive even while a menu covers the HUD. */
  take(events: readonly SimEvent[], state: WorldState, me: ShipState | undefined): void {
    for (let idx = 0; idx < events.length; idx++) {
      const e = events[idx]!;
      if (e.type === 'kill') {
        const victim = this.nameOf(state, e.victimId);
        if (!victim) continue;
        const crash = e.killerId === e.victimId;
        const killer = crash ? null : this.nameOf(state, e.killerId);
        const mine = !!me && (e.killerId === me.id || e.victimId === me.id);
        this.feed.unshift({ by: killer?.name ?? '', byTeam: killer?.team ?? victim.team, who: victim.name, whoTeam: victim.team, mine, age: 0 });
        if (this.feed.length > FEED_MAX) this.feed.length = FEED_MAX;
        if (me && e.victimId === me.id) this.downBy = killer ? `Shot down by ${killer.name}` : 'You crashed';
        else if (me && e.killerId === me.id) {
          this.killMark = 0;
          this.announce(`${victim.name} destroyed`);
        }
      } else if (e.type === 'hit' && me) {
        if (e.byId === me.id && e.targetId !== me.id) this.hitMark = 0;
        // Wasted shots: say why, without talking over anything else.
        if (e.byId === me.id && e.targetId >= 100 && e.onShield && !this.say) {
          const m = state.momentum;
          if (state.wave) this.announce('Their flagship cannot be hurt');
          else if (m?.attacker !== me.team) this.announce('Flagship sealed until we attack');
          else this.announce(m!.finale ? 'Reactor: shoot from inside the hangar' : 'Hull sealed: destroy the generators');
        }
        if (e.targetId === me.id && e.byId !== me.id) {
          const from = this.posOf(state, e.byId) ?? e.pos;
          toLocalInto(me.pos, me.rot, from, this.vLocal);
          this.hits.push({ angle: screenAngle(this.vLocal), age: 0, weight: clamp(e.damage / 30, 0.4, 1) });
          if (this.hits.length > 6) this.hits.shift();
        }
      } else if (e.type === 'explode' && e.what === 'hardpoint') {
        let cap: CapitalState | undefined;
        let point: HardpointState | undefined;
        for (let i = 0; i < state.capitals.length; i++) {
          const c = state.capitals[i]!;
          for (let j = 0; j < c.hardpoints.length; j++) {
            const p = c.hardpoints[j]!;
            if (p.id === e.id) {
              cap = c;
              point = p;
              break;
            }
          }
          if (cap) break;
        }
        if (!cap || point?.kind !== 'shieldgen') continue;
        let left = 0;
        for (let j = 0; j < cap.hardpoints.length; j++) {
          const p = cap.hardpoints[j]!;
          if (p.kind === 'shieldgen' && p.alive) left++;
        }
        const whose = me ? (cap.team === me.team ? 'Our flagship' : 'Enemy flagship') : `${TEAM_NAMES[cap.team]} flagship`;
        this.announce(left ? `${whose}: ${left} generator${left > 1 ? 's' : ''} left` : `${whose}: hull open`, sideOf(cap.team));
      } else if (e.type === 'momentum') {
        // What happened; the order under the bar says what to do.
        if (e.attacker === null) this.announce('Attack over');
        else this.announce(e.finale ? 'Reactor open' : 'Attack begins', sideOf(e.attacker));
      } else if (e.type === 'wave') {
        const foe = state.wave?.side === 0 ? 1 : 0;
        if (e.cleared) this.banner = { text: 'WAVE CLEARED', color: INK, age: 0 };
        else this.banner = { text: `WAVE ${e.n}${isBossWave(e.n) ? ': BOSS' : ''}`, color: sideOf(foe), age: 0 };
      } else if (e.type === 'phase' && e.phase === 'battle') {
        this.feed.length = 0;
      } else if (e.type === 'spawn' && e.shipId === me?.id) {
        this.ghost.hull = 1;
        this.ghost.shield = 1;
      }
    }
  }

  // ------------------------------------------------------------------- frame

  draw(frame: FrameResult, session: GameSession, dt: number, rules: MatchRules, watchId: number | null = null): void {
    const { state } = frame;
    const { pen } = this;
    const { u } = pen;
    const me = shipById(state, session.localShipId);
    this.time += dt;
    this.hitMark += dt;
    this.killMark += dt;
    this.radarAcc += dt;
    this.ringAcc += dt;
    this.occAcc += dt;
    if (state.tick !== this.occTick || this.occAcc >= 1 / 60) {
      this.occCache.clear();
      this.occTick = state.tick;
      this.occAcc = 0;
    }

    // Compact feed and hits in place (zero array allocations).
    let keepFeed = 0;
    for (let i = 0; i < this.feed.length; i++) {
      const f = this.feed[i]!;
      f.age += dt;
      if (f.age < FEED_LIFE) this.feed[keepFeed++] = f;
    }
    this.feed.length = keepFeed;

    let keepHits = 0;
    for (let i = 0; i < this.hits.length; i++) {
      const x = this.hits[i]!;
      x.age += dt;
      if (x.age < HIT_LIFE) this.hits[keepHits++] = x;
    }
    this.hits.length = keepHits;

    if (this.say && (this.say.age += dt) > 2.6) this.say = null;
    if (this.banner && (this.banner.age += dt) > BANNER_SEC) this.banner = null;

    this.noteMissilePress(state, me, dt);

    pen.c.clearRect(0, 0, this.w, this.hgt);
    this.dirty = true;
    const cx = this.w / 2;
    this.drawMatch(state, rules, me);
    this.drawFeed();
    if (session.role === 'client') {
      const ping = Math.round(session.pingMs);
      if (ping !== this.lastPing) {
        this.lastPing = ping;
        this.lastPingStr = `${ping} ms`;
      }
      const slow = session.pingMs > 140;
      pen.text(this.lastPingStr, this.w - 34 * u, this.hgt - 30 * u, 14, slow ? DANGER : INK, 'right', 'text', slow ? 1 : 0.7);
    }

    if (me?.alive && state.phase !== 'ended') {
      rotateInto(me.rot, 0, 0, -1000, this.vNose);
      this.vProj[0] = me.pos[0] + this.vNose[0];
      this.vProj[1] = me.pos[1] + this.vNose[1];
      this.vProj[2] = me.pos[2] + this.vNose[2];
      const p = this.project(this.vProj);
      if (p.behind) {
        this.sightPt[0] = cx;
        this.sightPt[1] = this.hgt / 2;
      } else {
        this.sightPt[0] = p.x;
        this.sightPt[1] = p.y;
      }
      // The ring is a dial to read, so it only drifts after the sight.
      this.sightY += (clamp(this.sightPt[1], this.hgt * 0.3, this.hgt * 0.6) - this.sightY) * Math.min(1, dt * 2.5);
      const target = this.findTarget(state, me);
      if (state.phase === 'battle') this.drawShips(state, me, target);
      this.captionBox.fill(0);
      if (target) this.drawTarget(me, target, session, this.sightPt);
      // After the target: its caption wins the space.
      if (state.phase === 'battle') this.drawObjectives(state, me, rules, target);
      this.drawRing(state, me, cx, this.sightY, dt);
      const stick = this.input.mouseStick;
      if (stick) this.drawStick(this.sightPt, stick);
      this.drawSight(me, this.sightPt);
      if (state.phase === 'battle') this.drawRadar(state, me, cx, this.hgt - 92 * u, target);
      const mp = me.pos;
      if (mp[0] * mp[0] + mp[1] * mp[1] + mp[2] * mp[2] > (ARENA_RADIUS * 0.96) ** 2) {
        pen.text('Leaving the battle. Turning back.', cx, this.sightY + (RING + 58) * u, 17, DANGER, 'center');
      }
    } else if (me && !me.alive && state.phase === 'battle') {
      const watched = shipById(state, watchId);
      if (watched) this.drawShips(state, watched, null);
      if (state.round || state.wave?.lives === 0) this.drawOut(state, watched, cx);
      else this.drawDown(me, cx);
    } else if (!me) {
      this.drawShips(state, null, null);
    }

    if (state.phase === 'warmup') this.drawWarmup(state, me, cx);
    if (state.phase === 'roundover') this.drawRound(state, me, cx);
    else if (state.phase === 'ended') this.drawVerdict(state, me, cx);
    else if (this.say && me?.alive) {
      const { text, color, age } = this.say;
      // The ring climbs when the nose does: never over the top bar.
      pen.text(text, cx, Math.max(this.sightY - (RING + 34) * u, 126 * u), 19, color, 'center', 'strong', clamp((2.6 - age) * 3, 0, 1));
    }
    if (this.banner && state.phase === 'battle') {
      const { text, color, age } = this.banner;
      // Above the ring, whose numbers still show.
      pen.text(text, cx, this.hgt * 0.27, 72, color, 'center', 'hull', clamp((BANNER_SEC - age) * 3, 0, 1));
    }
    if (session.notice) this.drawNotice(session.notice.text, cx);
  }

  /** A fresh press that cannot launch says why. The hint goes early once its reason is gone. */
  private noteMissilePress(state: WorldState, me: ShipState | undefined, dt: number): void {
    const held = !!me?.lastInput?.fireSecondary;
    const pressed = held && !this.missileHeld;
    this.missileHeld = held;
    this.refusedAge += dt;
    if (!me?.alive || state.phase !== 'battle') {
      this.refused = null;
      return;
    }
    if (!pressed && !this.refused) return;
    const why = missileRefusal(me);
    if (pressed) {
      this.refused = why;
      this.refusedAge = 0;
    } else if (why !== this.refused || this.refusedAge > REFUSED_LIFE) this.refused = null;
  }

  // -------------------------------------------------------- score, flagships

  private drawMatch(state: WorldState, rules: MatchRules, me: ShipState | undefined): void {
    const { wave } = state;
    const boss = wave && state.ships.find((s) => s.scale && s.alive);
    const clockSec = state.phase === 'battle' && !wave ? Math.max(0, Math.ceil(state.timeLeft)) : 0;
    const meTeam = me ? me.team : -1;
    let capSig = 0;
    if (rules.mode === 'fleet' || wave) {
      for (let i = 0; i < state.capitals.length; i++) {
        const c = state.capitals[i]!;
        // Quantize to displayed precision: hull percentage (ceil(frac * 100)), alive, shielded, and shieldgen hp/alive.
        let h = ((c.alive ? 1 : 0) | (c.shielded ? 2 : 0)) + Math.ceil((c.hull / c.hullMax) * 1000) * 4;
        for (let j = 0; j < c.hardpoints.length; j++) {
          const p = c.hardpoints[j]!;
          h = (Math.imul(h, 31) + (p.alive ? Math.round((p.hp / p.hpMax) * 100) + 1 : 0)) | 0;
        }
        capSig = (Math.imul(capSig, 131) + h) | 0;
      }
    } else if (state.round) {
      capSig = state.round.n * 256 + aliveOn(state, 0) * 16 + aliveOn(state, 1);
    }
    // All that the top of Last Light shows besides the flagship.
    if (wave) for (const v of [wave.n, wave.left, wave.lives, Math.ceil(wave.pause), boss ? 1 + Math.ceil((boss.hull / boss.hullMax) * 120) : 0, boss ? Math.ceil((boss.shield / boss.shieldMax) * 120) : 0]) capSig = (Math.imul(capSig, 131) + v) | 0;
    const m = rules.mode === 'fleet' ? state.momentum : undefined;
    // To the pixel the bar is drawn with, so it does not redraw the picture every tick.
    const bar = m ? Math.round((m.attacker === null ? m.bar : m.strength) * 120) : 0;
    const order = m ? orderFor(m, me?.team ?? null) : '';
    if (
      !this.topValid ||
      this.topBar !== bar ||
      this.topOrder !== order ||
      this.topPhase !== state.phase ||
      this.topClock !== clockSec ||
      this.topS0 !== state.score[0] ||
      this.topS1 !== state.score[1] ||
      this.topMeTeam !== meTeam ||
      this.topMode !== rules.mode ||
      this.topLimit !== rules.killLimit ||
      this.topCapSig !== capSig
    ) {
      this.topValid = true;
      this.topPhase = state.phase;
      this.topClock = clockSec;
      this.topS0 = state.score[0];
      this.topS1 = state.score[1];
      this.topMeTeam = meTeam;
      this.topMode = rules.mode;
      this.topLimit = rules.killLimit;
      this.topCapSig = capSig;
      this.topBar = bar;
      this.topOrder = order;
      const pen = this.topPen;
      const { u } = pen;
      pen.c.clearRect(0, 0, this.topW + 1, this.topH + 1);
      const cx = this.topW / 2;
      const y = 52 * u;
      const last = state.phase === 'battle' && !wave && state.timeLeft <= 30;
      let label: string;
      if (wave && state.phase !== 'warmup') {
        label = `WAVE ${wave.n}`;
      } else if (state.phase === 'warmup') {
        label = 'LAUNCH';
      } else if (state.phase === 'roundover') {
        label = `ROUND ${state.round?.n ?? ''}`;
      } else {
        if (clockSec !== this.lastClockSec) {
          this.lastClockSec = clockSec;
          this.lastClockStr = clock(clockSec);
        }
        label = this.lastClockStr;
      }
      pen.text(label, cx, y, state.phase === 'warmup' || state.phase === 'roundover' || wave ? 22 : 30, last ? DANGER : INK, 'center', 'hull');

      if (state.score[0] !== this.lastScore0) {
        this.lastScore0 = state.score[0];
        this.lastScore0Str = String(state.score[0]);
      }
      if (state.score[1] !== this.lastScore1) {
        this.lastScore1 = state.score[1];
        this.lastScore1Str = String(state.score[1]);
      }

      if (wave) this.drawWave(pen, state, wave, boss, me, cx, y);
      else for (let team = 0 as Team; team < 2; team = (team + 1) as Team) {
        const side = team ? 1 : -1;
        const scoreStr = team ? this.lastScore1Str : this.lastScore0Str;
        const x = cx + side * 74 * u;
        pen.text(scoreStr, x, y, 30, sideOf(team), team ? 'left' : 'right', 'hull');
        // A short bar under the side you fly for.
        if (me?.team === team) {
          const wide = pen.width(scoreStr, 30, 'hull');
          pen.seg(x, y + 11 * u, x + side * wide, y + 11 * u);
          pen.line(sideOf(team), 3);
        }
      }
      if (wave) {
        // Drawn above.
      } else if (rules.mode === 'dogfight') {
        pen.text(`First to ${rules.killLimit}`, cx, y + 24 * u, 14, INK, 'center', 'text', 0.85);
      } else if (state.round) {
        pen.text(state.phase === 'roundover' ? `First to ${LAST_WING.wins}` : `Round ${state.round.n}, first to ${LAST_WING.wins}`, cx, y + 26 * u, 14, INK, 'center', 'text', 0.85);
        // One lamp for each ship of a side: filled while it flies.
        for (const team of [0, 1] as const) {
          const alive = aliveOn(state, team);
          for (let i = 0; i < TEAM_SIZE; i++) {
            pen.octagon(cx + (team ? 1 : -1) * (130 + i * 20) * u, y - 10 * u, 6.5 * u);
            if (i < alive) pen.fill(sideOf(team));
            else pen.line(sideOf(team), 1.4, 0.45);
          }
        }
      } else {
        for (let i = 0; i < state.capitals.length; i++) {
          const c = state.capitals[i]!;
          const open = state.phase === 'battle' && !!m && m.attacker !== null && m.attacker !== c.team;
          this.drawFlagship(pen, c, cx + (c.team ? 1 : -1) * 250 * u, 44 * u, open);
        }
        if (m && state.phase === 'battle') this.drawMomentum(pen, m, order, cx, 78 * u);
      }
    }
    const g = this.pen.c;
    const dx = Math.round((this.el.width - this.topCanvas.width) / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.topCanvas, dx, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Last Light: our flagship and lives on our side, the enemies left on the other, and the boss in the middle. */
  private drawWave(pen: Pen, state: WorldState, wave: WaveState, boss: ShipState | undefined, me: ShipState | undefined, cx: number, y: number): void {
    const { u } = pen;
    const us = wave.side;
    const foe: Team = us === 0 ? 1 : 0;
    const count = (team: Team, n: number, label: string): void => {
      const x = cx + (team ? 1 : -1) * 92 * u;
      pen.text(String(n), x, y, 30, sideOf(team), team ? 'left' : 'right', 'hull');
      pen.text(label, x, y + 20 * u, 14, INK, team ? 'left' : 'right', 'text', 0.9);
    };
    count(us, wave.lives, wave.lives === 1 ? 'life left' : 'lives left');
    count(foe, wave.left, wave.left === 1 ? 'enemy left' : 'enemies left');
    this.drawFlagship(pen, state.capitals[us]!, cx + (us ? 1 : -1) * 270 * u, 44 * u, state.phase === 'battle');
    pen.text(wave.pause > 0 ? `Next in ${Math.ceil(wave.pause)}` : `of ${LAST_LIGHT.waves}`, cx, y + 20 * u, 14, INK, 'center', 'text', 0.9);
    if (!boss) return;
    const half = 120 * u;
    const by = y + 36 * u;
    const bar = (at: number, frac: number, color: string, wide: number): void => {
      pen.seg(cx - half, at, cx + half, at);
      pen.line(INK, wide, 0.28);
      if (frac <= 0) return;
      pen.seg(cx - half, at, cx - half + half * 2 * frac, at);
      pen.line(color, wide);
    };
    bar(by, boss.shield / boss.shieldMax, INK, 3);
    bar(by + 6 * u, boss.hull / boss.hullMax, sideOf(foe), 6);
    pen.text(`Boss ${boss.name}`, cx, by + 26 * u, 17, me?.team === foe ? INK : sideOf(foe), 'center', 'strong');
  }

  /** Contest: the lead runs from the middle to one end. Attack: a full bar in the attacker's colour that runs out. */
  private drawMomentum(pen: Pen, m: MomentumState, order: string, x: number, y: number): void {
    const { u } = pen;
    const half = 120 * u;
    pen.seg(x - half, y, x + half, y);
    pen.line(INK, 6, 0.28);
    if (m.attacker === null) {
      // Team 0 stands on the left of the clock, so its lead runs to the left.
      if (m.bar !== 0) {
        pen.seg(x, y, x - half * m.bar, y);
        pen.line(sideOf(m.bar > 0 ? 0 : 1), 6);
      }
      pen.seg(x, y - 6 * u, x, y + 6 * u);
      pen.line(INK, 2);
    } else {
      pen.seg(x - half * m.strength, y, x + half * m.strength, y);
      pen.line(sideOf(m.attacker), 6);
    }
    pen.text(order, x, y + 24 * u, 17, m.attacker === null ? INK : sideOf(m.attacker), 'center', 'strong');
  }

  /** Plan of the flagship lying on its side, bow to the clock, with a mark for every hardpoint. */
  private drawFlagship(pen: Pen, c: CapitalState, x: number, y: number, open: boolean): void {
    const { u } = pen;
    const g = pen.c;
    const k = 0.18 * u;
    const dir = c.team ? -1 : 1;
    const kd = k * dir;
    const ky = k * 0.62;
    const color = sideOf(c.team);

    g.beginPath();
    for (let i = 0; i < FLAGSHIP_BOXES.length; i++) {
      const b = FLAGSHIP_BOXES[i]!;
      const x0 = x - b[1] * kd;
      const y0 = y + b[0] * ky;
      const x1 = x - (b[1] + b[3]) * kd;
      const y1 = y + (b[0] + b[2]) * ky;
      g.rect(x0 < x1 ? x0 : x1, y0 < y1 ? y0 : y1, Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    pen.setAlpha(c.alive ? 0.34 : 0.12);
    g.strokeStyle = '#05080a';
    g.lineWidth = 3 * u;
    g.stroke();
    pen.setAlpha(c.alive ? 0.42 : 0.15);
    g.fillStyle = color;
    g.fill();
    pen.resetState();

    let gens = 0;
    for (let i = 0; i < c.hardpoints.length; i++) {
      const p = c.hardpoints[i]!;
      if (p.kind === 'shieldgen' && p.alive) gens++;
      const m = FLAGSHIP_MARKS[i];
      if (!m) continue;
      const px = x - m.y * kd;
      const py = y + m.x * ky;
      if (p.kind === 'shieldgen') {
        const r = 5 * u;
        pen.octagon(px, py, r);
        if (!p.alive) {
          pen.line(INK, 1.2, 0.6);
          continue;
        }
        pen.fill(INK);
        const lost = 1 - p.hp / p.hpMax;
        if (lost > 0.02) {
          pen.fillRect(px - r, py - r, r * 2, r * 2 * lost, '#05080a', 1);
          pen.octagon(px, py, r);
          pen.line(INK, 1.2);
        }
        continue;
      }
      if (!p.alive || p.kind === 'engine') continue;
      const r = (p.kind === 'bridge' ? 2.2 : 1.5) * u;
      pen.fillRect(px - r, py - r, r * 2, r * 2, INK, 0.9);
    }

    const half = 74 * u;
    const by = y + 31 * u;
    const frac = c.hull / c.hullMax;
    const from = c.team ? x - half : x + half;
    pen.seg(x - half, by, x + half, by);
    pen.line(color, 1.2, 0.5);
    if (frac > 0) {
      pen.seg(from, by, from + (c.team ? 1 : -1) * half * 2 * frac, by);
      pen.line(color, 4, open || !c.alive ? 1 : 0.5);
    }
    const left = c.shielded ? (gens > 1 ? `${gens} generators` : `${gens} generator`) : `Hull ${Math.ceil(frac * 100)}%`;
    const text = !c.alive ? 'Destroyed' : open ? left : `${left}, sealed`;
    pen.text(text, from, by + 18 * u, 14, c.shielded || !c.alive ? INK : color, c.team ? 'left' : 'right', c.shielded ? 'text' : 'strong', c.shielded ? 0.95 : 1);
  }

  private drawFeed(): void {
    const { pen } = this;
    const { u } = pen;
    for (let i = 0; i < this.feed.length; i++) {
      const f = this.feed[i]!;
      const a = clamp((FEED_LIFE - f.age) * 2, 0, 1);
      const s = 1 - clamp(f.age * 7, 0, 1);
      const slide = s * s * 26 * u;
      const right = this.w - 34 * u + slide;
      const y = (44 + i * 25) * u;
      const wWho = pen.width(f.who, 16);
      const wBy = f.by ? pen.width(f.by, 16) : 0;
      const gap = 24 * u;
      const lost = f.by ? 0 : pen.width('crashed', 16, 'text') + 8 * u;
      if (f.mine) {
        const wide = wWho + lost + (f.by ? wBy + gap : 0) + 30 * u;
        pen.plate(right + 13 * u - wide, y - 17.5 * u, wide, 24 * u, '#05080a', 0.72 * a);
      }
      if (!f.by) {
        pen.text('crashed', right, y, 16, INK, 'right', 'text', a * 0.85);
        pen.text(f.who, right - lost, y, 16, sideOf(f.whoTeam), 'right', 'strong', a);
        continue;
      }
      pen.text(f.who, right, y, 16, sideOf(f.whoTeam), 'right', 'strong', a);
      // The cut: whoever stands left of it did it.
      const x = right - wWho - gap / 2;
      pen.seg(x + 2.6 * u, y - 13 * u, x - 1.8 * u, y + 2.5 * u);
      pen.line(INK, 2, a * 0.9);
      pen.text(f.by, right - wWho - gap, y, 16, sideOf(f.byTeam), 'right', 'strong', a);
    }
  }

  // ------------------------------------------------------- the ring and sight

  private drawGauge(pen: Pen, pts: Float64Array, v: number, wide: number, color: string, alpha = 1, was = v): void {
    pen.partFlat(pts, 4, 0, 1);
    pen.line(INK, 1, 0.34);
    if (was > v + 0.004) {
      pen.partFlat(pts, 4, v, was);
      pen.line(DANGER, wide, 0.75);
    }
    if (v > 0.002) {
      pen.partFlat(pts, 4, 0, v);
      pen.line(color, wide, alpha);
    }
  }

  private drawRing(state: WorldState, me: ShipState, x: number, y: number, dt: number): void {
    const { pen } = this;
    const { u } = pen;
    const st = SHIP_STATS[me.cls];
    const r = RING * u;
    const hull = clamp(me.hull / me.hullMax, 0, 1);
    const shield = clamp(me.shield / me.shieldMax, 0, 1);
    // Scale damage ghost drain by dt so drain speed is identical at 60 Hz and 180 Hz.
    this.ghost.hull = Math.max(hull, this.ghost.hull - 0.36 * dt);
    this.ghost.shield = Math.max(shield, this.ghost.shield - 0.6 * dt);

    if (!this.ringReady || this.ringAcc >= 1 / 60) {
      this.ringReady = true;
      this.ringAcc = 0;
      const rp = this.ringPen;
      const rx = this.ringW / 2;
      const ry = this.ringH / 2;
      rp.c.clearRect(0, 0, this.ringW + 1, this.ringH + 1);

      const low = hull < 0.3;
      const pulse = low ? 0.65 + 0.35 * Math.sin(this.time * 9) : 1;

      writeFlank(this.leftFlank, rx, ry, r, -1);
      writeFlank(this.leftOutFlank, rx, ry, r + 10 * u, -1);
      writeFlank(this.rightFlank, rx, ry, r, 1);
      writeFlank(this.rightOutFlank, rx, ry, r + 10 * u, 1);

      this.drawGauge(rp, this.leftFlank, hull, 5.5, low ? DANGER : INK, pulse, this.ghost.hull);
      this.drawGauge(rp, this.leftOutFlank, shield, 2.6, INK, 0.95, this.ghost.shield);

      const vx = me.vel[0];
      const vy = me.vel[1];
      const vz = me.vel[2];
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const top = st.boostSpeed;
      this.drawGauge(rp, this.rightOutFlank, clamp(speed / top, 0, 1), 2.6, INK, 0.95);
      const dry = !!me.boostLock || me.energy < 0.04;
      this.drawGauge(rp, this.rightFlank, me.energy, 5.5, dry ? DANGER : INK, me.boosting ? 1 : 0.8);
      // The notch is the speed the throttle asks for.
      const want = (st.minSpeed + (st.maxSpeed - st.minSpeed) * me.throttle) / top;
      this.notch(rp, this.rightOutFlank, rx, want, 1);

      const pad = 11 * u;
      const hullInt = Math.ceil(me.hull);
      if (hullInt !== this.lastHull) {
        this.lastHull = hullInt;
        this.lastHullStr = String(hullInt);
      }
      const shieldInt = Math.ceil(me.shield);
      if (shieldInt !== this.lastShield) {
        this.lastShield = shieldInt;
        this.lastShieldStr = String(shieldInt);
      }
      const speedInt = Math.round(speed);
      if (speedInt !== this.lastSpeed) {
        this.lastSpeed = speedInt;
        this.lastSpeedStr = String(speedInt);
      }

      const footX = this.leftOutFlank[0]!;
      const footY = this.leftOutFlank[1]!;
      const headX = this.leftOutFlank[6]!;
      const headY = this.leftOutFlank[7]!;
      rp.text(this.lastHullStr, footX - pad, footY + 17 * u, 21, low ? DANGER : INK, 'right');
      rp.text('Hull', footX - pad - rp.width(this.lastHullStr, 21) - 7 * u, footY + 17 * u, 14, INK, 'right', 'text', 0.95);
      rp.text(this.lastShieldStr, headX - pad, headY - 6 * u, 21, shield <= 0 ? DANGER : INK, 'right');
      rp.text('Shield', headX - pad - rp.width(this.lastShieldStr, 21) - 7 * u, headY - 6 * u, 14, INK, 'right', 'text', 0.95);

      const rfX = this.rightOutFlank[0]!;
      const rfY = this.rightOutFlank[1]!;
      const rhX = this.rightOutFlank[6]!;
      const rhY = this.rightOutFlank[7]!;
      rp.text(this.lastSpeedStr, rhX + pad, rhY - 6 * u, 21);
      const sw = rp.width(this.lastSpeedStr, 21);
      rp.text('m/s', rhX + pad + sw + 7 * u, rhY - 6 * u, 14, INK, 'left', 'text', 0.95);
      rp.text(dry ? 'Boost empty' : 'Boost', rfX + pad, rfY + 17 * u, 14, dry ? DANGER : INK, 'left', dry ? 'strong' : 'text', dry ? 1 : 0.95);

      this.drawMissiles(rp, me, rx, ry + r);

      // Danger: hits at the side they come from, inside the gauges so they never cover a number.
      for (let i = 0; i < this.hits.length; i++) {
        const hit = this.hits[i]!;
        const a = 1 - hit.age / HIT_LIFE;
        const rr = HIT_RING * u;
        const span = 0.13 + 0.12 * hit.weight;
        rp.c.beginPath();
        for (let j = 0; j < HIT_K.length; j++) {
          const ang = hit.angle + HIT_K[j]! * span;
          const hx = rx + Math.cos(ang) * rr;
          const hy = ry + Math.sin(ang) * rr;
          if (j === 0) rp.c.moveTo(hx, hy);
          else rp.c.lineTo(hx, hy);
        }
        rp.line(DANGER, hitWidth(hit.weight), a);
      }
    }

    const g = pen.c;
    const ix = Math.round(x * this.dpr - this.ringCanvas.width / 2);
    const iy = Math.round(y * this.dpr - this.ringCanvas.height / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.ringCanvas, ix, iy);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Homing missile warnings stay at display rate so world-space diamonds track cleanly.
    let nearest = Infinity;
    for (let i = 0; i < state.projectiles.length; i++) {
      const p = state.projectiles[i]!;
      if (p.kind !== 'missile' || p.targetId !== me.id || p.team === me.team) continue;
      const d = dist(p.pos, me.pos);
      if (d < nearest) nearest = d;
      const on = this.project(p.pos);
      if (!on.behind && this.inView(on.x, on.y)) {
        pen.diamond(on.x, on.y, 8 * u);
        pen.line(DANGER, 2);
      }
      toLocalInto(me.pos, me.rot, p.pos, this.vLocal);
      this.arrow(x, y, MISSILE_RING * u, screenAngle(this.vLocal), DANGER, true);
    }
    if (nearest < Infinity) {
      const beat = Math.sin(this.time * (nearest < 500 ? 26 : 13)) > -0.4;
      pen.text(`Missile ${metres(nearest)}`, x, y - r + 5 * u, 19, DANGER, 'center', 'strong', beat ? 1 : 0.55);
      // Only while it helps: gone once the missile is too close to fool.
      if (me.flares && !me.flareCooldown && nearest > FLARE.tooClose && nearest < FLARE.range) pen.text(`Flares: ${labelFor(this.input, 'flare')}`, x, y - r + 27 * u, 17, INK, 'center', 'strong');
    }
  }

  private notch(pen: Pen, pts: Float64Array, centerX: number, v: number, alpha: number): void {
    const at = clamp(v, 0.004, 0.996);
    const l0 = Math.hypot(pts[2]! - pts[0]!, pts[3]! - pts[1]!);
    const l1 = Math.hypot(pts[4]! - pts[2]!, pts[5]! - pts[3]!);
    const l2 = Math.hypot(pts[6]! - pts[4]!, pts[7]! - pts[5]!);
    let left = at * (l0 + l1 + l2);
    let i = 0;
    let l = l0;
    if (left > l0) {
      left -= l0;
      i = 1;
      l = l1;
      if (left > l1) {
        left -= l1;
        i = 2;
        l = l2;
      }
    }
    const x0 = pts[i * 2]!;
    const y0 = pts[i * 2 + 1]!;
    const x1 = pts[(i + 1) * 2]!;
    const y1 = pts[(i + 1) * 2 + 1]!;
    const dx = (x1 - x0) / l;
    const dy = (y1 - y0) / l;
    const px = x0 + dx * left;
    const py = y0 + dy * left;
    const out = Math.sign(pts[2]! - centerX);
    const nx = Math.abs(dy) * out;
    const ny = -Math.sign(dy || 1) * dx * out;
    const k = 9 * pen.u;
    pen.seg(px - nx * 2 * pen.u, py - ny * 2 * pen.u, px + nx * k, py + ny * k);
    pen.line(INK, 2.4, alpha);
  }

  /** Leaning strokes, one per missile; the next one fills as it is restocked. Chevrons: evade is ready. */
  private drawMissiles(pen: Pen, me: ShipState, x: number, y: number): void {
    const { u } = pen;
    const st = SHIP_STATS[me.cls];
    const step = 13 * u;
    const x0 = x - ((st.missiles - 1) * step) / 2;
    const tall = 17 * u;
    const lean = tall * 0.249;
    const halfLean = lean / 2;
    const yBot = y + tall / 2;

    if (me.missiles > 0) {
      pen.c.beginPath();
      const loaded = Math.min(me.missiles, st.missiles);
      for (let i = 0; i < loaded; i++) {
        const px = x0 + i * step;
        pen.addSeg(px - halfLean, yBot, px + halfLean, yBot - tall);
      }
      pen.line(INK, 5);
    }
    if (me.missiles < st.missiles) {
      pen.c.beginPath();
      for (let i = me.missiles; i < st.missiles; i++) {
        const px = x0 + i * step;
        pen.addSeg(px - halfLean, yBot, px + halfLean, yBot - tall);
      }
      pen.line(INK, 1.2, 0.4);
      if (me.missileReload !== undefined && me.missileReload > 0) {
        const px = x0 + me.missiles * step;
        const k = 1 - clamp(me.missileReload / st.missileReload, 0, 1);
        pen.seg(px - halfLean, yBot, px - halfLean + lean * k, yBot - tall * k);
        pen.line(INK, 2.4, 0.8);
      }
    }
    const ready = !me.evadeCooldown;
    const gap = ((st.missiles - 1) * step) / 2 + 25 * u;
    pen.c.beginPath();
    pen.c.moveTo(x - gap, y - 6 * u);
    pen.c.lineTo(x - (gap + 6 * u), y);
    pen.c.lineTo(x - gap, y + 6 * u);
    pen.c.moveTo(x + gap, y - 6 * u);
    pen.c.lineTo(x + (gap + 6 * u), y);
    pen.c.lineTo(x + gap, y + 6 * u);
    pen.line(INK, 2, ready ? 1 : 0.28);
    this.drawFlares(pen, me, x + gap + 24 * u, y);
  }

  /** To the right of the missiles: a pair of falling sparks for each burst of flares, filled and restocked as the missiles are. */
  private drawFlares(pen: Pen, me: ShipState, x0: number, y: number): void {
    const { u } = pen;
    const st = SHIP_STATS[me.cls];
    const have = me.flares ?? 0;
    const step = 16 * u;
    const top = y - 7 * u;
    /** Down to this share of the full height. */
    const pair = (i: number, k: number): void => {
      const x = x0 + i * step;
      pen.addSeg(x - 1.5 * u, top, x - (1.5 + 4 * k) * u, top + 14 * k * u);
      pen.addSeg(x + 1.5 * u, top, x + (1.5 + 4 * k) * u, top + 14 * k * u);
    };
    if (have > 0) {
      pen.c.beginPath();
      for (let i = 0; i < have; i++) pair(i, 1);
      pen.line(INK, 3.4);
    }
    if (have >= st.flares) return;
    pen.c.beginPath();
    for (let i = have; i < st.flares; i++) pair(i, 1);
    pen.line(INK, 1.2, 0.4);
    if (!me.flareReload) return;
    pen.c.beginPath();
    pair(have, 1 - clamp(me.flareReload / st.flareReload, 0, 1));
    pen.line(INK, 2.4, 0.8);
  }

  /** Where the mouse holds its virtual stick, so you see how hard the ship turns. Gone at the centre. */
  private drawStick(sight: readonly [number, number], stick: readonly [number, number]): void {
    const { pen } = this;
    const { u } = pen;
    const len = Math.hypot(stick[0], stick[1]);
    const show = Math.min(1, len * 5);
    if (show < 0.05) return;
    pen.octagon(sight[0], sight[1], STICK_RING * u);
    pen.line(INK, 1, 0.3 * show);
    const x = sight[0] + stick[0] * STICK_RING * u;
    const y = sight[1] + stick[1] * STICK_RING * u;
    // From outside the sight's own marks to the edge of the marker.
    const from = (28 * u) / len;
    const to = STICK_RING * u - (5 * u) / len;
    if (to * len > 28 * u) {
      pen.seg(sight[0] + stick[0] * from, sight[1] + stick[1] * from, sight[0] + stick[0] * to, sight[1] + stick[1] * to);
      pen.line(INK, 1, 0.45);
    }
    pen.octagon(x, y, 5 * u);
    pen.line(INK, 1.6, 0.9 * show);
  }

  private drawSight(me: ShipState, sight: readonly [number, number]): void {
    const { pen } = this;
    const { u } = pen;
    const x = sight[0];
    const y = sight[1];
    pen.c.beginPath();
    pen.addSeg(x - 24 * u, y, x - 11 * u, y);
    pen.addSeg(x + 11 * u, y, x + 24 * u, y);
    pen.addSeg(x, y + 11 * u, x, y + 18 * u);
    pen.line(INK, 2.2);
    pen.octagon(x, y, 1.9 * u);
    pen.fill(INK);

    // Guns: a bar under the sight that is only there while it says something.
    if (me.heat > 0.03 || me.overheated) {
      const half = 34 * u;
      const by = y + 34 * u;
      const hot = me.heat > 0.72 || me.overheated;
      pen.seg(x - half, by, x + half, by);
      pen.line(INK, 1, 0.35);
      pen.seg(x - half * me.heat, by, x + half * me.heat, by);
      pen.line(hot ? DANGER : INK, 3.4);
      if (me.overheated) pen.text('Guns too hot', x, by + 21 * u, 15, DANGER, 'center');
    }
    if (this.refused) pen.text(this.refused === 'NO MISSILES' && me.missileReload ? `NO MISSILES  NEXT IN ${Math.ceil(me.missileReload)} S` : this.refused, x, y + (me.overheated ? 82 : 66) * u, 19, DANGER, 'center', 'strong', clamp((REFUSED_LIFE - this.refusedAge) * 4, 0, 1));
    this.drawFlash(x, y, this.hitMark, 0.18, 8, 7, 2.2);
    this.drawFlash(x, y, this.killMark, 0.55, 13, 13, 4);
  }

  private drawFlash(x: number, y: number, age: number, life: number, from: number, len: number, wide: number): void {
    if (age > life) return;
    const { pen } = this;
    const { u } = pen;
    const k = age / life;
    const a = (from + k * 5) * u;
    const b = a + len * u;
    pen.c.beginPath();
    for (let i = 0; i < FLASH_SIGNS.length; i++) {
      const sx = FLASH_SIGNS[i]![0];
      const sy = FLASH_SIGNS[i]![1];
      pen.addSeg(x + sx * a, y + sy * a, x + sx * b, y + sy * b);
    }
    pen.line(INK, wide, 1 - k);
  }

  // ------------------------------------------------------- marks in the world

  private inView(x: number, y: number, pad = 0): boolean {
    return x > pad && x < this.w - pad && y > pad && y < this.hgt - pad;
  }

  /** Radius in pixels of something `radius` metres across at `pos`. */
  private spread(pos: Vec3, radius: number, me: ShipState | null, x: number, y: number): number {
    if (!me) return 0;
    rotateInto(me.rot, 0, radius, 0, this.vPt);
    this.vProj[0] = pos[0] + this.vPt[0];
    this.vProj[1] = pos[1] + this.vPt[1];
    this.vProj[2] = pos[2] + this.vPt[2];
    const q = this.project(this.vProj);
    return Math.hypot(q.x - x, q.y - y);
  }

  private occluded(key: number, from: Vec3, to: Vec3, skipCap = -1): boolean {
    const cached = this.occCache.get(key);
    if (cached !== undefined) return cached;
    const hit = isOccluded(from, to, skipCap);
    this.occCache.set(key, hit);
    return hit;
  }

  private drawShips(state: WorldState, me: ShipState | null, target: Target | null): void {
    const { pen } = this;
    const { u } = pen;
    for (let i = 0; i < state.ships.length; i++) {
      const s = state.ships[i]!;
      if (!s.alive || s === me || s.id === target?.id) continue;
      const p = this.project(s.pos);
      if (p.behind || !this.inView(p.x, p.y)) continue;
      const d = me ? dist(s.pos, me.pos) : 1500;
      const blocked = me !== null && this.occluded(s.id, me.pos, s.pos);
      const a = clamp(1.15 - d / 5000, 0.4, 1) * (blocked ? 0.28 : 1);
      const top = p.y - Math.min(60 * u, this.spread(s.pos, shipRadius(s), me, p.x, p.y)) - 9 * u;
      if (me && s.team === me.team) {
        // Friends: a flat dash, and a name only when they are close and in view.
        pen.seg(p.x - 6 * u, top, p.x + 6 * u, top);
        pen.line(sideOf(s.team), 2.4, a * 0.85);
        if (d < 700 && !blocked) pen.text(s.name, p.x, top - 7 * u, 13, sideOf(s.team), 'center', 'text', 0.9);
      } else {
        const k = (d < 900 ? 7.5 : 6) * u;
        pen.poly3(p.x - k, top - k, p.x, top, p.x + k, top - k);
        pen.line(sideOf(s.team), 2.6, a);
      }
    }
  }

  private drawObjectives(state: WorldState, me: ShipState, rules: MatchRules, target: Target | null): void {
    const { wave } = state;
    if (rules.mode !== 'fleet' && !wave) return;
    const { pen } = this;
    const { u } = pen;
    const m = state.momentum;
    const attacker = wave ? (wave.side === 0 ? 1 : 0) : (m?.attacker ?? null);
    // Nothing on either flagship can be hurt: no marks.
    if (attacker === null) return;
    const attacking = attacker === me.team;
    let foe: CapitalState | undefined;
    for (let i = 0; i < state.capitals.length; i++) {
      if (state.capitals[i]!.team !== attacker) {
        foe = state.capitals[i];
        break;
      }
    }
    if (!foe?.alive) return;
    const away = dist(foe.pos, me.pos);
    if (m?.finale) {
      rotateInto(foe.rot, REACTOR.localPos[0], REACTOR.localPos[1], REACTOR.localPos[2], this.vPt);
      for (let i = 0; i < 3; i++) this.vPt[i]! += foe.pos[i]!;
      const p = this.project(this.vPt);
      if (!p.behind && this.inView(p.x, p.y, 20 * u)) {
        pen.octagon(p.x, p.y, 10 * u);
        pen.line(sideOf(foe.team), 3);
        this.objectiveLabel(`Reactor ${metres(dist(this.vPt, me.pos))}`, p.x + 17 * u, p.y + 5 * u, 15, sideOf(foe.team), 1);
      }
      return;
    }
    if (away > 1600 || !attacking) {
      const p = this.project(foe.pos);
      if (!p.behind && this.inView(p.x, p.y, 40 * u)) {
        const a = this.occluded(foe.id, me.pos, foe.pos, foe.id) ? 0.35 : 1;
        pen.octagon(p.x, p.y, 7 * u);
        pen.line(sideOf(foe.team), 2, a);
        this.objectiveLabel(`${attacking ? 'Flagship' : 'Our flagship'} ${metres(away)}`, p.x + 14 * u, p.y + 5 * u, 14, sideOf(foe.team), a);
      }
      return;
    }
    // One caption at a time: a locked hardpoint already has its own.
    const quiet = target !== null && target.vel === STILL;
    const locked = quiet ? this.project(target.pos) : null;
    for (let i = 0; i < foe.hardpoints.length; i++) {
      const g = foe.hardpoints[i]!;
      if (!g.alive || g.id === target?.id || (foe.shielded ? g.kind !== 'shieldgen' : g.kind !== 'bridge' && g.kind !== 'engine')) continue;
      const pos = pointPosInto(foe, g, this.vPt);
      const p = this.project(pos);
      if (p.behind || !this.inView(p.x, p.y, 20 * u)) continue;
      if (locked && Math.abs(p.x - locked.x) < 200 * u && Math.abs(p.y - locked.y) < 30 * u) continue;
      const a = this.occluded(g.id, me.pos, pos, foe.id) ? 0.35 : 1;
      pen.octagon(p.x, p.y, 7 * u);
      pen.line(sideOf(foe.team), 2, a);
      if (!quiet) this.objectiveLabel(foe.shielded ? `Generator ${metres(dist(pos, me.pos))}` : POINT_NAMES[g.kind], p.x + 13 * u, p.y + 5 * u, 13, sideOf(foe.team), a);
    }
  }

  /** Left out while it would run into the target's bracket or caption. */
  private objectiveLabel(s: string, x: number, y: number, size: number, color: string, alpha: number): void {
    const { pen } = this;
    if (overlaps(this.captionBox, x, y - size * pen.u, x + pen.width(s, size, 'text'), y + 4 * pen.u)) return;
    pen.text(s, x, y, size, color, 'left', 'text', alpha);
  }

  private findTarget(state: WorldState, me: ShipState): Target | null {
    const id = me.lockTargetId;
    if (id < 0) return null;
    const s = shipById(state, id);
    if (s) {
      if (!s.alive) return null;
      const t = this.targetBuf;
      t.id = id;
      t.name = s.name;
      t.sub = s.scale ? 'Boss' : CLASS_NAMES[s.cls];
      t.team = s.team;
      t.pos = s.pos;
      t.vel = s.vel;
      t.radius = shipRadius(s);
      t.hull = s.hull / s.hullMax;
      t.shield = s.shield / s.shieldMax;
      return t;
    }
    for (let i = 0; i < state.capitals.length; i++) {
      const c = state.capitals[i]!;
      for (let j = 0; j < c.hardpoints.length; j++) {
        const p = c.hardpoints[j]!;
        if (p.id === id) {
          if (!p.alive) return null;
          const t = this.targetBuf;
          t.id = id;
          t.name = POINT_NAMES[p.kind];
          t.sub = 'Flagship';
          t.team = c.team;
          t.pos = pointPosInto(c, p, this.vTargetPos);
          t.vel = STILL;
          t.radius = p.kind === 'turret' ? 12 : 26;
          t.hull = p.hp / p.hpMax;
          t.shield = null;
          return t;
        }
      }
    }
    return null;
  }

  private drawTarget(me: ShipState, t: Target, session: GameSession, sight: readonly [number, number]): void {
    const { pen } = this;
    const { u } = pen;
    const color = sideOf(t.team);
    const d = dist(t.pos, me.pos);
    const p = this.project(t.pos);
    if (p.behind || !this.inView(p.x, p.y, 8 * u)) {
      toLocalInto(me.pos, me.rot, t.pos, this.vLocal);
      const a = screenAngle(this.vLocal);
      const x = this.w / 2;
      const r = (RING + 34) * u;
      this.arrow(x, this.sightY, r, a, color, false);
      const ca = Math.cos(a);
      const tx = x + ca * (r + 40 * u);
      const align = ca > 0.35 ? 'left' : ca < -0.35 ? 'right' : 'center';
      pen.text(metres(d), tx, this.sightY + Math.sin(a) * (r + 36 * u) + 5 * u, 15, color, align);
      return;
    }

    // Dim target bracket when solid map geometry sits between us and the target; hide the lead circle.
    const skipCap = t.sub === 'Flagship' ? (t.id >= 200 ? 200 : t.id >= 100 ? 100 : -1) : -1;
    const occluded = this.occluded(t.id, me.pos, t.pos, skipCap);
    const alpha = occluded ? 0.3 : 1;

    // Four cut corners. As the lock builds they grow along the sides until the shape closes.
    const r = clamp(this.spread(t.pos, t.radius, me, p.x, p.y) * 1.25, 17 * u, 92 * u);
    const lock = clamp(me.lockProgress, 0, 1);
    const locked = lock >= 1;
    if (locked) {
      pen.octagon(p.x, p.y, r);
      pen.line(color, 3, alpha);
    } else {
      const o = this.octBuf;
      writeOctagon(o, p.x, p.y, r);
      const k = lock / 2;
      pen.c.beginPath();
      for (let cIdx = 0; cIdx < LOCK_CORNERS.length; cIdx++) {
        const i = LOCK_CORNERS[cIdx]!;
        const ax = o[i * 2]!;
        const ay = o[i * 2 + 1]!;
        const bi = (i + 1) & 7;
        const bx = o[bi * 2]!;
        const by = o[bi * 2 + 1]!;
        const beforeI = (i + 7) & 7;
        const afterI = (i + 2) & 7;
        const m0x = ax + (o[beforeI * 2]! - ax) * k;
        const m0y = ay + (o[beforeI * 2 + 1]! - ay) * k;
        const m1x = bx + (o[afterI * 2]! - bx) * k;
        const m1y = by + (o[afterI * 2 + 1]! - by) * k;
        pen.c.moveTo(m0x, m0y);
        pen.c.lineTo(ax, ay);
        pen.c.lineTo(bx, by);
        pen.c.lineTo(m1x, m1y);
      }
      pen.line(color, 2.2, alpha);
    }

    // Name and state stand on the side free of the lead marker and the gauge flanks.
    leadPointInto(me.pos, t.pos, t.vel, LASER.speed, session.remoteDelaySec ?? 0, this.vLead);
    const q = this.project(this.vLead);
    const status = locked ? 'Locked' : lock > 0 ? `Lock ${Math.floor(lock * 100)}%` : t.sub;
    const line = `${status}, ${metres(d)}`;
    const captionW = Math.max(pen.width(t.name, 17), pen.width(line, 14, locked ? 'strong' : 'text'), 62 * u);
    const s = captionSide(p.x, p.y, r, captionW, q.x, this.w / 2, this.sightY, this.w, u);
    const x = p.x + s * (r + 12 * u);
    const align = s < 0 ? 'right' : 'left';
    // Out of sight the bracket fades, but its caption is still there to be read.
    const ink = occluded ? 0.65 : 1;
    pen.text(t.name, x, p.y - 7 * u, 17, color, align, 'strong', ink);
    pen.text(line, x, p.y + 10 * u, 14, INK, align, locked ? 'strong' : 'text', 0.95 * ink);
    const l = 62 * u * s;
    const end = x + s * captionW;
    const back = p.x - s * r;
    this.captionBox[0] = Math.min(back, end);
    this.captionBox[1] = p.y - Math.max(r, 24 * u);
    this.captionBox[2] = Math.max(back, end);
    this.captionBox[3] = p.y + Math.max(r, 30 * u);
    if (t.shield !== null) {
      const sy = p.y + 20 * u;
      pen.seg(x, sy, x + l, sy);
      pen.line(INK, 1, 0.35 * alpha);
      if (t.shield > 0.005) {
        pen.seg(x, sy, x + l * clamp(t.shield, 0, 1), sy);
        pen.line(INK, 2, alpha);
      }
    }
    const hy = p.y + (t.shield === null ? 21 : 26) * u;
    pen.seg(x, hy, x + l, hy);
    pen.line(INK, 1, 0.35 * alpha);
    if (t.hull > 0.005) {
      pen.seg(x, hy, x + l * clamp(t.hull, 0, 1), hy);
      pen.line(INK, 3.6, alpha);
    }

    if (occluded) return;
    if (t.vel === STILL && d < LASER.range) return;
    const far = d > LASER.range;
    if (d > LASER.range * 1.3) return;
    if (q.behind) return;
    if (this.occluded(-10000 - t.id, me.pos, this.vLead, skipCap)) return;
    const on = Math.hypot(q.x - sight[0], q.y - sight[1]) < 15 * u;
    const lr = 7 * u;
    const gap = Math.hypot(q.x - p.x, q.y - p.y);
    if (gap > r + lr) {
      const ux = (q.x - p.x) / gap;
      const uy = (q.y - p.y) / gap;
      pen.seg(p.x + ux * r, p.y + uy * r, q.x - ux * lr, q.y - uy * lr);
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
    const tipF = r + 13 * u;
    if (solid) {
      const k = 9 * u;
      pen.poly3(
        x + c * tipF, y + s * tipF,
        x + c * r - s * k, y + s * r + c * k,
        x + c * r + s * k, y + s * r - c * k,
        true,
      );
      pen.fill(color);
      return;
    }
    const k = 12 * u;
    pen.poly3(
      x + c * r - s * k, y + s * r + c * k,
      x + c * tipF, y + s * tipF,
      x + c * r + s * k, y + s * r - c * k,
      false,
    );
    pen.line(color, 4);
  }

  // ------------------------------------------------------------------- radar

  private drawRadar(state: WorldState, me: ShipState, x: number, y: number, target: Target | null): void {
    const { pen } = this;
    const { u } = pen;
    const r = 66 * u;
    if (!this.radarReady) {
      this.radarReady = true;
      const rp = this.radarPen;
      const rg = rp.c;
      const mid = this.radarSize / 2;
      rg.clearRect(0, 0, this.radarSize + 1, this.radarSize + 1);
      rp.octagon(mid, mid, r);
      rp.setAlpha(0.46);
      rg.fillStyle = '#05080a';
      rg.fill();
      rp.resetState();
      rp.line(INK, 1.2, 0.6);
      // Inside the small ring is in front of you; outside it is behind.
      rp.octagon(mid, mid, r / 2);
      rp.line(INK, 1, 0.34);
      rg.beginPath();
      for (let i = 0; i < RADAR_TICKS.length; i++) {
        const dx = RADAR_TICKS[i]![0];
        const dy = RADAR_TICKS[i]![1];
        rp.addSeg(mid + dx * r * 0.93, mid + dy * r * 0.93, mid + dx * r, mid + dy * r);
      }
      rp.line(INK, 1.2, 0.6);
    }
    if (!this.radarFullReady || this.radarAcc >= 1 / 60) {
      this.radarFullReady = true;
      this.radarAcc = 0;
      const fp = this.radarFullPen;
      const fg = fp.c;
      const mid = this.radarSize / 2;
      fg.setTransform(1, 0, 0, 1, 0, 0);
      fg.clearRect(0, 0, this.radarFullCanvas.width, this.radarFullCanvas.height);
      fg.drawImage(this.radarCanvas, 0, 0);
      fg.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      const rr = r * 0.94;
      for (let i = 0; i < state.capitals.length; i++) {
        const c = state.capitals[i]!;
        if (!c.alive) continue;
        toLocalInto(me.pos, me.rot, c.pos, this.vLocal);
        radarPointInto(this.vLocal, this.radarOut);
        const px = mid + this.radarOut[0] * rr;
        const py = mid + this.radarOut[1] * rr;
        fp.seg(px - 7 * u, py, px + 7 * u, py);
        fp.line(sideOf(c.team), 4, 0.95);
      }
      for (let i = 0; i < state.ships.length; i++) {
        const s = state.ships[i]!;
        if (!s.alive || s === me) continue;
        toLocalInto(me.pos, me.rot, s.pos, this.vLocal);
        radarPointInto(this.vLocal, this.radarOut);
        const px = mid + this.radarOut[0] * rr;
        const py = mid + this.radarOut[1] * rr;
        const lx = this.vLocal[0];
        const ly = this.vLocal[1];
        const lz = this.vLocal[2];
        const d = Math.sqrt(lx * lx + ly * ly + lz * lz);
        const near = clamp(1 - d / RADAR_RANGE, 0, 1);
        const k = (1.6 + near * 1.8) * u;
        fp.fillRect(px - k, py - k, k * 2, k * 2, sideOf(s.team), 0.5 + near * 0.5);
        if (s.id === target?.id) {
          fp.octagon(px, py, 7 * u);
          fp.line(INK, 1.4);
        }
      }
      for (let i = 0; i < state.projectiles.length; i++) {
        const p = state.projectiles[i]!;
        if (p.kind !== 'missile' || p.targetId !== me.id) continue;
        toLocalInto(me.pos, me.rot, p.pos, this.vLocal);
        radarPointInto(this.vLocal, this.radarOut);
        fp.diamond(mid + this.radarOut[0] * rr, mid + this.radarOut[1] * rr, 5 * u);
        fp.fill(DANGER);
      }
    }
    const rPx = this.radarFullCanvas.width;
    const ix = Math.round(x * this.dpr - rPx / 2);
    const iy = Math.round(y * this.dpr - rPx / 2);
    const g = pen.c;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.radarFullCanvas, ix, iy);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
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

  /** Out until the next round or wave. watched: the teammate on screen. */
  private drawOut(state: WorldState, watched: ShipState | undefined, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const { wave } = state;
    const back = !wave ? 'You fly again next round' : wave.n < LAST_LIGHT.waves ? 'No lives left. You fly again next wave' : 'No lives left';
    const y = this.hgt - 92 * u;
    if (!watched) {
      pen.text(this.downBy || 'Ship lost', x, this.hgt * 0.4, 24, INK, 'center');
      pen.text(back, x, this.hgt * 0.4 + 30 * u, 17, INK, 'center', 'text', 0.9);
      return;
    }
    pen.text(`Watching ${watched.name}`, x, y, 24, sideOf(watched.team), 'center');
    pen.text(`${labelFor(this.input, 'cycleTarget')} for the next pilot. ${back}.`, x, y + 28 * u, 17, INK, 'center', 'text', 0.9);
  }

  private drawRound(state: WorldState, me: ShipState | undefined, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const winner = state.round?.winner ?? null;
    const word = winner === null ? 'ROUND DRAWN' : !me ? `ROUND TO ${TEAM_NAMES[winner].split(' ')[0]!.toUpperCase()}` : winner === me.team ? 'ROUND WON' : 'ROUND LOST';
    // Above the ring, whose numbers still show.
    const y = this.hgt * 0.2;
    pen.text(word, x, y, 96, winner === null ? INK : sideOf(winner), 'center', 'hull');
    pen.text(`Helios ${state.score[0]}, Umbra ${state.score[1]}`, x, y + 38 * u, 24, INK, 'center');
  }

  private drawWarmup(state: WorldState, me: ShipState | undefined, x: number): void {
    const { pen } = this;
    const { u } = pen;
    const left = Math.max(1, Math.ceil(state.timeLeft));
    const beat = clamp((state.timeLeft % 1) * 4 - 3, 0, 1);
    pen.text(String(left), x, this.hgt * 0.29, 96 + beat * 14, INK, 'center', 'hull');
    if (!me) return;
    const y = this.hgt - 64 * u;
    const pad = 9 * u;
    const gap = 26 * u;
    let totalW = gap * (WARMUP_ROW.length - 1);
    for (let i = 0; i < WARMUP_ROW.length; i++) {
      const [a, text] = WARMUP_ROW[i]!;
      const key = a === 'evadeLeft' ? `${labelFor(this.input, 'evadeLeft')} / ${labelFor(this.input, 'evadeRight')}` : labelFor(this.input, a);
      totalW += pen.width(key, 15) + pen.width(text, 15, 'text') + pad * 3;
    }
    let at = x - totalW / 2;
    for (let i = 0; i < WARMUP_ROW.length; i++) {
      const [a, text] = WARMUP_ROW[i]!;
      const key = a === 'evadeLeft' ? `${labelFor(this.input, 'evadeLeft')} / ${labelFor(this.input, 'evadeRight')}` : labelFor(this.input, a);
      const kw = pen.width(key, 15);
      const tw = pen.width(text, 15, 'text');
      pen.plate(at, y - 17 * u, kw + pad * 2, 25 * u, INK);
      pen.plain(key, at + pad, y, 15, '#14191c');
      pen.text(text, at + kw + pad * 3, y, 15, INK, 'left', 'text');
      at += kw + tw + pad * 3 + gap;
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
    pen.seg(x - w * 0.36 + w * 0.58 * k, y + 48 * u, x - w * 0.36 + w * 0.58 * k + w * 0.14, y + 48 * u);
    pen.line(DANGER, 3);
  }
}

function pointPosInto(c: CapitalState, p: HardpointState, out: Vec3): Vec3 {
  rotateInto(c.rot, p.localPos[0], p.localPos[1], p.localPos[2], out);
  out[0] += c.pos[0];
  out[1] += c.pos[1];
  out[2] += c.pos[2];
  return out;
}
