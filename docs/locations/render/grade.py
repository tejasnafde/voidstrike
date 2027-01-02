"""
The sky, the fog and the glow: python grade.py <in folder> <out folder> [name ...]
Takes what Blender rendered (colour, cover, distance) and adds only what the game can do in shaders:
a sky, fog with light in it (a short ray march), sprites, bloom, tone mapping. Then PNG and webp.
STEP=2 in the environment works on half size, for a quick look.
"""
import os
import sys

import numpy as np
from PIL import Image

from noise import fbm, smooth, unit, value, worley

STEP = int(os.environ.get('STEP', '1'))


class Shot:
    def __init__(self, path):
        z = np.load(path)
        s = STEP
        self.rgb = z['rgb'][::s, ::s].astype(np.float32)
        self.a = z['a'][::s, ::s].astype(np.float32)[..., None]
        self.dist = z['dist'][::s, ::s]
        self.cam, self.R, fov = z['cam'], z['R'], float(z['fov'])
        self.h, self.w = self.a.shape[:2]
        self.k = np.tan(np.radians(fov) / 2)
        y, x = np.mgrid[0:self.h, 0:self.w]
        u = (2 * (x + 0.5) / self.w - 1) * self.k * self.w / self.h
        v = (1 - 2 * (y + 0.5) / self.h) * self.k
        self.dir = unit(u[..., None] * self.R[:, 0] + self.R[:, 1] + v[..., None] * self.R[:, 2]).astype(np.float32)
        # noise for the march that looks even, not grainy
        self.jit = np.mod(52.9829189 * np.mod(0.06711056 * x + 0.00583715 * y, 1), 1).astype(np.float32)

    def project(self, p):
        """World points to pixels, with distance ahead."""
        q = (np.asarray(p, float) - self.cam) @ self.R
        d = np.maximum(q[..., 1], 1e-3)
        return (q[..., 0] / d / self.k * self.h / self.w * 0.5 + 0.5) * self.w, (0.5 - q[..., 2] / d / self.k * 0.5) * self.h, q[..., 1]

    def march(self, f, near, far, steps, power=1.6):
        """f(points, t) -> density per metre, light colour. Returns light added and what still comes through."""
        L = np.zeros((self.h, self.w, 3), np.float32)
        T = np.ones((self.h, self.w, 1), np.float32)
        end = np.where(self.a[..., 0] > 0.5, np.minimum(self.dist, far), far)
        last = np.full((self.h, self.w), near, np.float32)
        for i in range(steps):
            t = near + (far - near) * ((i + self.jit) / steps) ** power
            t2 = near + (far - near) * ((i + 1) / steps) ** power
            dt = np.clip(np.minimum(t2, end) - last, 0, None)
            last = np.maximum(last, np.minimum(t2, end))
            live = dt > 0
            if not live.any():
                break
            t = np.minimum(t, end)[live]
            d, c = f(self.cam + self.dir[live] * t[:, None], t)
            tr = np.exp(-d * dt[live])[:, None]
            L[live] += T[live] * (1 - tr) * c
            T[live] *= tr
        # a light blur across the dither; edges stay because the fog itself is soft
        return L, T


def stars(s, n, seed, bright=1.0, tint=(1, 0.95, 0.9)):
    r = np.random.default_rng(seed)
    img = np.zeros((s.h, s.w, 3), np.float32)
    x, y, d = s.project(s.cam + unit(r.normal(size=(n, 3))) * 1e5)
    ok = (d > 0) & (x > 1) & (x < s.w - 2) & (y > 1) & (y < s.h - 2)
    m = np.minimum(r.pareto(1.6, n) * 0.10 + 0.05, 3.0)
    for px, py, b, h in zip(x[ok], y[ok], m[ok], r.random(ok.sum())):
        i, j = int(px), int(py)
        fx, fy = px - i, py - j
        c = b * bright * (np.array(tint) * (1 - h) + np.array((0.75, 0.85, 1.0)) * h)
        for a, wx in ((0, 1 - fx), (1, fx)):
            for e, wy in ((0, 1 - fy), (1, fy)):
                img[j + e, i + a] += c * wx * wy
    return img


def nebula(s, seed, a, b, size=0.9, low=0.0, high=0.7):
    d = s.dir / size
    w = np.stack([fbm(d * 1.7, 3, seed + k) for k in (1, 2, 3)], -1)
    n = fbm(d + w * 0.9, 6, seed)
    k = smooth(low, high, n + 0.18)[..., None]
    k2 = smooth(0.0, 0.6, fbm(d * 2.1 - w, 5, seed + 9))[..., None]
    return (np.array(a) * k * (1 - k2) + np.array(b) * k * k2).astype(np.float32)


def resize(img, w, h):
    return np.stack([np.asarray(Image.fromarray(img[..., c].astype(np.float32)).resize((w, h), Image.BILINEAR)) for c in range(3)], -1)


def blur3(img):
    for ax in (0, 1):
        p = np.pad(img, [(2, 2) if a == ax else (0, 0) for a in range(3)], 'edge')
        t = lambda k: np.take(p, range(k, k + img.shape[ax]), ax)  # noqa: E731
        img = (t(0) + 4 * t(1) + 6 * t(2) + 4 * t(3) + t(4)) / 16
    return img


def bloom(img, threshold=1.0, levels=7, spread=0.72):
    b = np.maximum(img - threshold, 0)
    b = b / (1 + b.max(-1, keepdims=True) * 0.03)
    chain = []
    w, h = img.shape[1], img.shape[0]
    for _ in range(levels):
        w, h = max(w // 2, 2), max(h // 2, 2)
        b = blur3(resize(b, w, h))
        chain.append(b)
    out = chain[-1]
    for b in chain[-2::-1]:
        out = b + resize(out, b.shape[1], b.shape[0]) * spread
    return resize(out, img.shape[1], img.shape[0]) * (1 - spread)


def rays(s, img, at, length=0.35, n=40, gain=0.5):
    """Light shafts away from a bright point, as the game could do in one pass."""
    x, y, d = s.project(at)
    if d <= 0:
        return 0 * img
    w, h = s.w // 4, s.h // 4
    small = resize(np.minimum(img, 6), w, h)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    acc = np.zeros_like(small)
    jit = np.mod(52.98 * np.mod(0.067 * xx + 0.0058 * yy, 1), 1)
    for i in range(n):
        k = 1 - length * (i + jit) / n
        ix = np.clip((x / 4 * STEP / STEP + (xx - x / 4) * k), 0, w - 1).astype(int)
        iy = np.clip((y / 4 + (yy - y / 4) * k), 0, h - 1).astype(int)
        acc += small[iy, ix] * (0.965 ** i)
    return blur3(resize(blur3(acc / n), s.w, s.h)) * gain


def tone(x, exposure=1.0):
    """Filmic curve close to the one the game uses (ACES fit)."""
    x = np.maximum(x, 0) * exposure * 0.6
    M = np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]])
    N = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]])
    x = x @ M.T
    x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081)
    x = np.clip(x @ N.T, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)


def finish(s, img, exposure=1.0, bloom_gain=0.5, threshold=0.9, vignette=0.35, lift=(0, 0, 0), sat=1.0):
    img = img + bloom(img, threshold) * bloom_gain
    y, x = np.mgrid[0:s.h, 0:s.w]
    r = np.hypot((x / s.w - 0.5) * 1.15, y / s.h - 0.5) / 0.76
    img = img * (1 - vignette * smooth(0.35, 1.05, r))[..., None]
    img = tone(img + np.array(lift), exposure)
    g = img @ np.array([0.3, 0.59, 0.11])
    img = g[..., None] + (img - g[..., None]) * sat
    n = np.random.default_rng(1).normal(0, 1, (s.h, s.w, 1))
    return np.clip(img + n * 0.006, 0, 1)


def over(s, sky, L=0, T=1):
    return (s.rgb + (1 - s.a) * sky) * T + L


# ------------------------------------------------------------------ places

def glasswake_wow(s):
    R = 14000.0
    sky = nebula(s, 5, (0.10, 0.018, 0.010), (0.020, 0.022, 0.040), 0.8) + stars(s, 26000, 3, 0.9)
    gap = lambda d: 320 + 1480 * np.exp(-(np.maximum(d, 0) / 2600.0) ** 1.15)  # noqa: E731
    def f(p, t):
        rho = np.sqrt(np.maximum(p[:, 1] ** 2 + (p[:, 2] + R) ** 2, 1))
        up = rho - R                                    # height over the rim
        bend = 420 * np.sin(p[:, 1] / 2300) + 160 * np.sin(p[:, 1] / 870)
        x = p[:, 0] - bend * np.exp(np.minimum(up, 0) / 6000)
        q = p / 900.0
        q[:, 2] *= 0.45
        n = np.clip(0.55 + 1.1 * fbm(q + 0.3, 4, 7), 0, 2)
        below = np.exp(-np.maximum(up + 2300, 0) / 720)            # deep glow
        wake = np.exp(-(x / (620 + 0.10 * np.maximum(up, 0))) ** 2) * np.exp(-np.maximum(up, 0) / 2600) * smooth(-2600, 400, up)
        veil = wake * np.clip(n - 0.45, 0, 2) ** 1.5
        d = 2.6e-4 * below * n * (np.abs(x) < gap(-up) + 500) + 2.1e-4 * veil
        # light falls off with height: white-orange below, deep red above
        k = np.clip((up + 3200) / 4200, 0, 1)[:, None]
        c = (1 - k) ** 2 * np.array((4.2, 1.25, 0.26)) + k * np.array((0.85, 0.105, 0.022)) * np.exp(-np.maximum(up, 0) / 3000)[:, None]
        return d, c
    L, T = s.march(f, 50, 24000, 150)
    img = over(s, sky, L, T)
    img += rays(s, img, np.array((0, 9000, -2200 - 3000)), 0.35, gain=0.10)
    return finish(s, img, 1.25, 0.55, 0.9)


def glasswake_play(s):
    core = np.array((0, 0, -14000.0))
    sky = np.array((0.16, 0.014, 0.004)) * 1.0
    def f(p, t):
        r = np.linalg.norm(p - core, axis=1)
        n = np.clip(0.5 + 1.2 * fbm(p / 420.0, 4, 3), 0, 2)
        d = 5.5e-5 * n + 1.5e-4 * smooth(7000, 3000, r) * n
        k = smooth(8200, 2600, r)[:, None]
        return d, np.array((0.20, 0.022, 0.006)) * (1 - k) + np.array((2.6, 0.62, 0.11)) * k
    L, T = s.march(f, 20, 12000, 90)
    img = over(s, sky, L, T)
    img += rays(s, img, core + np.array((0, 0, 2300.)), 0.5, gain=0.35)
    return finish(s, img, 1.35, 0.5, 1.0)


def ribs_sky(s):
    return nebula(s, 21, (0.016, 0.050, 0.060), (0.10, 0.016, 0.012), 0.75) * 1.5 + stars(s, 30000, 8, 0.9, (1, 0.9, 0.8))


HEART = np.array((0., 300, -250))


def shock(s, radius, color, width=60.0):
    """The Heartbeat as a thin shell of lit dust. A sphere drawn with a rim shader gives the same look."""
    o = s.cam - HEART
    b = s.dir @ o
    disc = b * b - (o @ o - radius ** 2)
    hit = disc > 0
    q = np.sqrt(np.maximum(disc, 0))
    out = 0.0
    end = np.where(s.a[..., 0] > 0.5, s.dist, 1e9)
    for t in (-b - q, -b + q):
        p = s.cam + s.dir * t[..., None]
        n = np.clip(0.35 + 1.5 * fbm(p / 260.0, 4, 3), 0.05, 2) * np.clip(0.7 + 1.2 * fbm(p / 60.0, 3, 13), 0.1, 2)
        face = np.minimum(width / np.maximum(q / radius, 0.035) / width, 14)      # longer path near the rim
        out = out + face * n * (hit & (t > 0) & (t < end))
    # where it cuts through bone it leaves a bright line
    p = s.cam + s.dir * s.dist[..., None]
    r = np.linalg.norm(p - HEART, axis=-1)
    line = np.exp(-((r - radius) / 16) ** 2) * (s.a[..., 0] > 0.5)
    return (out * 0.055 + line * 1.6)[..., None] * np.array(color)


def ribs_fog(dens=1.0, red=1.0):
    def f(p, t):
        r = np.linalg.norm((p - HEART) * np.array((1, 0.8, 1.1)), axis=1)
        n = np.clip(0.5 + 1.3 * fbm(p / 850.0, 4, 5), 0, 2)
        inside = np.exp(-(np.linalg.norm((p - np.array((0, 200, 100))) / np.array((2400., 4200, 2100)), axis=1)) ** 4)
        d = 1.5e-4 * n * inside * dens + 1.2e-5
        c = np.array((1.0, 0.060, 0.016)) * (red * 2.4 / (1 + (r / 620) ** 2))[:, None] + np.array((0.010, 0.016, 0.018))
        return d, c
    return f


def ribs_wow(s):
    L, T = s.march(ribs_fog(), 200, 14000, 56, 1.2)
    img = over(s, ribs_sky(s), L, T)
    return finish(s, img, 1.7, 0.5, 0.9)


def ribs_play(s):
    L, T = s.march(ribs_fog(1.0, 1.1), 15, 12000, 80, 1.4)
    img = over(s, ribs_sky(s), L, T)
    img += shock(s, 1250, (3.2, 0.42, 0.11))
    img += rays(s, img, HEART, 0.4, gain=0.30)
    return finish(s, img, 1.35, 0.5, 0.9)


SUN = unit(np.array([-1.0, 0.10, 0.16]))


def star_disc(s, half):
    """The sun of Icefall: a boiling red disc that fills a good part of the sky."""
    c = s.dir @ SUN
    ang = np.arccos(np.clip(c, -1, 1))
    q = ang / half
    n = fbm(s.dir * 26, 5, 4)
    g = fbm(s.dir * 70 + n[..., None] * 1.5, 4, 9)
    limb = np.sqrt(np.clip(1 - q ** 2, 0, 1))
    body = np.array((1.0, 0.22, 0.035)) * (0.9 + 3.2 * limb)[..., None] + np.array((1.0, 0.55, 0.2)) * (2.2 * limb * np.clip(0.4 + n + g * 0.7, 0, 2))[..., None]
    spot = smooth(0.30, 0.48, fbm(s.dir * 11 + 4, 4, 30))[..., None]
    body = body * (1 - 0.65 * spot)
    e = np.exp(-np.maximum(q - 1, 0) * 3.4) * (0.75 + 0.8 * fbm(s.dir * 9, 4, 2))
    halo = np.array((1.0, 0.13, 0.025)) * (0.62 * e)[..., None] + np.array((0.16, 0.018, 0.006)) * np.exp(-np.maximum(q - 1, 0) * 0.9)[..., None]
    return body * smooth(1.006, 0.994, q)[..., None] + halo * smooth(0.994, 1.006, q)[..., None]


def icefall_wow(s):
    sky = stars(s, 24000, 12, 0.8) + nebula(s, 40, (0.016, 0.010, 0.022), (0.028, 0.008, 0.008), 0.8) + star_disc(s, np.radians(17))
    main = np.array((-6400., 300, -700))
    jets = [((-1500., -3900, -250), 1750), ((-1500., 3900, -250), 1750), (tuple(main), 3300)]
    def f(p, t):
        d = 0.0
        q = p.copy()
        q[:, 0] *= 0.16                                 # streaks along the tail
        n = fbm(q / 300.0 + 2, 5, 6)
        for (x, y, z), r in jets:
            back = p[:, 0] - x
            rr = np.hypot(p[:, 1] - y - back * 0.02, p[:, 2] - z)
            w = r * (1.0 + 0.10 * np.maximum(back, 0) / r)
            skin = np.exp(-((rr - w * 0.98) / (r * 0.20 + 0.05 * np.maximum(back, 0))) ** 2)
            d = d + skin * smooth(-r * 0.9, r * 0.2, back) * np.exp(-np.maximum(back, 0) / 7000) * np.clip(0.25 + 1.9 * n, 0, 2)
        mid = np.exp(-(p[:, 1] / 1500) ** 2 - ((p[:, 2] + 150) / 900) ** 2) * np.clip(0.1 + 1.6 * n, 0, 2)
        dens = 4.6e-4 * d + 1.0e-4 * mid + 4e-6
        side = np.clip((-s.dir @ -SUN), -1, 1)
        return dens, np.array((1.25, 0.30, 0.085)) * np.clip(0.3 + 0.6 * n, 0.1, 1)[:, None] + np.array((0.02, 0.016, 0.03))
    L, T = s.march(f, 60, 12000, 60, 1.3)
    img = over(s, sky, L, T)
    img += rays(s, img, s.cam + SUN * 1e5, 0.55, gain=0.42)
    return finish(s, img, 1.0, 0.45, 1.1)


def icefall_play(s):
    def f(p, t):
        n = np.clip(0.45 + 1.4 * fbm(p / np.array((70., 160, 70)), 4, 3), 0, 2)
        k = smooth(200, 3800, p[:, 1])[:, None]
        d = 2.6e-4 * n * (1 + 1.5 * k[:, 0])
        gate = 0.0
        for gy in (620, 1500, 2500):
            gate = gate + np.exp(-((p[:, 1] - gy) / 70) ** 2)
        d = d + 9e-4 * gate * n
        return d, np.array((0.040, 0.050, 0.070)) * (1 - k) ** 2 + np.array((2.0, 0.50, 0.15)) * k + gate[:, None] * np.array((0.22, 0.060, 0.025))
    L, T = s.march(f, 15, 4600, 60, 1.3)
    img = over(s, np.array((3.2, 1.1, 0.34)), L, T)
    img += rays(s, img, np.array((60., 4000, 20)), 0.45, gain=0.30)
    return finish(s, img, 1.05, 0.5, 1.0)


AXIS = unit(np.array([0.16, 0.10, 1.0]))


def beam(p, spin, panels=6):
    """Light and shadow of the shutters at p: 1 in the beam, 0 behind a plate. The same formula would run in the sim."""
    x = unit(np.cross(AXIS, (0, 1, 0.1)))
    y = np.cross(AXIS, x)
    r = np.linalg.norm(p, axis=1)
    a = np.arctan2(p @ y, p @ x) - spin
    turn = 2 * np.pi / panels
    half = turn * 0.27
    off = np.abs(np.mod(a + turn / 2, turn) - turn / 2)
    lat = np.abs(np.arcsin(np.clip(p @ AXIS / r, -1, 1)))
    open_ = smooth(half - 0.07, half + 0.07, off)
    return np.maximum(open_, smooth(0.90, 1.05, lat)) * (r > 1150) + (r <= 1150), r


def hollow_fog(spin, dens=1.0):
    def f(p, t):
        b, r = beam(p, spin)
        n = np.clip(0.6 + 1.0 * fbm(p / 1100.0, 4, 3), 0.05, 2)
        low = np.exp(-(7000 - r) / 420)
        d = (3.4e-5 * n + 1.1e-4 * low * n) * dens
        fall = 1 / (0.10 + (r / 3000) ** 2)
        c = np.array((1.0, 0.24, 0.060)) * (b * 0.60 * np.minimum(fall, 4))[:, None] + np.array((0.010, 0.0095, 0.0160))
        return d, c
    return f


def hollow_wow(s):
    L, T = s.march(hollow_fog(0.35), 60, 15000, 72, 1.15)
    img = over(s, stars(s, 20000, 4) + 0.002, L, T)
    img += rays(s, img, np.zeros(3), 0.5, gain=0.25)
    return finish(s, img, 1.45, 0.5, 0.9)


def hollow_play(s):
    L, T = s.march(hollow_fog(1.05), 20, 15000, 72, 1.3)
    img = over(s, stars(s, 20000, 4) + 0.002, L, T)
    img += rays(s, img, np.zeros(3), 0.5, gain=0.25)
    return finish(s, img, 1.45, 0.5, 0.9)


if __name__ == '__main__':
    src, dst, *names = sys.argv[1:]
    os.makedirs(dst, exist_ok=True)
    for f in sorted(os.listdir(src)):
        n = f[:-4]
        if not f.endswith('.npz') or (names and n not in names):
            continue
        img = globals()[n.replace('-', '_')](Shot(os.path.join(src, f)))
        im = Image.fromarray((img * 255 + 0.5).astype(np.uint8))
        im.save(os.path.join(dst, n + '.png'))
        print('GRADED', n, im.size, flush=True)
