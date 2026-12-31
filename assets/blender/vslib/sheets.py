"""
Tiling texture sheets for the capital ships, painted as height fields with numpy.
Both are 64 m across, so 2048 px gives 3 cm per texel wherever the camera goes.
  plate: hull plating, repeats both ways
  trim:  rows of equipment that repeat along the hull; see ROWS
"""
import numpy as np

from .paint import h2, lin, srgb, step

METRES = 64.0
# name: height in metres, top to bottom of the sheet. Sum is 64.
ROWS = [('decks', 12), ('deck', 4), ('machinery', 10), ('pipes', 6), ('vents', 6), ('doors', 6), ('hazard', 2), ('light', 2), ('hangar', 14), ('rib', 2)]


def row_range(name, inset=0.06):
    """v range (0 at the bottom, as glTF import and Blender agree) of a trim row."""
    y = 0.0
    for n, h in ROWS:
        if n == name:
            return 1 - (y + h - inset) / METRES, 1 - (y + inset) / METRES
        y += h
    raise KeyError(name)


class Sheet:
    def __init__(self, size, base, rough, metal, seed):
        self.n = size
        self.ppm = size / METRES
        self.h = np.zeros((size, size), np.float32)
        self.col = np.ones((size, size, 3), np.float32) * lin(base)
        self.rough = np.full((size, size), rough, np.float32)
        self.metal = np.full((size, size), metal, np.float32)
        self.emit = np.zeros((size, size, 3), np.float32)
        self.rng = np.random.default_rng(seed)

    def px(self, m):
        return int(round(m * self.ppm))

    def rect(self, x, y, w, h, z=None, add=None, color=None, metal=None, rough=None, emit=None, tone=None):
        """Metres from the top left; wraps along x."""
        x0, y0, x1, y1 = self.px(x), self.px(y), max(self.px(x + w), self.px(x) + 1), max(self.px(y + h), self.px(y) + 1)
        xs = np.arange(x0, x1) % self.n
        ys = np.arange(max(0, y0), min(self.n, y1)) if not getattr(self, 'wrap', False) else np.arange(y0, y1) % self.n
        k = np.ix_(ys, xs)
        if z is not None:
            self.h[k] = z
        if add is not None:
            self.h[k] += add
        if color is not None:
            self.col[k] = lin(color)
        if tone is not None:
            self.col[k] *= tone
        if metal is not None:
            self.metal[k] = metal
        if rough is not None:
            self.rough[k] = rough
        if emit is not None:
            self.emit[k] = emit

    def noise(self, cells, seed=0):
        """Periodic value noise, 0..1; cells is (across, down)."""
        r = np.random.default_rng(seed + 991)
        g = r.random((cells[1], cells[0])).astype(np.float32)
        out = []
        for c in (cells[1], cells[0]):
            t = (np.arange(self.n) + 0.5) / self.n * c
            i = np.floor(t).astype(int)
            f = (t - i).astype(np.float32)
            out.append((i % c, (i + 1) % c, f * f * (3 - 2 * f)))
        (a, b, u), (c, d, v) = out
        top = g[a][:, c] * (1 - v) + g[a][:, d] * v
        bot = g[b][:, c] * (1 - v) + g[b][:, d] * v
        return top * (1 - u[:, None]) + bot * u[:, None]

    def blur(self, a, r):
        """Periodic box blur, radius in pixels."""
        for ax in (0, 1):
            p = np.concatenate([a.take(range(-r - 1, 0), ax), a, a.take(range(r), ax)], ax)
            c = np.cumsum(p, ax, dtype=np.float64)
            k = 2 * r + 1
            hi = c.take(range(k, k + self.n), ax)
            lo = c.take(range(0, self.n), ax)
            a = ((hi - lo) / k).astype(np.float32)
        return a

    def finish(self, wear, grime, bare=(150, 147, 141), gain=1.0):
        px = 1 / self.ppm
        cav = np.ones_like(self.h)
        for r, k in ((3, 1.1), (10, 0.55), (28, 0.22)):
            cav *= np.clip(1 - (self.blur(self.h, r) - self.h) / (r * px) * k, 0.25, 1.12)
        cav = np.minimum(cav, 1)
        dx = (np.roll(self.h, -1, 1) - np.roll(self.h, 1, 1)) / (2 * px) * gain
        dy = (np.roll(self.h, 1, 0) - np.roll(self.h, -1, 0)) / (2 * px) * gain
        slope = np.hypot(dx, dy)
        fine, mid, big = self.noise((160, 160), 1), self.noise((40, 40), 2), self.noise((9, 9), 3)
        # Wear on proud edges, grime in the lows, streaks along the hull.
        proud = np.clip((self.h - self.blur(self.h, 3)) / 0.03, 0, 1)
        m = step(0.62, 0.72, proud * 0.75 + fine * 0.45 + mid * 0.2 - 0.12) * wear * (self.metal < 0.5)
        self.col += (lin(bare) - self.col) * m[..., None]
        self.metal += (1 - self.metal) * m
        self.rough += (0.36 - self.rough) * m
        streak = step(0.52, 0.85, self.noise((14, 420), 4) * 0.6 + self.noise((40, 200), 5) * 0.4) * step(0.35, 0.7, big)
        g = np.clip((1 - cav) * 0.9 + streak * 0.42 + step(0.5, 0.85, mid * 0.5 + big * 0.5) * 0.25, 0, 0.85) * grime
        self.col += (lin((40, 36, 32)) - self.col) * g[..., None]
        self.rough = np.clip(self.rough + (mid - 0.5) * 0.24 + g * 0.2, 0.12, 0.95)
        self.col *= (0.94 + 0.12 * fine)[..., None]
        nx, ny = np.clip(-dx, -1.2, 1.2), np.clip(-dy, -1.2, 1.2)
        del slope
        nrm = np.stack([nx, ny, np.ones_like(nx)], -1)
        nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
        q = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)[::-1]
        return dict(base=q(srgb(self.col * (0.5 + 0.5 * cav)[..., None])), normal=q(nrm * 0.5 + 0.5),
                    orm=q(np.stack([cav, self.rough, self.metal], -1)), emit=q(srgb(self.emit)))


def plating(s, y0, height, rows, length, seed, groove=0.05, tones=(), spread=0.14, depth=0.10, swap=0.22):
    """Irregular plates in a band of the sheet; seams, steps and rows of bolts."""
    rng = np.random.default_rng(seed)
    y = y0
    while y < y0 + height - 0.05:
        h = min(rng.uniform(*rows), y0 + height - y)
        if y0 + height - (y + h) < rows[0] * 0.6:
            h = y0 + height - y
        cuts = [rng.uniform(0, length[0])]
        while cuts[-1] < METRES + cuts[0] - length[0]:
            cuts.append(cuts[-1] + rng.uniform(*length))
        cuts[-1] = cuts[0] + METRES
        for a, b in zip(cuts[:-1], cuts[1:]):
            t = 1 + (rng.random() - 0.5) * spread * 2
            lift = rng.choice([0, 0, 0, depth, depth * 0.5, -depth * 0.4])
            s.rect(a, y, b - a, h, add=lift, tone=t)
            if tones and rng.random() < swap:
                c, r, m = tones[int(rng.integers(len(tones)))]
                s.rect(a, y, b - a, h, color=c, rough=r, metal=m)
                s.rect(a, y, b - a, h, tone=t)
            s.rect(a, y, groove, h, add=-0.06)
            s.rect(a, y, b - a, groove, add=-0.06)
            if h > 1.0 and rng.random() < 0.6:          # bolts
                for q in np.arange(a + 0.3, b - 0.15, 0.5):
                    s.rect(q, y + 0.18, 0.07, 0.07, add=0.03)
                    s.rect(q, y + h - 0.2, 0.07, 0.07, add=0.03)
            if h > 1.6 and b - a > 2.5 and rng.random() < 0.35:    # a hatch, a vent or a rung ladder
                k = rng.random()
                x, yy = rng.uniform(a + 0.4, b - 1.9), y + h * 0.5 - 0.6
                if k < 0.5:
                    s.rect(x, yy, 1.3, 1.1, add=-0.05)
                    s.rect(x + 0.07, yy + 0.07, 1.16, 0.96, add=0.05, tone=rng.choice([0.8, 1.06]))
                    s.rect(x + 0.95, yy + 0.45, 0.16, 0.2, add=-0.04, tone=0.5)
                elif k < 0.8:
                    for q in range(6):
                        s.rect(x, yy + q * 0.18, 1.3, 0.1, add=-0.12, tone=0.4)
                else:
                    for q in np.arange(y + 0.1, y + h - 0.1, 0.3):
                        s.rect(x, q, 0.45, 0.06, add=0.08, tone=0.7)
        y += h


def tube(s, x, y, w, h, z, color, upright=False, **kw):
    """A cylinder lying in the sheet: round across its short side, its axis at height z."""
    r = (w if upright else h) / 2
    n = max(3, int(2 * r * s.ppm))
    for q in range(n):
        o = (q + 0.5) / n * 2 - 1
        k = dict(z=z + r * 0.8 * np.sqrt(1 - o * o), color=color, **kw)
        if upright:
            s.rect(x + w * q / n, y, w / n, h, **k)
        else:
            s.rect(x, y + h * q / n, w, h / n, **k)


def disc(s, x, y, r, z, color=None, tone=None, **kw):
    """A round face, as strips."""
    n = max(4, int(2 * r * s.ppm))
    for q in range(n):
        o = (q + 0.5) / n * 2 - 1
        half = r * np.sqrt(1 - o * o)
        s.rect(x - half, y - r + 2 * r * q / n, 2 * half, 2 * r / n, z=z, color=color, tone=tone, **kw)


def machinery(s, y0, height, seed, depth, palette, runs=(1, 1), pitch=(3.6, 6.4)):
    """
    An open equipment bay: frames every few metres, one machine between two frames, service
    pipes along the top and the bottom. Nothing is smaller than 0.12 m, about two texels in the
    file: finer parts only turn to noise. The kinds take turns, so neighbours always differ.
    """
    rng = np.random.default_rng(seed)
    pick = lambda: np.array(palette[int(rng.integers(len(palette)))]) * rng.uniform(0.85, 1.15)
    dark, steel = (44, 45, 47), dict(metal=0.8, rough=0.4)
    s.rect(0, y0, METRES, height, z=-depth, color=(34, 35, 37), rough=0.65, metal=0.4)
    cuts = np.cumsum(rng.uniform(*pitch, int(METRES / np.mean(pitch))))
    cuts = np.concatenate([[0], cuts / cuts[-1] * METRES])
    r = min(0.34, height * 0.045)
    top, low = y0 + 0.25 + runs[0] * r * 2.6, y0 + height - 0.25 - runs[1] * r * 2.6
    last = -1
    for a, b in zip(cuts[:-1], cuts[1:]):
        x, w, y, h = a + 0.55, b - a - 0.8, top + 0.2, low - top - 0.4
        z = -depth
        c = pick()
        kind = int(rng.integers(5))
        kind = (kind + 1) % 5 if kind == last else kind
        last = kind
        if kind == 0:                                       # tanks side by side, strapped down
            n = max(1, round(w / max(1.3, h * 0.36)))
            for k in range(n):
                q = x + w * k / n
                tube(s, q + 0.1, y + 0.1, w / n - 0.2, h - 0.2, z + 0.1, c, True, metal=0.2, rough=0.4)
                for e in (0.2, 0.72):
                    s.rect(q + 0.1, y + h * e, w / n - 0.2, 0.2, add=0.07, color=dark, **steel)
                s.rect(q + 0.1, y + 0.1, w / n - 0.2, 0.16, add=-0.12, tone=0.6)
                s.rect(q + 0.1, y + h - 0.26, w / n - 0.2, 0.16, add=-0.12, tone=0.6)
        elif kind == 1:                                     # a radiator: fins in a case, headers at both ends
            s.rect(x, y, w, h, z=z + 0.5, color=c, metal=0.3, rough=0.5)
            s.rect(x + 0.25, y + h * 0.16, w - 0.5, h * 0.68, z=z + 0.1, color=dark, metal=0.6)
            for q in np.arange(x + 0.3, x + w - 0.4, 0.34):
                s.rect(q, y + h * 0.16, 0.17, h * 0.68, z=z + 0.62, color=(128, 128, 125), **steel)
            s.rect(x + 0.25, y + h * 0.48, w - 0.5, 0.2, z=z + 0.7, color=c * 0.8, metal=0.3)
        elif kind == 2:                                     # a pump: stepped casing, bolted face, outlet to the pipe
            R = min(w, h) * 0.44
            mx, my = x + w * (0.5 if w < h * 1.3 else 0.36), y + h / 2
            s.rect(mx - R * 0.24, top - 0.3, R * 0.48, my - top, z=z + 0.4, color=c * 0.8, **steel)
            s.rect(mx - R * 0.7, my, R * 1.4, h / 2, z=z + 0.3, color=dark, metal=0.5)
            for e, up, tone in ((1.0, 0.45, 0.8), (0.82, 0.75, 1.05), (0.42, 0.95, 0.7), (0.2, 1.1, 1.2)):
                disc(s, mx, my, R * e, z + up, c * tone, metal=0.45, rough=0.42)
            for q in np.arange(10) / 10 * 2 * np.pi:
                disc(s, mx + np.cos(q) * R * 0.63, my + np.sin(q) * R * 0.63, 0.09, z + 0.86, (150, 148, 142), **steel)
            if w >= h * 1.3:                                # its motor beside it
                tube(s, mx + R * 1.15, my - h * 0.17, x + w - mx - R * 1.2, h * 0.34, z + 0.3, pick(), metal=0.3, rough=0.45)
        elif kind == 3:                                     # cabinets: doors, a vent each, a lamp here and there
            n = max(2, round(w / 1.25))
            s.rect(x, y, w, h, z=z + 0.7, color=c, metal=0.1, rough=0.5)
            for k in range(n):
                q, d = x + w * k / n, w / n
                s.rect(q + 0.06, y + 0.12, d - 0.12, h - 0.24, z=z + 0.8, tone=rng.uniform(0.85, 1.05))
                for e in range(4):
                    s.rect(q + 0.22, y + h * 0.62 + e * 0.26, d - 0.44, 0.13, z=z + 0.66, tone=0.45)
                s.rect(q + d - 0.3, y + h * 0.42, 0.12, 0.42, z=z + 0.9, color=(150, 148, 142), **steel)
                if rng.random() < 0.4:
                    s.rect(q + 0.26, y + 0.42, 0.3, 0.14, color=(200, 180, 140), emit=(1.0, 0.62, 0.25) if rng.random() < 0.7 else (0.3, 0.9, 0.5))
        else:                                               # a manifold: risers with a valve on each
            n = max(2, round(w / 1.15))
            for k in range(n):
                q, g = x + w * (k + 0.5) / n, 0.2 + 0.08 * (k % 2)
                tube(s, q - g, top - 0.3, 2 * g, low - top + 0.6, z + 0.35, c if k % 3 else pick(), True, metal=0.7, rough=0.4)
                my = y + h * (0.34 if k % 2 else 0.62)
                s.rect(q - g * 1.7, my - 0.36, g * 3.4, 0.72, z=z + 0.72, color=dark, **steel)
                disc(s, q, my, 0.24, z + 0.86, (150, 62, 40) if k % 3 == 0 else (140, 138, 132), metal=0.2)
    for n, y, d in ((runs[0], y0 + 0.25, 1), (runs[1], y0 + height - 0.25 - 2 * r, -1)):
        for k in range(n):
            tube(s, 0, y + d * k * r * 2.6, METRES, 2 * r, -depth * 0.45, pick(), metal=0.7, rough=0.42)
    for a in cuts[:-1]:                                     # frames last: they pass in front, and clamp the pipes
        s.rect(a - 0.05, y0, 0.45, height, z=-0.02, color=(84, 85, 87), metal=0.5, rough=0.5)
        s.rect(a + 0.1, y0, 0.15, height, z=-0.16, tone=0.7)
        for q in (y0 + 0.2, y0 + height - 0.3 - 2 * r):
            s.rect(a - 0.2, q, 0.75, 2 * r + 0.1, z=0.02, color=dark, **steel)


def pipework(s, y0, height, seed, count, z, r=(0.07, 0.3)):
    rng = np.random.default_rng(seed)
    cols = [(120, 118, 114), (92, 84, 74), (140, 96, 66), (70, 72, 76)]
    for _ in range(count):
        rad = rng.uniform(*r)
        y = rng.uniform(y0 + rad, y0 + height - rad)
        c = cols[int(rng.integers(len(cols)))]
        x = rng.uniform(0, METRES)
        run = 0.0
        while run < METRES:
            L = min(rng.uniform(6, 24), METRES - run)
            n = max(2, int(2 * rad * s.ppm))
            for q in range(n):
                o = (q + 0.5) / n * 2 - 1
                s.rect(x + run, y - rad + 2 * rad * q / n, L, 2 * rad / n, z=z + rad * np.sqrt(1 - o * o), color=c, metal=0.8, rough=0.42)
            for q in np.arange(1.5, L, 3.2):
                s.rect(x + run + q, y - rad * 1.25, 0.22, rad * 2.5, z=z + rad * 1.15, color=(74, 75, 78), metal=0.8)
            run += L
            y2 = float(np.clip(y + rng.choice([-1, 1]) * rng.uniform(0.3, 1.2), y0 + rad, y0 + height - rad))
            s.rect(x + run - rad, min(y, y2) - rad, 2 * rad, abs(y2 - y) + 2 * rad, z=z + rad * 0.95, color=c, metal=0.8, rough=0.42)
            y = y2


def windows(s, y0, decks, seed, lit=0.42, warm=(1.0, 0.72, 0.40), cool=(0.62, 0.82, 1.0)):
    """Deck lines at human scale: 4 m a deck, small windows in groups with long blank runs, a ledge and pipes between."""
    rng = np.random.default_rng(seed)
    for d in range(decks):
        y = y0 + d * 4
        s.rect(0, y + 0.95, METRES, 2.0, add=-0.22, tone=0.62)
        s.rect(0, y + 3.15, METRES, 0.22, add=0.24, tone=1.05)
        x = rng.uniform(0, 2)
        while x < METRES - 1.5:
            g = int(rng.integers(2, 9))
            on = rng.random() < lit + 0.15
            tint = np.array(cool if rng.random() < 0.16 else warm)
            for k in range(g):
                if x > METRES - 1.3:
                    break
                s.rect(x, y + 1.5, 0.66, 0.85, z=-0.30, color=(30, 32, 36), rough=0.12, metal=0.0)
                s.rect(x - 0.07, y + 1.4, 0.8, 0.08, add=0.1)
                if on and rng.random() < 0.86:
                    v = tint * rng.uniform(0.28, 1.0)
                    s.rect(x + 0.05, y + 1.56, 0.56, 0.73, emit=v)
                    if rng.random() < 0.4:     # somebody, or a console, in the way
                        s.rect(x + rng.uniform(0.05, 0.3), y + 1.9, 0.22, 0.4, emit=v * 0.2)
                x += 1.05
            x += rng.uniform(1.5, 9.0)
            if rng.random() < 0.4 and x < METRES - 2:
                s.rect(x - 0.9, y + 1.0, 0.8, 1.9, add=0.2, tone=0.75)


def trim_sheet(size, pal, seed):
    s = Sheet(size, pal['hull'], 0.55, 0.0, seed)
    y = {}
    t = 0.0
    for n, h in ROWS:
        y[n] = t
        t += h
    for n in ('decks', 'deck', 'vents', 'doors', 'hangar'):
        plating(s, y[n], dict(ROWS)[n], (1.0, 2.2), (2.0, 7.0), seed + int(y[n]), tones=pal['swaps'], spread=0.1)
    windows(s, y['decks'], 3, seed + 1, warm=pal['warm'])
    windows(s, y['deck'], 1, seed + 2, 0.55, warm=pal['warm'])
    machinery(s, y['machinery'], 10, seed + 3, 1.3, pal['parts'], (2, 1))
    machinery(s, y['pipes'], 6, seed + 5, 0.9, pal['parts'], (3, 1), (5.0, 8.5))
    rng = np.random.default_rng(seed + 7)
    x = 0.4
    while x < METRES - 3:          # vents: louvred banks between posts
        w = rng.uniform(3, 8)
        w = min(w, METRES - x - 0.4)
        s.rect(x, y['vents'] + 0.7, w, 4.6, z=-0.5, color=(34, 34, 36), metal=0.5)
        for q in np.arange(0.75, 5.2, 0.42):
            s.rect(x, y['vents'] + q, w, 0.24, z=-0.05 - 0.1 * (q % 0.84 > 0.42), color=pal['dark'], metal=0.4)
        for q in np.arange(x, x + w, 1.6):
            s.rect(q, y['vents'] + 0.7, 0.14, 4.6, z=0.05, color=pal['dark'], metal=0.4)
        x += w + rng.uniform(0.5, 2.5)
    d = y['doors']
    s.rect(0, d + 5.0, METRES, 0.3, z=0.5, color=pal['dark'])        # walkway, then its rail
    for q in np.arange(0, METRES, 2.0):
        s.rect(q, d + 3.8, 0.08, 1.2, z=0.42, color=(150, 120, 50))
    for q in (3.8, 4.35):
        s.rect(0, d + q, METRES, 0.07, z=0.42, color=(150, 120, 50))
    x = 2.0
    while x < METRES - 4:           # 2 m doors with a lamp over each
        s.rect(x - 0.15, d + 2.75, 1.5, 2.25, z=0.12, color=pal['dark'])
        s.rect(x, d + 2.9, 1.2, 2.1, z=-0.12, tone=1.2)
        s.rect(x + 0.57, d + 2.9, 0.05, 2.1, z=-0.2)
        s.rect(x + 0.2, d + 2.4, 0.8, 0.18, z=0.2, emit=np.array(pal['warm']) * 1.0)
        s.rect(x + 1.6, d + 0.4, 1.4, 1.5, add=0.25, tone=0.8)
        x += rng.uniform(5, 12)
    q = y['hazard']
    s.rect(0, q, METRES, 2, z=0.0, color=pal['accent'])
    xx = (np.arange(size) / s.ppm)[None]
    yy = np.arange(s.px(q), s.px(q + 2))[:, None] / s.ppm
    s.col[s.px(q):s.px(q + 2)] = np.where((((xx + yy) / 2) % 1 < 0.5)[..., None], lin(pal['accent']), lin((34, 34, 35)))
    q = y['light']
    s.rect(0, q, METRES, 2, z=-0.2, color=(60, 60, 60), metal=0.6)
    for k in np.arange(0, METRES, 4.0):
        s.rect(k + 0.3, q + 0.6, 3.4, 0.8, z=-0.1, color=(230, 226, 214), emit=np.array(pal['strip']))
    q = y['hangar']
    for k in range(3):
        x = 1.0 + k * 21.3
        s.rect(x, q + 2.0, 7.0, 3.0, z=-0.5, color=(30, 34, 38), rough=0.15)      # control room glass
        for c in range(5):
            s.rect(x + 0.1 + c * 1.4, q + 2.15, 1.2, 2.7, emit=np.array(pal['warm']) * rng.uniform(0.35, 0.9))
        s.rect(x + 9, q + 6.5, 9.0, 7.0, z=-0.6, color=pal['dark'])                  # vehicle door
        for c in np.arange(q + 6.7, q + 13.4, 0.8):
            s.rect(x + 9.1, c, 8.8, 0.62, z=-0.45, tone=1.25)
        s.rect(x + 8.8, q + 6.2, 9.4, 0.3, z=0.1, color=pal['accent'])
        s.rect(x + 2, q + 11.4, 1.3, 2.2, z=-0.3, tone=1.3)
        s.rect(x + 2.1, q + 10.9, 1.1, 0.2, z=0.1, emit=np.array(pal['warm']))
    pipework(s, q + 5.2, 1.0, seed + 8, 3, 0.05, (0.06, 0.16))
    q = y['rib']
    s.rect(0, q, METRES, 2, z=0, color=pal['dark'], metal=0.5)
    for k in np.arange(0, METRES, 1.0):
        s.rect(k + 0.15, q + 0.4, 0.7, 1.2, z=-0.25, tone=0.7)
    return s.finish(0.8, pal['grime'])


def plate_sheet(size, pal, seed):
    s = Sheet(size, pal['hull'], 0.55, 0.0, seed)
    s.wrap = True
    plating(s, 0, 64, (1.6, 5.2), (3.0, 13.0), seed + 20, tones=pal['swaps'], spread=pal['spread'], swap=pal['swap'])
    rng = np.random.default_rng(seed + 21)
    for _ in range(26):              # larger doors and doubler plates over the pattern
        x, y, w, h = rng.uniform(0, 64), rng.uniform(0, 64), rng.uniform(2, 6), rng.uniform(1.5, 4)
        s.rect(x, y, w, h, add=0.1, tone=rng.uniform(0.82, 1.1))
        s.rect(x, y, w, 0.05, add=-0.12)
        s.rect(x, y, 0.05, h, add=-0.12)
    return s.finish(pal['wear'], pal['grime'] * 0.8)


HELIOS = dict(hull=(176, 173, 163), dark=(84, 87, 90), accent=(158, 116, 44), swaps=[((150, 148, 138), 0.6, 0.0), ((132, 134, 133), 0.5, 0.0), ((158, 150, 130), 0.6, 0.0)],
              parts=[(120, 121, 118), (88, 90, 92), (150, 138, 112), (70, 72, 76)], warm=(1.0, 0.76, 0.46), strip=(0.75, 0.88, 1.0), grime=0.8, spread=0.1, swap=0.16, wear=0.5)
UMBRA = dict(hull=(70, 69, 70), dark=(42, 42, 45), accent=(96, 27, 23), swaps=[((88, 82, 73), 0.62, 0.0), ((52, 58, 64), 0.55, 0.0), ((76, 46, 37), 0.7, 0.1), ((104, 101, 95), 0.45, 0.8)],
             parts=[(78, 78, 79), (56, 58, 61), (98, 88, 72), (80, 54, 42)], warm=(1.0, 0.50, 0.20), strip=(1.0, 0.34, 0.14), grime=1.0, spread=0.15, swap=0.08, wear=0.28)
_ = h2
