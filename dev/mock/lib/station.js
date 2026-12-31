// The derelict ring station of src/shared/map.ts, drawn flat on a 2D canvas from the same arcs, spokes and modules.
(() => {
  const VS = window.VS, R = 1400, TAU = Math.PI * 2;
  const STEP = (3 * Math.PI) / 180;
  // One cell per 3 degrees of ring: a cell is dark until the load reaches it.
  VS.cells = [];
  for (const a of VS.ring) {
    const n = Math.round(a.sweep / STEP);
    for (let i = 0; i < n; i++) VS.cells.push({ a0: a.start + (a.sweep * i) / n, a1: a.start + (a.sweep * (i + 1)) / n, outer: a.outer, tunnel: a.tunnel, end: i === 0 ? -1 : i === n - 1 ? 1 : 0 });
  }
  // The load runs clockwise from the gap at the top of the ring, as the eye expects.
  const turn = (c) => ((100 * Math.PI) / 180 - (c.a0 + c.a1) / 2 + TAU * 2) % TAU;
  VS.cells.sort((p, q) => turn(p) - turn(q));

  VS.drawGiant = (g, x, y, r, tones) => {
    g.save(); g.beginPath(); g.arc(x, y, r, 0, TAU); g.clip();
    g.fillStyle = tones[0]; g.fillRect(x - r, y - r, r * 2, r * 2);
    g.translate(x, y); g.rotate(-0.244);
    const rnd = VS.rng(11);
    for (let v = -r; v < r; ) {
      const h = r * (0.015 + rnd() * 0.09);
      g.fillStyle = tones[(rnd() * tones.length) | 0];
      g.beginPath(); g.moveTo(-r, v);
      for (let i = 0; i <= 40; i++) g.lineTo(-r + (i / 40) * 2 * r, v + Math.sin(i * 0.5 + v * 0.02) * r * 0.006);
      g.lineTo(r, v + h); g.lineTo(-r, v + h); g.fill(); v += h;
    }
    g.restore();
    // Night side: half the disc, bounded by the terminator, which is half an ellipse from pole to pole.
    g.save(); g.translate(x, y); g.rotate(0.55);
    g.fillStyle = 'rgba(8,6,6,.9)'; g.beginPath(); g.arc(0, 0, r + 1, -Math.PI / 2, Math.PI / 2); g.ellipse(0, 0, r * 0.5, r + 1, 0, Math.PI / 2, -Math.PI / 2, true); g.fill();
    g.restore();
  };

  VS.drawStation = (g, cx, cy, s, lit, c) => {
    const at = (a, r) => [cx + Math.cos(a) * r * s, cy - Math.sin(a) * r * s];
    const poly = (pts, fill) => { g.fillStyle = fill; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
    const quad = (a0, a1, r0, r1, fill) => {
      g.fillStyle = fill; g.beginPath(); g.arc(cx, cy, r1 * s, -a0, -a1, true); g.arc(cx, cy, r0 * s, -a1, -a0, false); g.closePath(); g.fill();
    };
    // Spokes: two rails and a lattice.
    for (const [x0, y0, x1, y1] of VS.spokes) {
      const l = Math.hypot(x1 - x0, y1 - y0), dx = (x1 - x0) / l, dy = (y1 - y0) / l, w = 20;
      const p = (t, o) => [cx + (x0 + dx * t - dy * o) * s, cy - (y0 + dy * t + dx * o) * s];
      g.strokeStyle = c.hull; g.lineWidth = Math.max(1.4, 9 * s); g.beginPath();
      for (const o of [-w, w]) { g.moveTo(...p(0, o)); g.lineTo(...p(l, o)); }
      for (let t = 0, k = 0; t < l; t += 46, k++) { g.moveTo(...p(t, k % 2 ? w : -w)); g.lineTo(...p(Math.min(l, t + 46), k % 2 ? -w : w)); }
      g.stroke();
    }
    for (const m of VS.modules) {
      g.save(); g.translate(cx + m.pos[0] * s, cy - m.pos[1] * s); g.rotate(-m.deg);
      g.fillStyle = c.hull; g.fillRect(-m.half[0] * s, -m.half[1] * s, m.half[0] * 2 * s, m.half[1] * 2 * s);
      g.fillStyle = c.edge; for (let i = -2; i < 3; i++) g.fillRect(-m.half[0] * s * 0.7, i * m.half[1] * 0.36 * s, m.half[0] * 1.4 * s, Math.max(1, 5 * s));
      g.restore();
    }
    const n = Math.round(lit * VS.cells.length), gapA = 0.0032;
    VS.cells.forEach((q, i) => {
      const on = i < n, now = i === n && lit < 1, o = q.outer * 1.12;
      quad(q.a0, q.a1, R - o, R + o, c.hull);
      // Broken ends: the last cell of each arc has lost plates.
      const r0 = q.end ? R - o * 0.35 : R - o * 0.78, fill = now ? c.now : on ? c.lit : c.off;
      quad(q.a0 + gapA, q.a1 - gapA, r0, R + o * 0.3, fill);
      quad(q.a0 + gapA, q.a1 - gapA, R + o * 0.44, R + o * (q.end ? 0.6 : 0.8), fill);
      if (q.tunnel) quad(q.a0 + gapA * 3, q.a1 - gapA * 3, R - o * 0.3, R - o * 0.12, c.hull);
      if (q.end) { const a = q.end < 0 ? q.a0 : q.a1, d = q.end * 0.012; for (const k of [-0.7, -0.1, 0.5]) poly([at(a, R + o * k), at(a + d * (1.4 - k), R + o * (k + 0.1)), at(a, R + o * (k + 0.26))], c.hull); }
    });
    // Drum and hub.
    quad(0, TAU - 1e-4, 145, 240, c.hull);
    for (let i = 0; i < 24; i++) quad((i / 24) * TAU + 0.02, ((i + 1) / 24) * TAU - 0.02, 168, 222, i / 24 < lit ? c.lit : c.off);
    quad(0, TAU - 1e-4, 55, 150, c.hull);
    quad(0, TAU - 1e-4, 96, 104, c.edge);
  };

  VS.drawRock = (g, x, y, r, variant, fill, face) => {
    const rnd = VS.rng((variant * 1e6) | 0), pts = [];
    for (let i = 0; i < 11; i++) { const a = (i / 11) * TAU, k = r * (0.78 + rnd() * 0.34); pts.push([x + Math.cos(a) * k, y + Math.sin(a) * k]); }
    const path = (o, k) => { g.beginPath(); pts.forEach(([px, py], i) => { const X = x + (px - x) * k + o, Y = y + (py - y) * k + o; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); };
    g.fillStyle = fill; path(0, 1); g.fill();
    g.fillStyle = face; path(-r * 0.16, 0.7); g.fill();
  };
  VS.canvas = (el) => { const d = Math.min(devicePixelRatio, 2); el.width = innerWidth * d; el.height = innerHeight * d; const g = el.getContext('2d'); g.scale(d, d); return g; };
})();
