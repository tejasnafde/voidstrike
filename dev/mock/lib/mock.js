// Shared by the mock pages. ?s=<state> freezes a page in one state; without it the page plays the load.
(() => {
  const VS = window.VS;
  const state = new URLSearchParams(location.search).get('s');
  VS.state = state;
  VS.$ = (q, el = document) => el.querySelector(q);
  VS.rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  VS.rng = (s) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;

  VS.ship = (cls, team, turn = 0) => `<svg class="art" viewBox="-13 -13 26 26"><g transform="rotate(${turn})">${VS.plans[team][cls]}</g></svg>`;
  VS.tick = '<svg class="tick" viewBox="0 0 24 24"><path d="M5 12.5 10 17.5 19.5 7"/></svg>';
  VS.className = { interceptor: 'Interceptor', fighter: 'Fighter', bomber: 'Bomber' };
  // The real page would ask labelFor(input, action), so a controller shows its own buttons.
  VS.keys = '<div class="keys"><span><i class="cap">Right click</i>Missile</span><span><i class="cap">Shift</i>Boost</span><span><i class="cap">Q</i><i class="cap">E</i>Evade</span></div>';
  VS.teams = ['Helios Vanguard', 'Umbra Syndicate'];

  // load: 0..1, 1 is ready. Bots carry the call signs of src/sim/bots.ts.
  const bot = (name, cls) => ({ name, cls, bot: true, load: 1 });
  const seats = {
    solo: [
      [{ name: 'Kestrel', cls: 'fighter', self: true, load: 0.7 }, bot('Marrow', 'interceptor'), bot('Tinder', 'fighter'), bot('Oriole', 'fighter'), bot('Pascal', 'bomber')],
      [bot('Hex', 'interceptor'), bot('Mandible', 'fighter'), bot('Sable', 'fighter'), bot('Rook', 'bomber'), bot('Thistle', 'interceptor')],
    ],
    multi: [
      [{ name: 'Kestrel', cls: 'fighter', self: true, host: true, load: 1 }, { name: 'Moss', cls: 'interceptor', load: 0.62 }, bot('Marrow', 'fighter'), bot('Tinder', 'fighter'), bot('Oriole', 'bomber')],
      [{ name: 'Dunlin', cls: 'bomber', load: 1 }, { name: 'Argent', cls: 'fighter', load: 0.35 }, bot('Hex', 'interceptor'), bot('Mandible', 'fighter'), bot('Sable', 'interceptor')],
    ],
  };
  VS.multi = state === 'multi' || (!state && new URLSearchParams(location.search).has('multi'));
  VS.seats = seats[VS.multi ? 'multi' : 'solo'];
  VS.humans = () => VS.seats.flat().filter((p) => !p.bot);
  VS.readyLine = () => {
    const h = VS.humans(), n = h.filter((p) => p.load >= 1).length;
    if (h.length === 1) return n ? 'Ready' : `Loading ${Math.round(h[0].load * 100)}%`;
    return `${n} of ${h.length} players ready`;
  };

  // The opening: what each part of the load says at p.
  VS.steps = (p) => {
    const part = (a, b) => Math.max(0, Math.min(1, (p - a) / (b - a)));
    const s = part(0, 0.45), m = part(0.08, 0.86), a = part(0.86, 1);
    const pct = (v) => (v >= 1 ? 'Ready' : v > 0 ? `${Math.round(v * 100)}%` : '');
    return [['Shaders', s, pct(s)], ['Models', m, `${Math.floor(m * 8 + 1e-6)} / 8`], ['Audio', a, pct(a)]];
  };

  VS.playOpening = (draw) => {
    if (state) return draw(state === 'early' ? 0.2 : 0.95);
    const t0 = performance.now();
    const frame = (now) => {
      const t = ((now - t0) / 1000) % 8;
      // A real load moves in jumps, so the mock does too.
      const q = Math.min(1, t / 5.5);
      draw(Math.min(1, q + 0.035 * Math.sin(q * 25) * (1 - q)));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  VS.playMatch = (draw) => {
    if (state) return draw();
    const all = VS.humans(), speed = [0.26, 0.17, 0.33, 0.12];
    const t0 = performance.now();
    const frame = (now) => {
      const t = ((now - t0) / 1000) % 11;
      all.forEach((p, i) => (p.load = Math.min(1, t * speed[i])));
      draw();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  // Painted hull plate: patchwork panels on the 14 degree cut, seams, rivets, chipped paint. Drawn once.
  const PAINT = [
    { base: '#d9dcd5', patch: ['#d3d6cf', '#dee1da', '#cdd1c9', '#e2e4de', '#d6d8d0'], rare: ['#c3c8c2', '#e8e9e4'], seam: 'rgba(20,25,28,.24)', lip: 'rgba(255,255,255,.5)', chip: ['#8d938f', '#b3b7b0', '#6f7674'] },
    { base: '#1d1819', patch: ['#1f1a1b', '#231d1e', '#1a1516', '#272021', '#211b1c'], rare: ['#352a29', '#3a1b1d', '#2f2a2a', '#451a1d'], seam: 'rgba(0,0,0,.62)', lip: 'rgba(239,232,226,.07)', chip: ['#5b4f4a', '#3c3331', '#7c6d63'] },
  ];
  VS.paintHull = (canvas, team, w, h, seed = 9, scale = 1) => {
    const P = PAINT[team], r = VS.rng(seed), dpr = Math.min(devicePixelRatio, 2);
    canvas.width = w * dpr; canvas.height = h * dpr;
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = P.base; g.fillRect(0, 0, w, h);
    const k = 0.249, u = (h / 90) * scale;
    // Everything below lives in a sheared space, so every upright seam leans.
    g.save(); g.transform(1, 0, -k, 1, 0, 0);
    let y = -2 * u;
    const pick = (a) => a[(r() * a.length) | 0];
    while (y < h) {
      const rowH = (6 + r() * 11) * u;
      let x = -4 * u;
      while (x < w + h * k) {
        const cw = (7 + r() * r() * 34) * u;
        g.fillStyle = r() < 0.1 ? pick(P.rare) : pick(P.patch);
        g.fillRect(x, y, cw, rowH);
        if (r() < 0.22) { g.fillStyle = pick(r() < 0.2 ? P.rare : P.patch); g.fillRect(x + cw * 0.12, y + rowH * 0.2, cw * (0.3 + r() * 0.4), rowH * 0.55); }
        g.fillStyle = P.lip; g.fillRect(x + 1.4, y + 1.4, cw - 1.4, 1); g.fillRect(x + 1.4, y + 1.4, 1, rowH);
        g.fillStyle = P.seam; g.fillRect(x, y, cw, 1.4); g.fillRect(x, y, 1.4, rowH);
        const n = Math.floor(cw / (2.6 * u));
        for (let i = 1; i < n && r() < 0.97; i++) { g.fillStyle = P.seam; g.fillRect(x + i * 2.6 * u, y + 0.75 * u, 0.24 * u, 0.24 * u); }
        x += cw;
      }
      y += rowH;
    }
    g.restore();
    // Helios wears its navy and gold on the outer edge, clear of the names.
    if (team === 0) {
      const slab = (x0, x1, y0, y1, c) => { g.fillStyle = c; g.beginPath(); for (const [x, yy] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) g.lineTo(x * u - yy * u * k, yy * u); g.fill(); };
      slab(-20, 24, 0, 21, '#1d2b55'); slab(-20, 11, 0, 21, '#223161'); slab(25.4, 28, 0, 21, '#f0ad18'); slab(29, 30, 0, 21, '#1d2b55');
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 21 * u, 25 * u, 1.3); g.fillRect(0, 9 * u, 22 * u, 1.2);
    }
    // Wear gathers along seams and runs with the airflow.
    for (let i = 0; i < 260 * (w / 1280); i++) {
      g.globalAlpha = 0.1 + r() * 0.4;
      g.fillStyle = pick(P.chip);
      const x = r() * w, yy = r() * h, l = (0.2 + r() ** 5 * 7) * u;
      g.fillRect(x, yy, l, Math.max(0.7, (0.08 + r() * 0.16) * u));
    }
    for (let i = 0; i < 26; i++) {
      const x = r() * w, yy = r() * h, l = (8 + r() * 40) * u, hh = (0.5 + r() * 2.2) * u;
      const f = g.createLinearGradient(x, 0, x + l, 0);
      const c = team ? '0,0,0' : '70,72,66';
      f.addColorStop(0, `rgba(${c},.3)`); f.addColorStop(1, `rgba(${c},0)`);
      g.globalAlpha = team ? 0.8 : 0.38; g.fillStyle = f; g.fillRect(x, yy, l, hh);
    }
    g.globalAlpha = 1;
  };
})();
