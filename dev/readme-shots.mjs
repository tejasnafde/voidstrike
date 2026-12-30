// Retakes the pictures of README.md: node dev/readme-shots.mjs <command>
//   find <kind> [seeds]        play bot matches without drawing and list the best moments of a kind
//   shoot <outdir> [name ...]  draw the moments in SHOTS below (default: all) as full size JPEGs
//   try <outdir> <seed:ship:tick> ...   one picture of each moment, to choose from what `find` lists
//   film <outdir> [seed:ship:from:to]   the frames of the GIF, 15 a second
//   ships <outdir>             the line-up of each faction, from dev/models.html (needs ffmpeg)
//   gif <framesdir> <out.gif>  put frames together with ffmpeg
//
// The match is a real one: ten bots fly it in the real game, seen from one of their seats
// (watchMatch in src/ui/dev/net.ts). The sim is deterministic, so a seed, a seat and a tick
// name a moment, give or take a tick, until the flight or the bots change: then `find` new ones.
// The page's clock is stepped by hand, so a slow machine still gives smooth frames.
//
// PLAYWRIGHT: path to playwright's index.mjs. CHROMIUM: a browser binary. LOAD: highest load to start at.
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

/** seat 0 to 4 is Helios, 5 to 9 Umbra. tick counts from the start of the match, 60 a second, 300 of them warm-up. */
const SHOTS = {
  launch: [1, 0, 318],
  asteroids: [4, 3, 12089],
  station: [2, 1, 4044],
  flagship: [3, 3, 5607],
  umbra: [1, 5, 2565],
};
const FILM = { seed: 4, seat: 3, from: 8663, to: 9103 };
/** How a match is set up for all pictures. */
const RULES = { mode: 'fleet', durationSec: 600, botSkill: 0.6, players: [] };
/** Drawn before a picture, so trails, dust and the camera have settled. */
const LEAD = 150;

const [command, ...args] = process.argv.slice(2);
const draws = ['shoot', 'try', 'film', 'ships'].includes(command);

if (command === 'gif') {
  const [frames, out] = args;
  // Under 8 MB: GitHub shows it at once. Film grain and the faint nebula cost the most bytes and
  // show the least, so both are smoothed away before the colours are picked.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '15', '-i', join(frames, '%04d.jpg'), '-vf', [
    'fps=12', 'scale=800:-1:flags=lanczos', 'hqdn3d=7:5:12:10', "curves=all='0/0 0.07/0.02 0.2/0.18 1/1'", 'eq=saturation=1.35',
    'split[a][b];[a]palettegen=max_colors=88[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
  ].join(','), out], { stdio: 'inherit' });
  process.exit(0);
}
if (draws) execFileSync(new URL('../assets/blender/guard.sh', import.meta.url).pathname, [process.env.LOAD ?? '6'], { stdio: 'inherit' });

const server = await createServer({
  cacheDir: join(tmpdir(), 'voidstrike-readme-vite'),
  logLevel: 'error',
  server: {
    port: 5263, strictPort: false, hmr: false, watch: null, forwardConsole: false,
    // In a git worktree node_modules may be a link to another checkout. Vite then refuses the
    // texture decoder (403, from the second run on) and every ship loses its paint.
    fs: { allow: ['.', realpathSync('node_modules')] },
  },
  optimizeDeps: { entries: ['index.html', 'dev/models.html'] },
});
let browser;
try {
  if (command === 'find') await find(args[0], Number(args[1] ?? 12));
  else if (draws) {
    const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
    await { shoot, try: attempt, film, ships }[command](...args);
  } else console.log('commands: find, shoot, try, film, ships, gif');
} finally {
  await browser?.close();
  await server.close();
}
process.exit(0);

// ------------------------------------------------------------------- drawing

async function openPage() {
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('PAGE', m.text().slice(0, 300)));
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), new URL(r.url()).pathname));
  return page;
}
function save(page, path) {
  return page.screenshot({ path, type: 'jpeg', quality: Number(process.env.QUALITY ?? 85) });
}

/** The game with its clock in our hands once `__hold` is called. */
async function openGame() {
  const page = await openPage();
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    const clock = performance.now.bind(performance);
    let held = null;
    let waiting = [];
    performance.now = () => held ?? clock();
    window.requestAnimationFrame = (cb) => (held === null ? raf((t) => (held === null ? cb(t) : waiting.push(cb))) : waiting.push(cb));
    window.__hold = () => { held = clock(); };
    window.__step = (frames) => new Promise((done) => {
      const one = () => {
        if (frames-- <= 0) return done();
        held += 1000 / 60;
        const now = waiting;
        waiting = [];
        for (const cb of now) cb(held);
        raf(one);
      };
      raf(one);
    });
  });
  await page.goto(`${server.resolvedUrls.local[0]}?perf&fixed`);
  await page.waitForFunction(() => performance.getEntriesByName('match ready').length > 0, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  return page;
}

/** Opens a match at a tick by way of the menu, and stops the clock there. */
async function enter(page, seed, seat, tick) {
  await page.evaluate(async ({ rules, seed, seat, skip }) => {
    const { net } = await import('/src/net/index.ts');
    const { watchMatch } = await import('/src/ui/dev/net.ts');
    net.createOfflineSession = () => (window.__match = watchMatch({ ...rules, seed }, seat, 'offline', skip));
  }, { rules: RULES, seed, seat, skip: tick });
  const heading = () => page.evaluate(() => [...document.querySelectorAll('#ui h1')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent.trim().toLowerCase()).join());
  for (let i = 0; i < 6 && !(await heading()).includes('fly solo'); i++) { await page.keyboard.press('Enter', { delay: 90 }); await page.waitForTimeout(900); }
  // The match must not run on while the menu slides away.
  await page.evaluate(() => {
    const t = setInterval(() => { if (window.__match) { clearInterval(t); window.__hold(); } }, 1);
  });
  for (let i = 0; i < 5; i++) { await page.keyboard.press('ArrowDown', { delay: 90 }); await page.waitForTimeout(150); }
  await page.keyboard.press('Enter', { delay: 90 });
  await page.waitForFunction(() => window.__match, null, { timeout: 20000 });
  await page.waitForTimeout(900);
}

/** One picture of each moment. */
async function moment(path, seed, seat, tick) {
  const page = await openGame();
  await enter(page, seed, seat, Math.max(0, tick - LEAD));
  await page.evaluate((n) => window.__step(n), Math.min(LEAD, tick));
  await save(page, path);
  await page.close();
  console.log('shot', path);
}
async function shoot(out, ...names) {
  mkdirSync(out, { recursive: true });
  for (const name of names.length ? names : ['title', ...Object.keys(SHOTS)]) {
    if (name === 'title') {
      const page = await openGame();
      await page.waitForTimeout(3000);
      await save(page, join(out, 'title.jpg'));
      await page.close();
    } else await moment(join(out, `${name}.jpg`), ...SHOTS[name]);
  }
}
async function attempt(out, ...moments) {
  mkdirSync(out, { recursive: true });
  for (const m of moments) await moment(join(out, `${m.replaceAll(':', '-')}.jpg`), ...m.split(':').map(Number));
}
async function film(out, range) {
  mkdirSync(out, { recursive: true });
  const [seed, seat, from, to] = range ? range.split(':').map(Number) : [FILM.seed, FILM.seat, FILM.from, FILM.to];
  const page = await openGame();
  await enter(page, seed, seat, Math.max(0, from - LEAD));
  await page.evaluate((n) => window.__step(n), Math.min(LEAD, from));
  for (let i = 0; from + i * 4 < to; i++) {
    await save(page, join(out, `${String(i).padStart(4, '0')}.jpg`));
    await page.evaluate(() => window.__step(4));
  }
}
/** One picture per faction: interceptor, fighter and bomber from the same distance, so their sizes compare. */
async function ships(out) {
  mkdirSync(out, { recursive: true });
  const page = await openPage();
  await page.setViewportSize({ width: 480, height: 400 });
  for (const faction of ['helios', 'umbra']) {
    const parts = [];
    for (const cls of ['interceptor', 'fighter', 'bomber']) {
      await page.goto(`${server.resolvedUrls.local[0]}dev/models.html?shot=1&ship=${faction}-${cls}&az=218&el=20&dist=38`);
      await page.waitForFunction('window.__ready', null, { timeout: 60000 });
      parts.push(join(tmpdir(), `voidstrike-${faction}-${cls}.png`));
      await page.screenshot({ path: parts.at(-1) });
    }
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...parts.flatMap((p) => ['-i', p]), '-filter_complex', 'hstack=3,crop=iw:280', '-q:v', '3', join(out, `ships-${faction}.jpg`)], { stdio: 'inherit' });
    for (const p of parts) rmSync(p);
  }
}

// ------------------------------------------------------------------- finding

async function find(kind, seeds) {
  const { createSim } = await server.ssrLoadModule('/src/sim/index.ts');
  const { ASTEROIDS, CAPITAL_HARDPOINTS } = await server.ssrLoadModule('/src/shared/map.ts');
  /** Where a point is from the seat: ahead, and how far off the nose to the right and up, as shares of that. */
  const see = (s, p) => {
    const [x, y, z, w] = s.rot;
    const d = p.map((v, i) => v - s.pos[i]);
    const at = (a, b, c) => a * d[0] + b * d[1] + c * d[2];
    const ahead = -at(2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y));
    return {
      ahead,
      x: at(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)) / ahead,
      y: at(2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)) / ahead,
    };
  };
  const shown = (v, near, far, edge = 0.6) => v.ahead > near && v.ahead < far && Math.abs(v.x) < edge && Math.abs(v.y) < edge * 0.6;
  const prey = (w, s) => { const t = w.ships[s.lockTargetId]; return t?.alive && see(s, t.pos); };
  const near = (v, best) => 1 - Math.min(1, Math.abs(v.ahead - best) / best);
  const shots = (w, s) => w.projectiles.filter((p) => p.ownerId === s.id && p.kind === 'laser').length;
  const calm = (s) => !(s.evadeTime > 0) && s.hull > s.hullMax * 0.4;
  /** Score of a picture taken now, 0 for no. */
  const KINDS = {
    station(w, s) {
      const t = prey(w, s);
      const c = see(s, [0, 0, 0]);
      return t && calm(s) && shown(t, 90, 420, 0.35) && shown(c, 1500, 3600, 0.5) ? 1 + near(t, 170) * 2 + Math.min(4, shots(w, s)) * 0.4 : 0;
    },
    rocks(w, s) {
      const t = prey(w, s);
      if (!t || !calm(s) || !shown(t, 90, 450, 0.35)) return 0;
      const rocks = ASTEROIDS.reduce((n, a) => { const v = see(s, a.pos); return n + (shown(v, 150, 1800, 0.8) ? Math.min(0.5, (a.radius / v.ahead) * 2) : 0); }, 0);
      return rocks > 0.4 ? rocks * 2 + near(t, 170) * 2 + Math.min(4, shots(w, s)) * 0.3 : 0;
    },
    flagship(w, s) {
      const c = w.capitals[1 - s.team];
      const v = see(s, c.pos);
      if (!calm(s) || !shown(v, 380, 900, 0.4)) return 0;
      const gens = c.hardpoints.filter((h, i) => h.alive && CAPITAL_HARDPOINTS[i].kind === 'shieldgen').length;
      return gens + near(v, 560) * 2 + Math.min(5, shots(w, s)) * 0.5;
    },
    lock(w, s) {
      const t = prey(w, s);
      return t && calm(s) && shown(t, 90, 380, 0.3) && s.lockProgress > 0.6 && s.lockProgress < 0.97 ? 1 + near(t, 150) * 3 + Math.min(3, shots(w, s)) * 0.3 : 0;
    },
  };
  /** Worth of one tick of film: prey in the sights and close, guns going; one-off events weigh more. */
  const tension = (w, s, events) => {
    if (!s.alive) return -60;
    const t = prey(w, s);
    let score = t && shown(t, 60, 600, 0.4) ? 0.4 + near(t, 170) + Math.min(3, shots(w, s)) * 0.25 : -0.2;
    for (const e of events) {
      if (e.type === 'fire' && e.kind === 'missile' && e.ownerId === s.id) score += 70;
      if (e.type === 'kill' && e.killerId === s.id) { const v = see(s, w.ships[e.victimId].pos); score += shown(v, 40, 500, 0.45) ? 220 : 20; }
      if (e.type === 'scrape' && e.shipId === s.id) score -= 80;
    }
    return score;
  };
  const found = [];
  const span = 480;
  for (let seed = 1; seed <= seeds; seed++) {
    const sim = createSim({ ...RULES, seed });
    const none = new Map();
    const past = sim.state.ships.map(() => []);
    const best = new Map();
    const keep = (seat, tick, score) => {
      const key = `${seat}:${Math.floor(tick / 600)}`;
      if (score > (best.get(key)?.score ?? 0)) best.set(key, { seed, seat, tick, score });
    };
    for (let tick = 1; tick < 60 * 240 && sim.state.phase !== 'ended'; tick++) {
      const events = sim.step(none);
      if (tick < 420) continue;
      for (const s of sim.state.ships) {
        if (kind === 'film') {
          const p = past[s.id];
          p.push((p.at(-1) ?? 0) + tension(sim.state, s, events));
          if (p.length > span) keep(s.id, tick, p.at(-1) - p.at(-1 - span));
        } else if (s.alive) keep(s.id, tick, KINDS[kind](sim.state, s));
      }
    }
    found.push(...best.values());
  }
  found.sort((a, b) => b.score - a.score);
  for (const f of found.slice(0, 24)) {
    console.log(kind === 'film' ? `${f.seed}:${f.seat}:${f.tick - span}:${f.tick}` : `${f.seed}:${f.seat}:${f.tick}`, f.score.toFixed(1));
  }
}
