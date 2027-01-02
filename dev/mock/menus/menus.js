// Design mock of the menus. Names, modes and ship numbers come from the game where it has them.
// Every page works with arrows, Enter, Esc and the mouse. Query: see the bottom.
import { loadFonts } from '../../../src/ui/font/index.ts';
import { SHIP_STATS } from '../../../src/shared/ships.ts';

const q = new URLSearchParams(location.search);
const seat = import.meta.glob('../../../src/ui/art/seats/*.webp', { eager: true, query: '?url', import: 'default' });
const still = import.meta.glob('./art/*.webp', { eager: true, query: '?url', import: 'default' });
const SIDE = ['helios', 'umbra'];
const TEAM = ['Helios Vanguard', 'Umbra Syndicate'];
const art = (side, what) => seat[`../../../src/ui/art/seats/${SIDE[side]}-${what}.webp`];
const pic = (name) => still[`./art/${name}.webp`];
const EMBLEM = [
  'M0 7L22 14L28 0L34 14L56 7L48 17L34 21L28 39L22 21L8 17Z M10 21L20 24L23 32L15 28ZM46 21L36 24L33 32L41 28Z',
  'M0 0L18 8L28 25L38 8L56 0L43 26L28 39L13 26Z M20 3L28 7L36 3L28 18Z',
];
const SHIPS = ['interceptor', 'fighter', 'bomber'];
const label = (cls) => SHIP_STATS[cls].label;
const MODES = [
  { id: 'fleet', crop: '86% 51%/149%', name: 'Fleet Assault', fact: () => 'Destroy the flagship' },
  { id: 'dogfight', crop: '47% 59%/181%', name: 'Dogfight', fact: () => `First to ${S.limit} kills` },
  { id: 'wing', name: 'Last Wing', fact: () => 'No respawns, best of five' },
  { id: 'light', crop: '68% 42%/142%', name: 'Last Light', fact: () => 'Co-op, defend the flagship' },
];

// No picture of this mode yet: one of our ships alone in front of the sunrise of the loading screen.
const alone = () => `background:url(${art(S.side, 'interceptor')}) 50% 55%/20rem no-repeat,url(${art(S.side, 'dawn')}) 42% 30%/auto 130% no-repeat`;

const S = {
  side: Number(q.get('side') ?? 1), ship: q.get('ship') ?? 'fighter', mode: q.get('mode') ?? 'fleet',
  bots: 'Pilot', minutes: 10, limit: 30, ready: q.has('ready'), guest: q.has('guest'),
  at: Number(q.get('at') ?? 0),
};
const root = document.createElement('div');
root.id = 'vs';
root.classList.toggle('notext', q.has('notext'));
document.body.append(root);

// ------------------------------------------------------------------ the parts
const act = (text, cls, go) => ({ go, html: (sel) => `<button class="act ${cls} ${sel}">${text}</button>` });
const turn = (list, key) => (d, wrap) => {
  const i = list.indexOf(S[key]) + d;
  S[key] = wrap ? list[(i + list.length) % list.length] : list[i] ?? S[key];
};
/** wide: every option in view. Otherwise the value alone, with arrows while you are on it. */
const row = (lab, list, key, name = String, wide = true) => ({
  turn: turn(list, key),
  html: (sel) => `<div class="row ${sel}"><span class="lab">${lab}</span>${wide
    ? `<div class="opts">${list.map((v) => `<span class="opt ${v === S[key] ? 'on' : ''}" data-v="${v}">${name(v)}</span>`).join('')}</div>`
    : `<span class="val"><i></i>${name(S[key])}<i></i></span>`}</div>`,
});
const fixed = (lab, text) => `<div class="row fixed"><span class="lab">${lab}</span><b>${text}</b></div>`;
const hints = (...list) => `<div class="hints">${list.map(([k, t]) => `<span><kbd>${k}</kbd>${t}</span>`).join('')}</div>`;
const slab = (inner) => `<div class="edge"></div><div class="slab">${inner}</div>`;
const emblem = (side) => `<svg viewBox="0 0 56 40"><path d="${EMBLEM[side]}"/></svg>`;
const SKILL = ['Cadet', 'Pilot', 'Veteran', 'Ace'];

const STATS = [
  ['Boost speed', (s) => s.boostSpeed, (v) => `${v} m/s`],
  ['Turn rate', (s) => (s.pitchRate * 180) / Math.PI, (v) => `${Math.round(v)} deg/s`],
  ['Hull and shield', (s) => s.hull + s.shield, String],
  ['Gun damage', (s) => s.laserDamage / s.laserInterval, (v) => `${Math.round(v)} /s`],
  ['Missiles', (s) => s.missiles, String],
  ['Against flagships', (s) => s.capitalDamage, (v) => `x${v}`],
];
const statSlab = () => `<section class="stats"><h2>${label(S.ship)}</h2>${STATS.map(([name, of, show], i) => {
  const v = of(SHIP_STATS[S.ship]);
  return `<div style="--i:${i};--v:${v / Math.max(...SHIPS.map((c) => of(SHIP_STATS[c])))}">${name}<b>${show(v)}</b></div>`;
}).join('')}</section>`;

// ---------------------------------------------------------------- the screens
const screens = {
  title: {
    items: () => [
      ...(q.has('rejoin') ? [act('Rejoin match', '', null)] : []),
      act('Fly solo', '', () => open('solo')), act('Host a match', '', null), act('Join a match', '', null), act('Settings', '', null), act('Quit', '', null),
      ...(q.has('news') ? [act('New version: restart', 'news', null)] : []),
    ],
    html: (it) => `${slab(`<div class="list">${it.join('')}</div>`)}<h1 class="word" aria-label="Voidstrike"><span>Void</span><span class="b">Strike</span></h1>${hints(['Enter', 'Select'])}`,
  },
  solo: {
    back: 'title',
    items: () => [
      { turn: turn(MODES.map((m) => m.id), 'mode'), html: (sel) => `<ol class="cards ${sel}">${MODES.map((m, i) => `<li class="card ${m.id === S.mode ? 'on' : ''}" data-v="${m.id}" style="--i:${i}"><div class="pic" style="${m.id === 'wing' ? alone() : `background:url(${pic(`mode-${m.id}`)}) ${m.crop}`}"></div><div class="lampbar"></div><div class="cap"><b>${m.name}</b>${m.fact()}</div></li>`).join('')}</ol>` },
      row('Side', [0, 1], 'side', (v) => TEAM[v]),
      row('Ship', SHIPS, 'ship', label),
      row('Bots', SKILL, 'bots'),
      ...(['fleet', 'dogfight'].includes(S.mode) ? [row('Minutes', [5, 10, 15, 20], 'minutes')] : []),
      ...(S.mode === 'dogfight' ? [row('Kill limit', [15, 30, 50], 'limit')] : []),
      act('Launch', 'big', null),
    ],
    html: (it) => `<div class="head"></div><h1 class="small">Fly solo</h1>${slab(`<div class="rows">${it.slice(1, -1).join('')}</div><div class="go">${it.at(-1)}</div>`)}${it[0]}${statSlab()}${hints(['Enter', 'Select'], ['Esc', 'Back'])}`,
  },
  lobby: {
    items: () => [
      row('Side', [0, 1], 'side', (v) => TEAM[v].split(' ')[0], false),
      row('Ship', SHIPS, 'ship', label, false),
      ...(S.guest ? [] : [
        row('Mode', MODES.map((m) => m.id), 'mode', (v) => MODES.find((m) => m.id === v).name, false),
        row('Bots', SKILL, 'bots', String, false),
        ...(['fleet', 'dogfight'].includes(S.mode) ? [row('Minutes', [5, 10, 15, 20], 'minutes', String, false)] : []),
        ...(S.mode === 'dogfight' ? [row('Kill limit', [15, 30, 50], 'limit', String, false)] : []),
        { html: (sel) => `<div class="row ${sel}"><span class="lab">Remove</span><span class="val"><i></i>Nobody<i></i></span></div>` },
      ]),
      act('Copy code', '', null),
      S.guest ? act(S.ready ? 'Not ready' : 'Ready', 'big', () => { S.ready = !S.ready; }) : act('Launch', 'big', null),
    ],
    html(it) {
      const late = crew().flat().filter((p) => p && !p.ready && !p.host).length;
      const rules = S.guest ? `<hr>${fixed('Mode', MODES.find((m) => m.id === S.mode).name)}${fixed('Bots', S.bots)}${fixed('Minutes', S.minutes)}` : '';
      const mine = it.slice(0, 2).join('');
      const own = S.guest ? '' : `<hr>${it.slice(2, -2).join('')}`;
      const line = S.guest ? (S.ready ? 'Waiting for the host' : '') : late ? `${late} pilot${late > 1 ? 's' : ''} not ready` : '';
      return `${slab(`<div class="code"><span>Room code</span><b>KX7-M2Q</b></div><div class="rows">${mine}${own}${rules}</div><div class="foot">${line ? `<p>${line}</p>` : ''}${it.slice(-2).join('')}</div>`)}
        ${[0, 1].map((side) => deck(side, `<header>${emblem(side)}<h2>${TEAM[side]}</h2><span>${crew()[side].filter(Boolean).length} / 5</span></header><ol class="seats">${crew()[side].map((p, i) => seatCard(p, side, i)).join('')}</ol>`, side)).join('')}${hints(['Enter', 'Select'], ['Esc', 'Leave'])}`;
    },
  },
  end: {
    items: () => [act('Rematch', '', null), act('Leave', '', null)],
    html(it) {
      const m = RESULT[S.side];
      const order = [S.side, 1 - S.side];
      return `${slab(`<div class="sky" style="background-image:url(${art(S.side, m.won ? 'dawn' : 'night')})"></div><h1 class="verdict">${m.won ? 'Victory' : 'Defeat'}</h1><p class="why">${m.why}</p><div class="list">${it.join('')}</div>`)}
        ${order.map((side, n) => deck(side, `<header>${emblem(side)}<h2>${TEAM[side]}</h2><b style="font-size:2.4rem;color:#fff">${m.score[side]}</b></header><div class="heads"><i></i><i></i><i></i><i style="font-style:normal">Kills</i><i style="font-style:normal">Lost</i><i style="font-style:normal">Damage</i></div><ol class="table">${m.teams[side].map(([name, cls, k, l, d, award, you], i) => `<li class="line ${you ? 'you' : ''}" style="--i:${i}"><img src="${art(side, cls)}" alt=""><b>${name}</b><span class="award" ${award ? '' : 'style="visibility:hidden"'}>${award ?? ''}</span><span class="n">${k}</span><span class="n">${l}</span><span class="n">${d.toLocaleString('en')}</span></li>`).join('')}</ol>`, n)).join('')}${hints(['Enter', 'Select'])}`;
    },
  },
};

// Two decks that lean with the slab: the lower one starts and ends further left.
const deck = (side, inner, n) => `<section class="deck" data-side="${side}" style="--y:${[2, 37][n]}rem;--x:${[39.4, 30.7][n]}rem;--r:${[0.8, 9.5][n]}rem">${inner}</section>`;

function crew() {
  const me = { name: 'Tamsin', cls: S.ship, you: true, host: !S.guest, ready: S.ready };
  const a = { name: 'Marlow', cls: 'bomber', ready: true, host: S.guest };
  const sides = [[], []];
  sides[S.side].push(me, a);
  sides[S.side].push({ name: 'Wintergreen-88', cls: 'interceptor', ready: true });
  sides[1 - S.side].push({ name: 'Ines', cls: 'interceptor', ready: true }, { name: 'Okonkwo', cls: 'fighter', ready: false });
  return sides.map((s) => [...s, ...Array(5 - s.length).fill(null)]);
}
function seatCard(p, side, i) {
  if (!p) return `<li class="seat bot" style="--i:${i}"><div class="sky" style="background-image:url(${art(side, 'night')})"></div><div class="lampbar"></div><div class="who"><b>Bot</b><small>${S.bots}</small></div></li>`;
  const lit = p.ready || p.host;
  return `<li class="seat ${lit ? 'lit' : 'wait'} ${p.you ? 'you' : ''}" style="--i:${i}"><div class="sky" style="background-image:url(${art(side, lit ? 'dawn' : 'night')})"></div><img class="ship" src="${art(side, p.cls)}" alt=""><div class="lampbar"></div><div class="who"><b>${p.name}</b><small>${label(p.cls)}<em>${p.host ? 'Host' : lit ? 'Ready' : 'Waiting'}</em></small></div></li>`;
}

// Name, ship, kills, losses, damage, award. Kills of one side are the losses of the other.
const RESULT = [
  {
    won: true, why: 'The Umbra flagship is destroyed.', score: [460, 255],
    teams: [
      [['Tamsin', 'fighter', 9, 3, 4180, 'Most kills', true], ['Pascal', 'interceptor', 7, 2, 2940, 'Best streak'], ['Wintergreen-88', 'interceptor', 5, 3, 2310], ['Marlow', 'bomber', 4, 4, 9650, 'Most generator damage'], ['Juniper', 'fighter', 3, 4, 3020]],
      [['Ines', 'interceptor', 6, 5, 2480], ['Okonkwo', 'fighter', 5, 6, 3350, 'Most turrets destroyed'], ['Gristle', 'fighter', 2, 5, 1760], ['Rook', 'bomber', 2, 6, 5210], ['Sable', 'interceptor', 1, 6, 990]],
    ],
  },
  {
    won: false, why: 'Helios reached 30 kills first.', score: [30, 24],
    teams: [
      [['Ines', 'interceptor', 9, 4, 3410, 'Best streak'], ['Okonkwo', 'fighter', 8, 5, 3880, 'Most damage'], ['Pascal', 'fighter', 6, 5, 2750], ['Quill', 'interceptor', 4, 4, 1690], ['Saffron', 'bomber', 3, 6, 2240]],
      [['Tamsin', 'fighter', 10, 5, 3790, 'Most kills', true], ['Marlow', 'bomber', 6, 7, 3130, 'Most missile hits'], ['Wintergreen-88', 'interceptor', 4, 5, 1980], ['Gristle', 'fighter', 3, 6, 1820], ['Vesper', 'interceptor', 1, 7, 860]],
    ],
  },
];

// ------------------------------------------------------------- moving around
const page = document.body.dataset.page;
const live = page === 'transitions' ? ['title', 'solo'] : [page];
let now = live[0];
const bg = document.createElement('div');
bg.className = 'bg';
const shade = document.createElement('div');
shade.className = 'shade';
root.append(bg, shade);
const els = Object.fromEntries(live.map((id) => {
  const el = document.createElement('main');
  el.className = `scr ${id === 'lobby' ? 'room' : id} ${q.has('rejoin') ? 'more' : ''}`;
  root.append(el);
  return [id, el];
}));

function draw() {
  root.dataset.side = S.side;
  const backdrop = now === 'end' ? pic(RESULT[S.side].won ? 'mode-fleet' : 'mode-dogfight') : now === 'lobby' ? null : pic(`hangar-${SIDE[S.side]}-${S.ship}`);
  bg.style.backgroundImage = backdrop ? `url(${backdrop})` : 'none';
  bg.className = `bg on-${now}`;
  for (const id of live) {
    const list = screens[id].items();
    if (id === now) S.at = Math.min(S.at, list.length - 1);
    els[id].innerHTML = screens[id].html(list.map((it, i) => it.html(id === now && i === S.at ? 'sel' : '').replace(/^<(\w+)/, `<$1 data-i="${i}"`)));
    els[id].classList.toggle('show', id === now);
  }
}
let timer = 0;
function open(id) {
  if (!live.includes(id)) return;
  for (const el of Object.values(els)) el.classList.remove('leaving');
  els[now].classList.add('leaving');
  now = id;
  S.at = 0;
  void bg.offsetWidth; // the hangar starts from where it is
  root.classList.add('moving');
  draw();
  clearTimeout(timer);
  timer = setTimeout(() => { root.classList.remove('moving'); els[id === 'title' ? 'solo' : 'title']?.classList.remove('leaving'); }, 320);
}
function press(key) {
  const list = screens[now].items();
  const it = list[S.at];
  if (key === 'ArrowUp' || key === 'ArrowDown') S.at = (S.at + (key === 'ArrowUp' ? -1 : 1) + list.length) % list.length;
  else if (key === 'ArrowLeft' || key === 'ArrowRight') it.turn?.(key === 'ArrowLeft' ? -1 : 1, false);
  else if (key === 'Enter' && it.go) { const was = now; it.go(); if (was !== now) return; }
  else if (key === 'Enter') it.turn?.(1, true);
  else if (key === 'Escape' && screens[now].back) return open(screens[now].back);
  else return;
  draw();
}
addEventListener('keydown', (e) => press(e.key));
root.addEventListener('pointermove', (e) => {
  const i = e.target.closest?.('.show [data-i]')?.dataset.i;
  if (i !== undefined && Number(i) !== S.at) { S.at = Number(i); draw(); }
});
root.addEventListener('click', (e) => {
  const item = e.target.closest?.('.show [data-i]');
  if (!item) return;
  S.at = Number(item.dataset.i);
  const v = e.target.closest('[data-v]')?.dataset.v;
  const it = screens[now].items()[S.at];
  if (v === undefined) return press('Enter');
  // Turn until it is the one that was clicked.
  const on = () => els[now].querySelector(`[data-i="${S.at}"] .on`)?.dataset.v;
  for (let n = 0; n < 6 && on() !== v; n++) {
    it.turn(1, true);
    draw();
  }
  draw();
});

// side, ship, mode, at (the selected item), rejoin, news, guest, ready.
// transitions.html: to=solo or to=title, and t, the moment in ms to hold.
await loadFonts();
if (q.get('to') === 'title') now = 'solo';
draw();
await Promise.all([...root.querySelectorAll('img')].map((i) => i.decode().catch(() => undefined)));
if (q.has('t')) {
  clearTimeout(timer);
  open(q.get('to') ?? 'solo');
  clearTimeout(timer);
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = Number(q.get('t')); }
}
document.body.dataset.ok = '1';
