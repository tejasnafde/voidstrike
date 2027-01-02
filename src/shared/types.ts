// Shared contracts. Every module codes against these and nothing else from a
// sibling module. Additive changes are fine (new optional fields, new event
// variants); renames and removals need the integrator, so put them in your report.
//
// Conventions:
// - Right-handed, Y up. A ship's forward is -Z, its up is +Y (three.js default).
// - Units: metres, seconds, radians. Fighters are 10 to 25 m long, capital ships
//   600 to 1200 m, the arena is a sphere of ARENA_RADIUS around the origin.
// - The simulation runs at a fixed TICK_RATE and never reads the clock or
//   Math.random(): all randomness comes from the seed in MatchConfig.

export type Vec3 = [x: number, y: number, z: number];
export type Quat = [x: number, y: number, z: number, w: number];

export type Team = 0 | 1;
export type ShipClassId = 'interceptor' | 'fighter' | 'bomber';
/** 'roundover': Last Wing only, the seconds between a decided round and the next launch. Nothing can be hurt. */
export type Phase = 'warmup' | 'battle' | 'ended' | 'roundover';

/** What one ship did in a match. Only damage that took something off counts. */
export interface ShipStats {
  shipDamage: number;
  /** To hardpoints and the hull of the enemy flagship. */
  flagshipDamage: number;
  generators: number;
  /** On ships and flagships. */
  missileHits: number;
  /** Most kills without a loss, and how many it has now. */
  bestStreak: number;
  streak: number;
}

/** Last Wing only. state.score holds the rounds won. */
export interface RoundState {
  /** Number of the round being fought, from 1. */
  n: number;
  /** Who won the last decided round; null for a draw, or before the first is over. */
  winner: Team | null;
}

/** Last Light only. */
export interface WaveState {
  /** Number of the wave being fought, or just cleared during a pause, from 1. */
  n: number;
  /** The side that holds its flagship. All humans fly for it. */
  side: Team;
  /** Enemies of this wave not destroyed yet, in the air or still to launch. */
  left: number;
  /** How often a destroyed pilot of that side may launch again, shared by all. */
  lives: number;
  /** Seconds until the next wave launches; 0 while one is fought. */
  pause: number;
}

/** One frame of pilot intent. Produced by input (humans) or bots, eaten by the sim. */
export interface InputCmd {
  /** Rises by one per sim tick on the sender; used for client prediction. */
  seq: number;
  /** -1..1, positive = nose up. */
  pitch: number;
  /** -1..1, positive = nose right. */
  yaw: number;
  /** -1..1, positive = roll right (clockwise seen from behind). */
  roll: number;
  /** 0..1 target throttle. */
  throttle: number;
  boost: boolean;
  brake: boolean;
  firePrimary: boolean;
  fireSecondary: boolean;
  /** Dodge roll: -1 left, 1 right, 0 none. Edge-triggered by the sim. */
  evade: -1 | 0 | 1;
  /** Edge-triggered: lock the next enemy nearest the crosshair. */
  cycleTarget: boolean;
  /** Edge-triggered: drop flares. Missing (old inputs, most ticks) means no. */
  flare?: boolean;
  /** 0..1 aim assist. Input sets it from the Aim assist setting; missing (bots) means none. */
  assist?: number;
}

export interface ShipState {
  id: number;
  /** Peer id of the human flying it, or null for a bot. */
  pilotId: string | null;
  name: string;
  team: Team;
  cls: ShipClassId;
  pos: Vec3;
  rot: Quat;
  vel: Vec3;
  throttle: number;
  boosting: boolean;
  hull: number;
  hullMax: number;
  shield: number;
  shieldMax: number;
  /** 0..1 boost energy. */
  energy: number;
  /** 0..1 primary weapon heat; at 1 the guns lock out until cool. */
  heat: number;
  missiles: number;
  /** Ship or hardpoint id this ship is locking, or -1. */
  lockTargetId: number;
  /** 0..1; a missile can launch at 1. */
  lockProgress: number;
  alive: boolean;
  /** Seconds until respawn while dead, else 0. */
  respawnIn: number;
  kills: number;
  deaths: number;

  // The rest is written by the sim. A client predicts its own ship from it, so a
  // snapshot of a human ship needs every field down to lastInput. A missing field
  // counts as its rest value (0, false, none).

  /** Local turn rates in rad/s: x = pitch up, y = yaw left, z = roll left. Handy for banking and camera lag. */
  angVel?: Vec3;
  /** Seconds left in an evade roll (counts down from EVADE.time), and its direction. rot already includes the roll. */
  evadeTime?: number;
  evadeDir?: -1 | 0 | 1;
  /** Seconds until the next evade is allowed. */
  evadeCooldown?: number;
  /** Boost ran dry: it stays off until the button is released. */
  boostLock?: boolean;
  /** Seconds until the next laser shot, and which muzzle fires it. */
  fireCooldown?: number;
  muzzle?: number;
  /** Seconds without firing before the guns start to cool. */
  coolDelay?: number;
  /** Guns locked out until they cool down. */
  overheated?: boolean;
  missileCooldown?: number;
  /** Seconds until one missile is restocked. */
  missileReload?: number;
  /** Bursts of flares left, seconds until one is restocked (0 while full), and until the next may be dropped. */
  flares?: number;
  flareReload?: number;
  flareCooldown?: number;
  /** Seconds without a hit before the shield regenerates. */
  shieldDelay?: number;
  /** Seconds of invulnerability left after a launch. */
  spawnProtect?: number;
  /** The last input it flew on: used when no new input arrives, and to detect button edges. */
  lastInput?: InputCmd;

  /** Class to switch to at the next respawn. */
  nextCls?: ShipClassId;
  /** Ship or hardpoint that hit it last and how many seconds ago, to credit crashes under fire. */
  lastHitBy?: number;
  lastHitAge?: number;
  /** A boss: this many times the size of its class, in the picture and for every hit. */
  scale?: number;
}

/** A flare hurts nobody: it is there for missiles to chase. */
export type ProjectileKind = 'laser' | 'missile' | 'flak' | 'flare';

export interface ProjectileState {
  id: number;
  kind: ProjectileKind;
  /** Ship id, or a capital hardpoint id for turret fire. */
  ownerId: number;
  team: Team;
  pos: Vec3;
  vel: Vec3;
  /** Homing target id, or -1. For a missile that was fooled, the id of the flare it chases. */
  targetId: number;
  /** Seconds left before it burns out. */
  life?: number;
  damage?: number;
  /** Damage multiplier against capital ships. */
  capitalDamage?: number;
}

export type HardpointKind = 'turret' | 'shieldgen' | 'engine' | 'bridge';

export interface HardpointState {
  /** Unique across ships and hardpoints, so it can be a lock target. */
  id: number;
  kind: HardpointKind;
  /** Position in the capital ship's local space. */
  localPos: Vec3;
  hp: number;
  hpMax: number;
  alive: boolean;
  /** Turrets: seconds until the next shot. */
  cooldown?: number;
}

export interface CapitalState {
  id: number;
  team: Team;
  pos: Vec3;
  rot: Quat;
  hull: number;
  hullMax: number;
  /** True while any shield generator hardpoint lives: the hull takes no damage. */
  shielded: boolean;
  hardpoints: HardpointState[];
  alive: boolean;
}

/** Fleet Assault: who may hurt the other flagship, and how close the next attack is. */
export interface MomentumState {
  /** -1..1 while nobody attacks: at 1 team 0 gets its attack, at -1 team 1. */
  bar: number;
  /** The side that attacks now. Only the other side's flagship can be hurt, and only now. */
  attacker: Team | null;
  /** 0..1: what is left of the attack. */
  strength: number;
  /** The reactor in the hangar of the attacked flagship is open: one hit from inside the hangar wins. */
  finale: boolean;
}

export interface WorldState {
  tick: number;
  phase: Phase;
  /** Seconds left in the current phase. */
  timeLeft: number;
  score: [team0: number, team1: number];
  /** Set when phase is 'ended'; null means a draw. */
  winner: Team | null;
  ships: ShipState[];
  projectiles: ProjectileState[];
  capitals: CapitalState[];
  /** Fleet Assault only. */
  momentum?: MomentumState;
  /** Set in Last Wing. */
  round?: RoundState;
  /** Set in Last Light. */
  wave?: WaveState;
  /** By ship id. Not in snapshots: a client hears them every 2 seconds and when the match ends. Missing until something happened. */
  stats?: ShipStats[];
  /** Host only: random stream, id counter and bot brains. A snapshot without them still resumes; bots just think afresh. */
  rng?: number;
  nextProjectileId?: number;
  bots?: unknown;
}

/** One-shot things that happened in a tick. Render, audio, HUD and rumble feed on these. */
export type SimEvent =
  | { type: 'fire'; ownerId: number; kind: ProjectileKind; pos: Vec3; dir: Vec3; team: Team }
  | { type: 'hit'; targetId: number; byId: number; pos: Vec3; onShield: boolean; damage: number }
  | { type: 'explode'; what: 'ship' | 'missile' | 'hardpoint' | 'capital'; id: number; pos: Vec3; team: Team }
  /** killerId is a ship or a turret hardpoint, or equals victimId for a plain crash. */
  | { type: 'kill'; killerId: number; victimId: number }
  /** A shot stopped by rock, station or ground (no damage). */
  | { type: 'impact'; kind: ProjectileKind; pos: Vec3 }
  /** A flak shell went off in the air. */
  | { type: 'flakburst'; pos: Vec3; team: Team }
  /** A ship touched terrain or another ship; speed is how hard, in m/s along the contact normal. */
  | { type: 'scrape'; shipId: number; pos: Vec3; speed: number }
  | { type: 'spawn'; shipId: number }
  | { type: 'evade'; shipId: number; dir: -1 | 1 }
  /** A ship dropped one burst of flares. */
  | { type: 'flare'; shipId: number; pos: Vec3 }
  | { type: 'lock'; shipId: number; targetId: number }
  | { type: 'phase'; phase: Phase }
  /** An attack began (attacker set), its reactor opened (finale), or it ended (attacker null). */
  | { type: 'momentum'; attacker: Team | null; finale: boolean }
  /** Last Light: wave n launched, or its last enemy fell. */
  | { type: 'wave'; n: number; cleared: boolean };

export interface PlayerSlot {
  /** Peer id. The offline local player uses LOCAL_PILOT_ID. */
  pilotId: string;
  name: string;
  team: Team;
  cls: ShipClassId;
}

export type GameMode = 'fleet' | 'dogfight' | 'lastwing' | 'lastlight';

export interface MatchConfig {
  seed: number;
  /** Default 'fleet'. */
  mode?: GameMode;
  /** Dogfight only: first team to this many kills wins. Default 30. */
  killLimit?: number;
  /** Humans. Every other seat up to TEAM_SIZE per team is a bot. */
  players: PlayerSlot[];
  /** Length of the battle. Last Wing has its own round clock and Last Light none: they ignore it. */
  durationSec: number;
  /** 0 easy .. 1 ace. */
  botSkill: number;
}

/** src/sim. Pure TypeScript: no DOM, no three.js scene objects, no timers. */
export interface Sim {
  readonly state: WorldState;
  /** Advance exactly one tick. Ships with no entry keep flying on their last input; bots ignore it. */
  step(inputs: ReadonlyMap<number, InputCmd>): SimEvent[];
  shipIdForPilot(pilotId: string): number | null;
  /** A human took a bot's seat mid-match, or left and a bot takes over. */
  setPilot(shipId: number, pilot: PlayerSlot | null): void;
  /** Deep copy for snapshots and client prediction. */
  snapshot(): WorldState;
  /** Replace the whole state (client applying a host snapshot). */
  restore(state: WorldState): void;
}

export interface FrameResult {
  state: WorldState;
  events: SimEvent[];
}

/** Who a match waits for. Plain data: src/ui/loading.ts draws it. */
export interface LoadingState {
  /** Back into a match that is already running. */
  rejoin: boolean;
  mode: GameMode;
  /** Seconds until the match starts without those who are not ready; null when no clock runs. */
  left: number | null;
  /** Every seat. name is null for a bot. */
  crew: { name: string | null; team: Team; cls: ShipClassId; ready: boolean; self: boolean }[];
}

/** src/net. Hides whether the match is offline, hosted here, or hosted by a peer. */
export interface GameSession {
  readonly role: 'offline' | 'host' | 'client';
  /** The ship this machine flies, or null before it has one. */
  readonly localShipId: number | null;
  /** Round trip to the host in ms; 0 for offline and host. */
  readonly pingMs: number;
  /**
   * Client only: other ships are drawn this many seconds behind the local one,
   * and the host judges hits against where they really are. A lead marker must
   * aim at pos + vel * (distance / shot speed + remoteDelaySec).
   */
  readonly remoteDelaySec?: number;
  /**
   * Show this over the match while set: the host left and the match is about to
   * resume, or (fatal) the match is over for this player and only quitting is left.
   */
  readonly notice?: { text: string; fatal: boolean } | null;
  /** What is being played, so the HUD of a joined match can name the goal. The UI knows it for matches it started itself. */
  readonly match?: { mode: GameMode; killLimit?: number };
  /** Set until this player may fly: show the loading screen, keep calling update(), and call markReady() once the scene is warm. */
  readonly loading?: LoadingState | null;
  /** This machine has the match loaded and has drawn its first frame. */
  markReady?(): void;
  /**
   * After an online match: leave it for the lobby of the same room, with the same side and ship.
   * The session is over then. Null when the connection is gone.
   */
  backToLobby?(): Lobby | null;
  /** Call once per rendered frame with real elapsed seconds and the latest local input. */
  update(dtSec: number, input: InputCmd): FrameResult;
  dispose(): void;
}

export interface LobbyPlayer extends PlayerSlot {
  isHost: boolean;
  ready: boolean;
}

export type InputDevice = 'keyboard' | 'gamepad';

/** Edge-triggered menu navigation, so menus work with a controller alone. */
export interface MenuNav {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  accept: boolean;
  back: boolean;
  pause: boolean;
  /** Held, not an edge: show the scoreboard over the match (Tab, or View / Create / Minus on a pad). */
  scoreboard?: boolean;
}

export type PadFamily = 'xbox' | 'playstation' | 'switch' | 'generic';

/** Things the UI can name a button for. */
export type BindingAction =
  | 'steer' | 'throttle' | 'roll' | 'firePrimary' | 'fireSecondary' | 'boost' | 'brake'
  | 'evadeLeft' | 'evadeRight' | 'flare' | 'cycleTarget' | 'pause' | 'scoreboard' | 'menuAccept' | 'menuBack';

/** What a player can put on another button, stick or trigger of a pad. */
export type PadControl = 'steerX' | 'steerY' | Exclude<BindingAction, 'steer' | 'menuAccept' | 'menuBack'>;

/** Rebinding of the pad in use. Changes are saved for that pad id. */
export interface PadBinder {
  /** What each control is on now. */
  readonly labels: Readonly<Record<PadControl, string>>;
  /** True when this pad has saved changes. */
  readonly custom: boolean;
  /** The control that waits for a press, and the seconds until it gives up. */
  readonly waiting: { readonly control: PadControl; readonly left: number } | null;
  /** Wait for the next button, stick or trigger. pollMenu is silent meanwhile; Esc cancels. */
  bind(control: PadControl): void;
  cancel(): void;
  reset(): void;
}

/** src/input. */
export interface InputSource {
  readonly device: InputDevice;
  /** Name of the connected controller, or null. */
  readonly gamepadName: string | null;
  /** Family of the connected pad, for the shape of its button hints. */
  readonly padFamily?: PadFamily | null;
  /** Button names for the device in use. The UI falls back to its own table for a missing one. */
  readonly labels?: Readonly<Partial<Record<BindingAction, string>>>;
  /** null without a connected pad. */
  readonly binder?: PadBinder | null;
  /** The mouse's virtual stick, x right and y down, length 1 at full deflection. null while the mouse does not steer. */
  readonly mouseStick?: readonly [x: number, y: number] | null;
  /** Put the mouse's virtual stick back in the middle. */
  centreMouse?(): void;
  /** The UI opened or closed a menu over the match: flight input rests while it is open. */
  setMenuOpen?(open: boolean): void;
  /** Flight input for this frame. seq is filled in by the session. */
  poll(dtSec: number): InputCmd;
  pollMenu(): MenuNav;
  /** Controller rumble, 0..1 for each motor; a no-op without support. */
  rumble(weak: number, strong: number, ms: number): void;
  dispose(): void;
}

/** src/render. */
export interface GameRenderer {
  /** Draw a match frame from the cockpit-chase camera of localShipId (null = spectate). */
  renderMatch(frame: FrameResult, localShipId: number | null, dtSec: number): void;
  /** Draw the menu backdrop: a slow hangar orbit of the chosen ship. */
  renderMenu(showcase: Showcase, dtSec: number): void;
  /** Project a world point to CSS pixels; behind is true when it is behind the camera. */
  project(world: Vec3): { x: number; y: number; behind: boolean };
  /** renderMatch will not stall on models or shaders. renderMenu gets it there in the background. */
  readonly matchReady?: boolean;
  /** Instead of renderMenu while the loading screen covers the picture: draws nothing, gets there sooner. */
  prepareMatch?(): void;
  /** How far the menu picture is, 0..1; 1 once it has been drawn. */
  readonly menuProgress?: number;
  resize(width: number, height: number, pixelRatio: number): void;
  /** What the graphics driver is and how the picture came out, for a bug report. Plain JSON. */
  diagnostics?(): Record<string, unknown>;
  dispose(): void;
}

/** src/audio. */
export interface GameAudio {
  /** Browsers start audio only after a user gesture; call from the first click or button press. */
  unlock(): void;
  update(frame: FrameResult, localShipId: number | null, dtSec: number): void;
  uiClick(): void;
  setVolume(master: number): void;
  dispose(): void;
}

/** src/net. A pre-match room of up to MAX_PLAYERS humans, found by a short code. */
export interface Lobby {
  /** Short code friends type to join, for example "KX7-M2Q". */
  readonly code: string;
  readonly selfId: string;
  readonly isHost: boolean;
  readonly players: readonly LobbyPlayer[];
  /** After a match: the player who will host, as long as that one is not back in the lobby. players then only holds this player. */
  readonly waitingFor?: string | null;
  /** Fires when players join, leave, or change team, ship or ready state. */
  onChange(cb: () => void): void;
  setSelf(patch: Partial<Pick<LobbyPlayer, 'name' | 'team' | 'cls' | 'ready'>>): void;
  /** Host only: start the match for everyone. */
  start(opts: { durationSec: number; botSkill: number; mode?: GameMode; killLimit?: number }): void;
  /** Every player but the host is ready. A hint for the UI: the host may start anyway. */
  readonly allReady?: boolean;
  /** Match settings the host has picked so far, shown to the others. The host's UI writes them with setOptions. */
  readonly options?: { mode: GameMode; durationSec: number; botSkill: number; killLimit?: number };
  setOptions?(opts: { mode: GameMode; durationSec: number; botSkill: number; killLimit?: number }): void;
  /** Host only, before the start: take a player out of the room. */
  kick?(pilotId: string): void;
  /** Fires on every peer, host included, when the match begins. */
  onStart(cb: (session: GameSession) => void): void;
  /** Fires when the host is lost or the connection fails. */
  onError(cb: (message: string) => void): void;
  leave(): void;
}

/** What src/net exports to the rest of the game. */
export interface NetApi {
  createOfflineSession(config: MatchConfig): GameSession;
  hostLobby(playerName: string): Promise<Lobby>;
  joinLobby(code: string, playerName: string): Promise<Lobby>;
}

/** What src/ui gets from main.ts. */
export interface UIDeps {
  net: NetApi;
  input: InputSource;
  audio: GameAudio;
  /** For HUD markers that track world positions. */
  project: GameRenderer['project'];
  /** A match is ready to play (offline or from a lobby). */
  onSession(session: GameSession): void;
  /** The player left the match; main.ts disposes the session. */
  onQuit(): void;
}

/** src/ui. DOM overlay: menus, lobby, HUD, scoreboard, pause, end screen. */
export interface Showcase {
  cls: ShipClassId;
  team: Team;
  /** Where the free part of the picture starts, 0..1 of its width: the menu covers what is left of it. */
  clearLeft?: number;
}

export interface GameUI {
  /** Ship shown behind the menus. */
  readonly showcase: Showcase;
  /** True while the pause menu is open in an offline match: main.ts should not advance the session. */
  readonly paused?: boolean;
  /** True while any menu or lobby screen covers the viewport (main.ts caps menus to 60 fps). */
  readonly menuOpen?: boolean;
  /** frame is null while in menus. Call once per rendered frame. watchId: the teammate a dead pilot is shown. */
  update(frame: FrameResult | null, session: GameSession | null, dtSec: number, watchId?: number | null): void;
  dispose(): void;
}
