"""
Texture painter. Works on the baked surface data (one row per used texel), so
panel lines, wear and markings are placed in metres on the ship and run across
UV seams. Outputs base colour, normal, occlusion-roughness-metalness, emission.
"""
import numpy as np

# id: name, sRGB colour, roughness, metalness
MATS = {
    0: ('hull', (184, 180, 168), 0.52, 0.0),
    1: ('hull2', (92, 95, 97), 0.55, 0.0),
    2: ('steel', (150, 148, 144), 0.38, 1.0),
    3: ('machinery', (52, 53, 55), 0.55, 0.65),
    4: ('accent', (176, 128, 44), 0.5, 0.0),
    5: ('burnt', (112, 98, 90), 0.42, 1.0),
    6: ('rubber', (26, 26, 27), 0.82, 0.0),
    7: ('suit', (120, 92, 58), 0.85, 0.0),
    8: ('helmet', (196, 192, 184), 0.35, 0.0),
    9: ('screen', (10, 14, 16), 0.25, 0.0),
    10: ('copper', (168, 112, 76), 0.4, 1.0),
    11: ('gunmetal', (66, 67, 70), 0.36, 0.95),
    12: ('hot', (40, 34, 30), 0.6, 0.6),
    13: ('visor', (14, 12, 10), 0.08, 0.2),
    14: ('lamp', (210, 205, 190), 0.3, 0.0),
}
PAINTED = (0, 1, 4)


def lin(c):
    c = np.asarray(c, dtype=np.float32) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def h2(a, b, seed=0):
    """Hash of two integer arrays to 0..1."""
    a = np.asarray(a).astype(np.int64)
    b = np.asarray(b).astype(np.int64)
    x = (a * 374761393 + b * 668265263 + seed * 2147483647) & 0xFFFFFFFF
    x = ((x ^ (x >> 13)) * 1274126177) & 0xFFFFFFFF
    x = ((x ^ (x >> 16)) * 2246822519) & 0xFFFFFFFF
    return ((x ^ (x >> 15)) & 0xFFFFFF).astype(np.float32) / 0xFFFFFF


_LAT = np.random.default_rng(7).random((32, 32, 32)).astype(np.float32)


def noise(p, off=0.0):
    """Value noise, 0..1, of points (n, 3)."""
    p = p + off
    f = np.floor(p)
    i = f.astype(np.int32)
    t = (p - f).astype(np.float32)
    t = t * t * (3 - 2 * t)
    x0, y0, z0 = (i[:, k] & 31 for k in range(3))
    x1, y1, z1 = ((i[:, k] + 1) & 31 for k in range(3))
    u, v, w = t[:, 0], t[:, 1], t[:, 2]
    a = _LAT[x0, y0, z0] * (1 - u) + _LAT[x1, y0, z0] * u
    b = _LAT[x0, y1, z0] * (1 - u) + _LAT[x1, y1, z0] * u
    c = _LAT[x0, y0, z1] * (1 - u) + _LAT[x1, y0, z1] * u
    d = _LAT[x0, y1, z1] * (1 - u) + _LAT[x1, y1, z1] * u
    return (a * (1 - v) + b * v) * (1 - w) + (c * (1 - v) + d * v) * w


def fbm(p, octaves=4, off=0.0, gain=0.5):
    s, a, t = 0, 1.0, 0
    for k in range(octaves):
        s = s + a * noise(p * 2.03 ** k, off + 9.7 * k)
        t += a
        a *= gain
    return s / t


# ------------------------------------------------------------------ lettering

_FONT = {  # strokes on a 4 x 6 grid
    '0': [(0, 0, 0, 6), (0, 6, 4, 6), (4, 6, 4, 0), (4, 0, 0, 0)], '1': [(2, 0, 2, 6), (2, 6, 1, 5)],
    '2': [(0, 6, 4, 6), (4, 6, 4, 3), (4, 3, 0, 3), (0, 3, 0, 0), (0, 0, 4, 0)],
    '3': [(0, 6, 4, 6), (4, 6, 4, 0), (0, 3, 4, 3), (0, 0, 4, 0)], '4': [(0, 6, 0, 3), (0, 3, 4, 3), (4, 6, 4, 0)],
    '5': [(4, 6, 0, 6), (0, 6, 0, 3), (0, 3, 4, 3), (4, 3, 4, 0), (4, 0, 0, 0)],
    '6': [(4, 6, 0, 6), (0, 6, 0, 0), (0, 0, 4, 0), (4, 0, 4, 3), (4, 3, 0, 3)], '7': [(0, 6, 4, 6), (4, 6, 1.5, 0)],
    '8': [(0, 0, 0, 6), (0, 6, 4, 6), (4, 6, 4, 0), (4, 0, 0, 0), (0, 3, 4, 3)],
    '9': [(0, 0, 4, 0), (4, 0, 4, 6), (4, 6, 0, 6), (0, 6, 0, 3), (0, 3, 4, 3)], '-': [(0.7, 3, 3.3, 3)],
    'A': [(0, 0, 0, 4), (0, 4, 2, 6), (2, 6, 4, 4), (4, 4, 4, 0), (0, 2.6, 4, 2.6)], 'C': [(4, 6, 0, 6), (0, 6, 0, 0), (0, 0, 4, 0)],
    'D': [(0, 0, 0, 6), (0, 6, 2.6, 6), (2.6, 6, 4, 4.6), (4, 4.6, 4, 1.4), (4, 1.4, 2.6, 0), (2.6, 0, 0, 0)],
    'E': [(4, 6, 0, 6), (0, 6, 0, 0), (0, 0, 4, 0), (0, 3, 3, 3)], 'F': [(4, 6, 0, 6), (0, 6, 0, 0), (0, 3, 3, 3)],
    'G': [(4, 6, 0, 6), (0, 6, 0, 0), (0, 0, 4, 0), (4, 0, 4, 3), (4, 3, 2, 3)], 'H': [(0, 0, 0, 6), (4, 0, 4, 6), (0, 3, 4, 3)],
    'I': [(2, 0, 2, 6)], 'K': [(0, 0, 0, 6), (4, 6, 0, 3), (0, 3, 4, 0)], 'L': [(0, 6, 0, 0), (0, 0, 4, 0)],
    'M': [(0, 0, 0, 6), (0, 6, 2, 3), (2, 3, 4, 6), (4, 6, 4, 0)], 'N': [(0, 0, 0, 6), (0, 6, 4, 0), (4, 0, 4, 6)],
    'O': [(0, 0, 0, 6), (0, 6, 4, 6), (4, 6, 4, 0), (4, 0, 0, 0)], 'P': [(0, 0, 0, 6), (0, 6, 4, 6), (4, 6, 4, 3), (4, 3, 0, 3)],
    'R': [(0, 0, 0, 6), (0, 6, 4, 6), (4, 6, 4, 3), (4, 3, 0, 3), (1.6, 3, 4, 0)],
    'S': [(4, 6, 0, 6), (0, 6, 0, 3), (0, 3, 4, 3), (4, 3, 4, 0), (4, 0, 0, 0)], 'T': [(0, 6, 4, 6), (2, 6, 2, 0)],
    'U': [(0, 6, 0, 0), (0, 0, 4, 0), (4, 0, 4, 6)], 'V': [(0, 6, 2, 0), (2, 0, 4, 6)],
    'W': [(0, 6, 1, 0), (1, 0, 2, 4), (2, 4, 3, 0), (3, 0, 4, 6)], 'X': [(0, 0, 4, 6), (0, 6, 4, 0)], ' ': [],
}


def text_mask(a, b, text, height, weight=0.85):
    """Coverage of stencil text centred on the origin of plane coordinates (a, b)."""
    u = height / 6.0
    adv = 5.7
    width = adv * len(text) - 1.7
    x, y = a / u + width / 2, b / u + 3
    out = np.zeros_like(x)
    for i, ch in enumerate(text):
        near = (x > i * adv - 1) & (x < i * adv + 5)
        if not near.any():
            continue
        q, r = x[near] - i * adv, y[near]
        d = np.full(q.shape, 9.0, dtype=np.float32)
        for x0, y0, x1, y1 in _FONT.get(ch, []):
            dx, dy = x1 - x0, y1 - y0
            t = np.clip(((q - x0) * dx + (r - y0) * dy) / (dx * dx + dy * dy), 0, 1)
            ex, ey = np.abs(q - x0 - t * dx), np.abs(r - y0 - t * dy)
            d = np.minimum(d, np.maximum(ex, ey))
        m = 1 - step(weight * 0.5, weight * 0.5 + 0.22, d)
        m *= step(0.12, 0.26, np.abs(q - 2.0)) if ch in '0689OQDB' else 1  # stencil bridge
        out[near] = np.maximum(out[near], m)
    return out


class Painter:
    def __init__(self, g, seed=1, mats=None):
        self.size = g['mask'].shape[0]
        self.mask = g['mask']
        self.idx = np.flatnonzero(self.mask.ravel())
        pick = lambda a: a.reshape(-1, *a.shape[2:])[self.idx]
        self.P = pick(g.pop('P')).astype(np.float32)
        self.N = pick(g.pop('N')).astype(np.float32)
        self.mat = pick(g.pop('mat'))
        self.s, self.t = pick(g.pop('pc')).astype(np.float32).T
        self.edge = pick(g.pop('edge'))
        self.ao = pick(g.pop('ao'))
        self.TN = pick(g.pop('TN'))
        # g is emptied as it is read: the full-size grids are the memory peak.
        self.seed = seed
        n = len(self.idx)
        table = dict(MATS)
        for k, v in (mats or {}).items():
            table[k] = v
        lut_c = np.zeros((32, 3), dtype=np.float32)
        lut_r, lut_m = np.full(32, 0.6, np.float32), np.zeros(32, np.float32)
        for k, (_, c, r, m) in table.items():
            lut_c[k], lut_r[k], lut_m[k] = lin(c), r, m
        self.table = table
        self.col = lut_c[self.mat]
        self.rough = lut_r[self.mat]
        self.metal = lut_m[self.mat]
        self.h = np.zeros(n, np.float32)      # metres
        self.emit = np.zeros((n, 3), np.float32)
        self.cav = np.ones(n, np.float32)     # small-scale occlusion
        self.painted = np.isin(self.mat, PAINTED)
        self.tpm = self._texels_per_metre()
        self.ao = self._soften(self.ao)
        self.edge = self._soften(self.edge)
        self.big = fbm(self.P * 0.55, 3, 3.1)
        self.mid = fbm(self.P * 2.3, 4, 17.0)
        self.fine = fbm(self.P * 13.0, 3, 5.0)
        self.grain = noise(self.P * 60.0, 2.0)
        self.no_panels = np.zeros(n, bool)

    # ------------------------------------------------------------ grid helpers

    def to_grid(self, a, fill=np.nan):
        g = np.full((self.size * self.size,) + a.shape[1:], fill, dtype=np.float32)
        g[self.idx] = a
        return g.reshape((self.size, self.size) + a.shape[1:])

    def _grad(self, a):
        """Per-texel derivatives (d/dcol, d/drow); zero across island borders."""
        g = self.to_grid(a)
        out = []
        for ax in (1, 0):
            f = np.roll(g, -1, ax) - g
            b = g - np.roll(g, 1, ax)
            m = np.where(np.isnan(f), b, np.where(np.isnan(b), f, (f + b) / 2))
            out.append(np.nan_to_num(m).reshape(-1)[self.idx])
        return out

    def _soften(self, a, keep=2):
        """3 x 3 blur inside islands: hides the stair steps of a bake where parts meet."""
        g = self.to_grid(a)
        w = (~np.isnan(g)).astype(np.float32)
        g = np.nan_to_num(g)
        for ax in (0, 1):
            g = g * keep + np.roll(g, 1, ax) + np.roll(g, -1, ax)
            w = w * keep + np.roll(w, 1, ax) + np.roll(w, -1, ax)
        return (g / np.maximum(w, 1e-6)).reshape(-1)[self.idx]

    def cockpit_light(self, c, color, reach=0.9, gain=0.5, width=0.52):
        """Instrument glow on whatever faces the panel at c."""
        d = np.asarray(c, dtype=np.float32) - self.P
        r = np.sqrt((d * d).sum(1)) + 1e-3
        k = np.clip((self.N * d).sum(1) / r, 0, 1) * np.exp(-r / reach) * (r < 2.2) * (np.abs(d[:, 0]) < width) * ~self.painted
        self.emit += (np.asarray(color, np.float32)[None] * (k * gain)[:, None]) * (0.25 + self.col)

    def _texels_per_metre(self):
        t = 0
        for k in range(3):
            a, b = self._grad(self.P[:, k])
            t = t + a * a + b * b
        return 1 / np.sqrt(np.maximum(t / 2, 1e-12))

    def texels(self, d, coord):
        """Turn a distance in panel coordinates into real texels, whatever the stretch."""
        a, b = self._grad(coord)
        g = np.sqrt(a * a + b * b)
        g = np.where((g > 5) | (g < 1e-7), 1 / self.tpm, g)
        return d / g

    # ------------------------------------------------------------ mixing

    def mix(self, m, color=None, rough=None, metal=None):
        m = np.clip(m, 0, 1)
        if color is not None:
            c = color if isinstance(color, np.ndarray) and color.dtype == np.float32 else lin(color)
            self.col += (c - self.col) * m[:, None]
        if rough is not None:
            self.rough += (rough - self.rough) * m
        if metal is not None:
            self.metal += (metal - self.metal) * m

    def shade(self, k):
        self.col *= np.clip(k, 0, 4)[:, None]

    # ------------------------------------------------------------ panels

    def panels(self, row=(0.35, 0.8), length=(0.6, 1.9), where=None, split=0.35, groove=0.0045, seed=0, fasteners=True):
        """
        Irregular plating in panel coordinates: rows around the part, plates along
        it, some plates split again. Stores the plate ids for later layers.
        """
        w = self.painted & ~self.no_panels if where is None else where
        i = np.flatnonzero(w)
        s, t = self.s[i], self.t[i]
        rng = np.random.default_rng(self.seed * 31 + seed)
        t0, t1 = t.min() - 1, t.max() + 1
        rows = [t0]
        while rows[-1] < t1:
            rows.append(rows[-1] + rng.uniform(*row))
        rows = np.array(rows, dtype=np.float32)
        r = np.clip(np.searchsorted(rows, t, side='right') - 1, 0, len(rows) - 2)
        dt = np.minimum(t - rows[r], rows[r + 1] - t)
        mean = (length[0] + length[1]) / 2
        # Plate borders: a jittered lattice per row, so no search is needed.
        q = s / mean + h2(r, r * 0, 3) * 7
        c = np.floor(q)
        jit = lambda k: k + (h2(k, r, self.seed + 11) - 0.5) * (length[1] - length[0]) / mean * 0.9
        lo, hi = jit(c), jit(c + 1)
        c = np.where(q < lo, c - 1, np.where(q >= hi, c + 1, c))
        lo, hi = jit(c), jit(c + 1)
        ds = np.minimum(q - lo, hi - q) * mean
        pid = h2(c, r, self.seed + 5)
        # Second level: some plates split lengthwise or across.
        k = h2(c, r, self.seed + 21)
        mid_s = np.abs(q - (lo + hi) / 2) * mean
        mid_t = np.abs(t - (rows[r] + rows[r + 1]) / 2)
        ds = np.where(k < split / 2, np.minimum(ds, mid_s), ds)
        dt = np.where((k > split / 2) & (k < split), np.minimum(dt, mid_t), dt)
        sub = np.where(k < split / 2, q > (lo + hi) / 2, np.where(k < split, t > (rows[r] + rows[r + 1]) / 2, False))
        pid2 = h2(c * 2 + sub, r, self.seed + 6)
        full = np.full(len(self.idx), 9.0, np.float32)
        full[i] = ds
        dsx = self.texels(full, self.s)[i]
        full[:] = 9.0
        full[i] = dt
        dtx = self.texels(full, self.t)[i]
        px = np.minimum(dsx, dtx)
        tpm = self.tpm[i]
        d = px / tpm                                   # metres to the nearest seam
        half = np.maximum(0.004, 0.75 / tpm)
        g = 1 - step(half * 0.6, half * 1.7, d)
        self.h[i] -= g * groove
        self.cav[i] *= 1 - 0.72 * g
        lift = np.where(pid2 > 0.86, 0.004, np.where(pid2 < 0.1, -0.003, 0))
        self.h[i] += lift * step(half, half * 2.4, d)
        if fasteners:
            pitch = 0.085
            has = h2(c * 2 + sub, r, self.seed + 40) > 0.3
            inset = 0.032
            du = np.where(dsx < dtx, t, s)
            across = np.abs(d - inset)
            along = np.abs((du / pitch) % 1 - 0.5) * pitch
            rr = np.hypot(across, along)
            size = np.maximum(0.0075, 0.8 / tpm)
            f = (1 - step(size * 0.55, size * 1.25, rr)) * has
            self.h[i] -= f * 0.003
            self.cav[i] *= 1 - 0.6 * f
        self.pd = np.full(len(self.idx), 9.0, np.float32)
        self.pd[i] = d
        self.pid = np.zeros(len(self.idx), np.float32)
        self.pid[i] = pid2
        self.pgroup = np.zeros(len(self.idx), np.float32)
        self.pgroup[i] = pid
        return i

    def plate_tones(self, spread=0.16, swaps=()):
        """Each plate its own tone; swaps: [(share, colour, roughness, metalness)] are replaced plates."""
        p = self.painted
        self.shade(np.where(p, 1 + (self.pid - 0.5) * spread + (self.pgroup - 0.5) * spread * 0.6, 1))
        self.rough += np.where(p, (h2(self.pid * 9999, 0 * self.idx, 4) - 0.5) * 0.16, 0)
        x = h2(self.pid * 99999, self.pgroup * 9999, 9)
        lo = 0.0
        for share, c, r, m in swaps:
            sel = p & (x >= lo) & (x < lo + share)
            self.mix(sel * 1.0, c, r, m)
            lo += share

    # ------------------------------------------------------------ projected features

    def project(self, c, n, up, w, h, depth=0.6, facing=0.35):
        """Texels inside a box around c facing n. Returns (indices, a, b): a runs right, b up, seen from outside."""
        n = np.asarray(n, float) / np.linalg.norm(n)
        up = np.asarray(up, float)
        up = up - n * up.dot(n)
        up /= np.linalg.norm(up)
        right = np.cross(up, n)
        d = self.P - np.asarray(c, dtype=np.float32)
        a, b, e = d @ right.astype(np.float32), d @ up.astype(np.float32), d @ n.astype(np.float32)
        k = (np.abs(a) < w / 2) & (np.abs(b) < h / 2) & (np.abs(e) < depth) & (self.N @ n.astype(np.float32) > facing)
        i = np.flatnonzero(k)
        return i, a[i], b[i]

    def text(self, c, n, up, text, height, color, wear=0.45, **kw):
        i, a, b = self.project(c, n, up, height * len(text) * 1.1, height * 1.3, **kw)
        if not len(i):
            print('WARN text off the hull:', text)
            return
        m = text_mask(a, b, text, height) * self.painted[i]
        m *= step(wear - 0.12, wear + 0.05, self.mid[i] * 0.55 + self.fine[i] * 0.45 + 0.12)
        self.col[i] += (lin(color) - self.col[i]) * (m * 0.9)[:, None]

    def rect(self, c, n, up, w, h, color, wear=0.4, rough=None, soft=0.004, only=None, **kw):
        i, a, b = self.project(c, n, up, w + 0.05, h + 0.05, **kw)
        m = (1 - step(-soft, soft, np.abs(a) - w / 2)) * (1 - step(-soft, soft, np.abs(b) - h / 2))
        m *= step(wear - 0.1, wear + 0.06, self.mid[i] * 0.6 + self.fine[i] * 0.4 + 0.12)
        m *= self.painted[i] if only is None else np.isin(self.mat[i], only)
        self.col[i] += (lin(color) - self.col[i]) * (m * 0.92)[:, None]
        if rough is not None:
            self.rough[i] += (rough - self.rough[i]) * m

    def hatch(self, c, n, up, w, h, r=0.04, raised=0.0, bolts=True, tone=1.0, handle=True, **kw):
        """Rounded service door with a seam, bolts and a latch."""
        i, a, b = self.project(c, n, up, w * 1.3, h * 1.3, **kw)
        if not len(i):
            return
        qx, qy = np.abs(a) - w / 2 + r, np.abs(b) - h / 2 + r
        d = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r
        half = np.maximum(0.005, 0.8 / self.tpm[i])
        inside = d < half
        # Clear the plating pattern under the door first.
        keep = ~inside
        self.h[i] = np.where(inside, 0, self.h[i])
        self.cav[i] = np.where(inside, 1, self.cav[i])
        self.pd[i] = np.where(inside, np.maximum(0, -d), self.pd[i])
        g = 1 - step(half * 0.5, half * 1.6, np.abs(d))
        self.h[i] -= g * 0.006
        self.cav[i] *= 1 - 0.75 * g
        self.h[i] += raised * (1 - step(-half * 2, 0, d))
        self.col[i] *= np.where(inside, tone, 1)[:, None]
        if bolts:
            e = np.abs(d + 0.03)
            per = np.where(np.abs(qx) > np.abs(qy), b, a) if w > h else np.where(qx > qy, b, a)
            rr = np.hypot(e, np.abs((per / 0.1) % 1 - 0.5) * 0.1)
            sz = np.maximum(0.008, 0.8 / self.tpm[i])
            f = 1 - step(sz * 0.5, sz * 1.2, rr)
            self.h[i] -= f * 0.002
            self.cav[i] *= 1 - 0.4 * f
        if handle and min(w, h) > 0.18:
            q = np.maximum(np.abs(a) - 0.05, np.abs(b + h * 0.22) - 0.018)
            f = 1 - step(-0.004, 0.006, q)
            self.h[i] -= f * 0.008
            self.cav[i] *= 1 - 0.6 * f
        del keep

    def louvres(self, c, n, up, w, h, count=8, deep=0.02, color=(38, 38, 40), **kw):
        """A vent: slats across b inside a rim."""
        i, a, b = self.project(c, n, up, w * 1.2, h * 1.2, **kw)
        if not len(i):
            return
        d = np.maximum(np.abs(a) - w / 2, np.abs(b) - h / 2)
        ins = d < 0
        u = ((b + h / 2) / h * count) % 1
        slat = np.where(ins, -deep * (1 - u), 0)
        self.h[i] = np.where(ins, slat, self.h[i])
        k = np.where(ins, 0.25 + 0.75 * u, 1)
        self.cav[i] = np.where(ins, k, self.cav[i])
        m = ins * (0.55 + 0.45 * (u < 0.55))
        self.col[i] += (lin(color) - self.col[i]) * m[:, None]
        self.metal[i] = np.where(ins, 0.6, self.metal[i])
        self.pd[i] = np.where(ins, 9, self.pd[i])
        g = (1 - step(0.006, 0.014, np.abs(d - 0.006)))
        self.h[i] += g * 0.006

    def greeble(self, i, a, b, w, h, seed=0, cell=0.22, depth=0.09, colors=None):
        """Dense small machinery as a height field over the given texels: blocks, pipes, finned coolers, junctions."""
        rng = np.random.default_rng(seed + 100)
        z = np.zeros(len(i), np.float32)
        tone = np.zeros(len(i), np.float32)
        count = int(w * h / (cell * cell) * 1.5) + 4
        cavity = np.full(len(i), 1.0, np.float32)
        for k in range(count):
            x, y = rng.uniform(-w / 2, w / 2), rng.uniform(-h / 2, h / 2)
            sw, sh = cell * rng.uniform(0.25, 1.4), cell * rng.uniform(0.2, 0.8)
            if rng.random() < 0.5:
                sw, sh = sh, sw
            top = depth * rng.uniform(0.25, 1.0)
            d = np.maximum(np.abs(a - x) - sw / 2, np.abs(b - y) - sh / 2)
            near = d < 0.03
            kind = rng.random()
            body = top * (1 - step(-0.008, 0.002, d))
            if kind < 0.22:
                body = body * (0.72 + 0.28 * (((a - x) / 0.05) % 1 > 0.42))
            elif kind < 0.42:
                rr = np.hypot(a - x, b - y)
                body = top * (1 - step(sh * 0.4 - 0.006, sh * 0.4, rr)) * np.where(rr < sh * 0.2, 0.6, 1)
            up = near & (body > z)
            z[up] = body[up]
            tone[up] = rng.random()
            low = near & (d > 0)
            cavity[low] = np.minimum(cavity[low], 0.45 + d[low] / 0.03 * 0.55)
        for k in range(max(2, int((w + h) / cell * 0.7))):
            along = rng.random() < 0.7
            p, q = (a, b) if along else (b, a)
            L, W = (w, h) if along else (h, w)
            y = rng.uniform(-W / 2, W / 2)
            jog = rng.uniform(-L / 2, L / 2)
            shift = rng.choice([-1, 1]) * rng.uniform(0.04, 0.12)
            line = y + shift * step(jog - 0.04, jog + 0.04, p)
            r = rng.uniform(0.012, 0.026)
            e = np.abs(q - line)
            pipe = np.where(e < r, depth * rng.uniform(0.5, 1.05) + np.sqrt(np.maximum(r * r - e * e, 0)) - r, 0)
            clamp_ = (np.abs((p / 0.31) % 1 - 0.5) < 0.05) & (e < r * 1.5)
            pipe = np.where(clamp_, pipe + 0.008, pipe)
            up = pipe > z
            z[up] = pipe[up]
            tone[up] = 2 + rng.random()
            low = (e > r) & (e < r + 0.03)
            cavity[low] = np.minimum(cavity[low], 0.5 + (e[low] - r) / 0.03 * 0.5)
        self.h[i] = z - depth
        self.cav[i] = cavity * (0.5 + 0.5 * np.clip(z / depth, 0, 1))
        base = colors or [(84, 86, 88), (128, 127, 122), (158, 148, 124), (104, 88, 68), (66, 68, 72)]
        pal = np.stack([lin(c) for c in base])
        pick = np.where(tone >= 2, (tone * 13).astype(int) % len(base), (tone * 9).astype(int) % len(base))
        c = pal[pick] * (0.7 + 0.6 * (tone % 1))[:, None]
        self.col[i] = c
        self.metal[i] = np.where(tone >= 2, 0.8, 0.25)
        self.rough[i] = 0.42 + 0.25 * (tone % 1)
        self.pd[i] = 9
        self.painted[i] = False

    def bay(self, c, n, up, w, h, seed=0, cell=0.2, deep=0.09, **kw):
        """A plate left off: a dark recess full of machinery, with a lipped rim."""
        i, a, b = self.project(c, n, up, w, h, **kw)
        if not len(i):
            print('WARN bay off the hull')
            return
        self.greeble(i, a, b, w, h, seed, cell, deep)
        d = np.maximum(np.abs(a) - w / 2, np.abs(b) - h / 2)
        self.cav[i] *= 0.4 + 0.6 * step(0, 0.05, -d)

    def machinery(self, mats=(3,), seed=0, cell=0.16, depth=0.05):
        """Greeble every surface of these materials, mapped by panel coordinates."""
        i = np.flatnonzero(np.isin(self.mat, mats) & (self.tpm > 20))
        if not len(i):
            return
        # Tile a patch so large areas stay cheap.
        size = 1.6
        a = (self.s[i] % size) - size / 2
        b = (self.t[i] % size) - size / 2
        ao = self.ao[i]
        self.greeble(i, a, b, size, size, seed, cell, depth)
        self.cav[i] *= 0.5 + 0.5 * ao

    def scatter(self, count, seed=0, ink=(52, 53, 55)):
        """Small fittings a maintained machine collects: filler caps, ports, little vents, stencil notes, warning marks."""
        rng = np.random.default_rng(seed + self.seed)
        ok = np.flatnonzero(self.painted & (self.pd > 0.06) & (self.pd < 5) & (self.ao > 0.55))
        if not len(ok):
            return
        for k in rng.choice(ok, count):
            c, n = self.P[k], self.N[k]
            up = (0, 1, 0) if abs(n[1]) < 0.75 else (0, 0, -1)
            kind = rng.random()
            if kind < 0.24:      # flush cap with a slot
                r = rng.uniform(0.035, 0.07)
                i, a, b = self.project(c, n, up, r * 3, r * 3, depth=0.12)
                d = np.hypot(a, b) - r
                half = np.maximum(0.004, 0.8 / self.tpm[i])
                g = 1 - step(half * 0.5, half * 1.5, np.abs(d))
                slot = (np.abs(b) < 0.008) & (np.abs(a) < r * 0.6)
                self.h[i] -= g * 0.005 + slot * 0.003
                self.cav[i] *= 1 - 0.7 * np.maximum(g, slot * 0.8)
                if rng.random() < 0.4:
                    ring = 1 - step(0.0, 0.006, np.abs(d - 0.022) - 0.007)
                    self.col[i] += (lin((150, 60, 40) if rng.random() < 0.5 else (168, 130, 52)) - self.col[i]) * (ring * 0.8)[:, None]
                elif rng.random() < 0.4:
                    self.col[i] += (lin((120, 118, 114)) - self.col[i]) * ((d < 0) * 0.9)[:, None]
                    self.metal[i] = np.where(d < 0, 0.9, self.metal[i])
            elif kind < 0.46:    # little door
                self.hatch(c, n, up, rng.uniform(0.12, 0.34), rng.uniform(0.09, 0.2), 0.02, 0.002, handle=False,
                           bolts=False, tone=rng.choice([0.78, 0.9, 1.05]), depth=0.12)
            elif kind < 0.6:
                self.louvres(c, n, up, rng.uniform(0.12, 0.3), rng.uniform(0.08, 0.16), int(rng.integers(3, 6)), 0.012, depth=0.12)
            elif kind < 0.7:     # raised block with two bolts
                w, h = rng.uniform(0.08, 0.2), rng.uniform(0.05, 0.1)
                i, a, b = self.project(c, n, up, w * 1.6, h * 1.8, depth=0.12)
                d = np.maximum(np.abs(a) - w / 2, np.abs(b) - h / 2)
                self.h[i] += 0.014 * (1 - step(-0.01, 0.002, d))
                self.cav[i] *= np.where(d > 0, 0.55 + 0.45 * step(0, 0.025, d), 1)
                bolt = np.hypot(np.abs(a) - w * 0.32, b) < 0.012
                self.cav[i] *= np.where(bolt, 0.4, 1)
                self.col[i] *= 0.62
            else:                # stencilled note: lines of small type, too small to read
                w, rows = rng.uniform(0.14, 0.42), int(rng.integers(1, 5))
                i, a, b = self.project(c, n, up, w, rows * 0.036, depth=0.12)
                row = np.floor(b / 0.036)
                word = h2(np.floor(a / 0.019), row, int(k) & 1023) > 0.28
                m = word * (np.abs((b / 0.036) % 1 - 0.5) < 0.27) * (h2(row, row * 0, int(k) & 511) * 0.6 + 0.4 > a / w + 0.5)
                c1 = (140, 52, 38) if rng.random() < 0.25 else ink
                self.col[i] += (lin(c1) - self.col[i]) * (m * 0.72 * step(0.3, 0.45, self.fine[i]))[:, None]

    # ------------------------------------------------------------ history

    def soot(self, c, axis, length, r0, r1, strength=0.9, color=(20, 18, 17)):
        """A plume of dirt from c along axis, widening from r0 to r1."""
        ax = np.asarray(axis, float) / np.linalg.norm(axis)
        d = self.P - np.asarray(c, dtype=np.float32)
        u = d @ ax.astype(np.float32)
        q = np.sqrt(np.maximum((d * d).sum(1) - u * u, 0))
        t = u / length
        r = r0 + (r1 - r0) * np.clip(t, 0, 1)
        m = (1 - step(0.35, 1.0, q / r)) * step(-0.04, 0.02, t) * (1 - np.clip(t, 0, 1)) ** 1.1
        streak = noise(np.stack([d[:, 0] * 9, d[:, 1] * 9, u * 0.7], 1).astype(np.float32), 4)
        m = np.clip(m * strength * (0.45 + 0.9 * streak), 0, 0.96)
        self.mix(m, color, 0.85, 0.0)

    def streaks(self, strength=0.5, color=(58, 48, 38), seed=0):
        """Dirt dragged aft by the airflow, starting at seams."""
        v = np.stack([self.s * 0.45, self.t * 11.0, self.t * 0 + seed], 1).astype(np.float32)
        a = noise(v, 1.7) * 0.6 + noise(v * np.array([2.2, 2.6, 1], np.float32), 8.8) * 0.4
        m = step(0.56, 0.82, a) * step(0.35, 0.65, self.big) * strength
        self.mix(m * self.painted, color, 0.7)

    def grime(self, strength=0.8, color=(38, 33, 28)):
        occ = 1 - np.clip(self.ao, 0, 1)
        m = np.clip(occ * 1.5 - 0.12, 0, 1) * (0.5 + 0.8 * self.mid)
        seam = np.exp(-self.pd / 0.02) * step(0.42, 0.7, self.mid) * 0.5
        blot = step(0.56, 0.78, self.big * 0.5 + self.mid * 0.5) * 0.3
        m = np.clip((m + (seam + blot) * self.painted) * strength, 0, 0.92)
        self.mix(m, color, 0.78)

    def chips(self, amount=0.5, primer=(112, 108, 84), metal=(158, 154, 148), lead=1.0, edges=1.0):
        """Paint off down to primer and bare metal: rims, leading edges, plate seams, stone hits."""
        lead_w = np.clip(-self.N[:, 2] - 0.35, 0, 1) * 1.5 * lead
        rim = np.clip(self.edge * 9, 0, 1) * edges
        seam = np.exp(-self.pd / 0.014) * 0.5
        n = self.fine * 0.6 + self.mid * 0.4
        x = (rim * 0.75 + lead_w * 0.62 + seam * 0.5) * (0.55 + amount) + (n - 0.5) * 1.35 + (self.big - 0.5) * 0.35
        spots = noise(self.P * 24.0, 31.0)
        x = np.maximum(x, (spots - 0.86) * 5 * (0.2 + lead_w + 0.4 * self.big))
        a = step(0.52, 0.56, x) * self.painted
        b = step(0.62, 0.66, x) * self.painted
        self.mix(a, primer, 0.7, 0.0)
        self.mix(b, metal, 0.36, 1.0)
        self.h -= a * 0.0008 + b * 0.0006
        # Bare metal and machinery shine where they rub.
        m = rim * step(0.45, 0.6, n) * ~self.painted * (self.metal > 0.3)
        self.mix(m * 0.75, (168, 164, 158), 0.3, 1.0)

    def fade(self, amount=0.12):
        """Sun and heat: broad, soft shifts in tone and gloss."""
        self.shade(1 + (self.big - 0.5) * amount * 2 * self.painted + (self.mid - 0.5) * amount * self.painted)
        self.rough += (self.mid - 0.5) * 0.22 + (self.grain - 0.5) * 0.06

    def heat_tint(self, mats=(5,), z0=None, z1=None):
        """Straw, purple and blue temper colours along a nozzle."""
        i = np.flatnonzero(np.isin(self.mat, mats))
        if not len(i):
            return
        t = (self.s[i] * 0.9 + self.mid[i] * 0.9) % 1.6 / 1.6
        ramp = np.stack([lin(c) for c in ((126, 118, 110), (138, 116, 88), (112, 92, 88), (92, 98, 112), (118, 112, 106))])
        x = t * (len(ramp) - 1)
        k = np.clip(x.astype(int), 0, len(ramp) - 2)
        f = (x - k)[:, None]
        self.col[i] = (ramp[k] * (1 - f) + ramp[k + 1] * f) * (0.7 + 0.5 * self.mid[i])[:, None]
        self.rough[i] = 0.3 + 0.3 * self.mid[i]

    # ------------------------------------------------------------ output

    def finish(self, normal_gain=1.0):
        """Returns uint8 images: base, normal, orm, emit (row 0 at the bottom, as Blender stores them)."""
        dx, dy = self._grad(self.h)
        k = self.tpm * normal_gain
        nx, ny = np.clip(-dx * k, -1.15, 1.15), np.clip(-dy * k, -1.15, 1.15)
        tz = np.maximum(self.TN[:, 2], 0.05)
        n = np.stack([self.TN[:, 0] / tz + nx, self.TN[:, 1] / tz + ny, np.ones_like(nx)], 1)
        n /= np.linalg.norm(n, axis=1)[:, None]
        base = srgb(self.col * (0.55 + 0.45 * self.cav)[:, None])
        occ = np.clip(self.ao * 1.08, 0, 1) * self.cav
        orm = np.stack([occ, np.clip(self.rough, 0.06, 0.97), np.clip(self.metal, 0, 1)], 1)
        out = {}
        for name, a, fill in (('base', base, 0.35), ('normal', n * 0.5 + 0.5, None), ('orm', orm, 0.6), ('emit', srgb(self.emit), 0.0)):
            if name in ('base', 'orm'):
                a = np.stack([self._soften(a[:, k], 4) for k in range(3)], 1)   # takes the stair steps off painted edges
            out[name] = self._dilate(a.astype(np.float32), (0.5, 0.5, 1.0) if fill is None else (fill,) * 3)
        return out

    def _dilate(self, a, fill, rounds=10):
        g = self.to_grid(a, 0)
        m = self.mask.copy()
        for _ in range(rounds):
            s = np.zeros_like(g)
            c = np.zeros(m.shape, np.float32)
            for ax, d in ((0, 1), (0, -1), (1, 1), (1, -1)):
                mm = np.roll(m, d, ax)
                s += np.roll(g, d, ax) * mm[..., None]
                c += mm
            new = ~m & (c > 0)
            g[new] = s[new] / c[new][:, None]
            m |= new
        g[~m] = fill
        return (np.clip(g, 0, 1) * 255 + 0.5).astype(np.uint8)
