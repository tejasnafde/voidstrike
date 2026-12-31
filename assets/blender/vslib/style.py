"""The two fleets' paint shops and the wear every ship gets."""
import numpy as np

UP, DOWN, AFT, FWD = (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)
INK, RED, WHITE = (44, 45, 48), (138, 52, 38), (190, 186, 174)
GOLD, GREY = (170, 124, 46), (116, 120, 121)
CRIMSON, BONE = (98, 27, 24), (150, 144, 130)

# Umbra: base materials repainted dark. See paint.MATS for the ids.
UMBRA_MATS = {
    0: ('hull', (64, 63, 65), 0.55, 0.0),
    1: ('hull2', (50, 50, 53), 0.55, 0.0),
    4: ('accent', (100, 28, 24), 0.55, 0.0),
    7: ('suit', (92, 74, 54), 0.85, 0.0),
    8: ('helmet', (112, 32, 27), 0.4, 0.0),
    16: ('hood', (150, 144, 130), 0.45, 0.0),
}


def band(v, a, b, soft=0.008):
    """1 between a and b, with a soft edge in metres."""
    lo = np.clip((v - a) / soft + 0.5, 0, 1)
    hi = np.clip((b - v) / soft + 0.5, 0, 1)
    return lo * hi


def helios_plates(p, rows=(0.42, 0.95), length=(1.1, 3.0)):
    p.panels(rows, length)
    p.plate_tones(0.2, [(0.05, (146, 143, 118), 0.62, 0.0), (0.035, (150, 147, 142), 0.42, 0.9), (0.07, (158, 150, 132), 0.6, 0.0), (0.05, (134, 136, 134), 0.55, 0.0)])


def umbra_plates(p, rows=(0.38, 0.85), length=(0.8, 2.3)):
    """Salvaged plating: many sources, few of them matching."""
    p.panels(rows, length, split=0.45, groove=0.006)
    p.plate_tones(0.36, [(0.07, (84, 79, 71), 0.62, 0.0), (0.045, (74, 44, 36), 0.68, 0.1), (0.09, (52, 59, 65), 0.55, 0.0), (0.05, (106, 103, 97), 0.42, 0.9), (0.03, (104, 98, 86), 0.65, 0.0)])


def welds(p, count=16, seed=0):
    """Field repairs: plates laid over the skin, edged with a rough weld bead."""
    rng = np.random.default_rng(seed + 77)
    ok = np.flatnonzero(p.painted & (p.ao > 0.6))
    tones = [(86, 80, 70), (56, 62, 68), (78, 44, 35), (108, 104, 97), (48, 47, 49)]
    for k in rng.choice(ok, count):
        n = p.N[k]
        up = (0, 1, 0) if abs(n[1]) < 0.75 else (0, 0, -1)
        w, h = rng.uniform(0.3, 0.9), rng.uniform(0.25, 0.6)
        i, a, b = p.project(p.P[k], n, up, w * 1.25, h * 1.25, depth=0.25)
        c = rng.uniform(0.0, 0.12)       # clipped corner
        d = np.maximum(np.maximum(np.abs(a) - w / 2, np.abs(b) - h / 2), (np.abs(a) + np.abs(b) - (w + h) / 2 + c) * 0.707)
        ins = np.clip(0.5 - d / 0.01, 0, 1)
        bead = np.exp(-(d / 0.013) ** 2)
        lump = 0.55 + 0.45 * np.sin((a + b) * 210) * np.sign(np.sin(a * 3 + b * 5))
        p.h[i] = p.h[i] * (1 - ins) + ins * 0.006 + bead * 0.007 * lump
        p.cav[i] = np.where(d < 0, 1, p.cav[i]) * (1 - 0.35 * np.exp(-((d - 0.022) / 0.012) ** 2))
        t = np.asarray(tones[int(rng.integers(len(tones)))])
        m = ins * p.painted[i]
        from .paint import lin
        p.col[i] += (lin(t) - p.col[i]) * (m * 0.94)[:, None]
        p.col[i] += (lin((96, 92, 88)) - p.col[i]) * (bead * 0.7)[:, None]
        p.metal[i] = np.maximum(p.metal[i], bead * 0.8)
        p.pd[i] = np.where(ins > 0.5, np.maximum(0, -d), p.pd[i])


def details(p, bays=(), hatches=(), vents=(), scatter=170, seed=1):
    """bays, hatches, vents: (centre, normal, width, height[, up])."""
    def frame(f):
        c, n, w, h = f[:4]
        up = f[4] if len(f) > 4 else (UP if abs(n[1]) < 0.75 * np.linalg.norm(n) else FWD)
        return c, n, up, w, h
    for k, f in enumerate(hatches):
        p.hatch(*frame(f), raised=0.003 * (k % 2), tone=(0.92, 1.04, 0.97)[k % 3])
    for f in vents:
        p.louvres(*frame(f), count=max(4, int(f[3] / 0.055)))
    for k, f in enumerate(bays):
        p.bay(*frame(f), seed=seed * 50 + k, cell=float(np.clip(min(f[2], f[3]) * 0.55, 0.15, 0.3)), deep=0.07)
    p.machinery((3,), seed)
    p.scatter(scatter, seed)


def history(p, guns=(), exhausts=(), vents=(), streaks=0.75, grime=1.05, chips=0.85, primer=(112, 108, 84)):
    """Fade, soot, dirt and bare metal, in the order they happen."""
    p.fade(0.13)
    p.streaks(streaks)
    for g in guns:
        p.soot((g[0], g[1] + 0.1, g[2]), AFT, 2.4, 0.4, 0.55, 0.75)
    for x, y, z, r in exhausts:
        p.soot((x, y, z), AFT, 1.6, r * 1.45, r * 1.7, 0.7)
    for v in vents:
        p.soot(v, AFT, 1.8, 0.35, 0.45, 0.55)
    p.grime(grime)
    p.chips(chips, primer=primer)
    p.heat_tint((5,))


def visor(p):
    """What a visor mirrors of the sky above and the panel below: a cockpit is too dark to light it."""
    m = (p.mat == 15)[:, None]
    up = p.N[:, 1:2]
    sky = np.clip((up - 0.02) / 0.3, 0, 1) * np.clip((0.62 - up) / 0.12, 0, 1)
    p.emit += m * (sky * np.array([0.30, 0.22, 0.12], np.float32) + np.clip(-up * 2.5, 0, 1) * np.array([0.03, 0.05, 0.055], np.float32))


def cockpit_glow(p, cockpits, color):
    """Lit screens, and their light on the pilot."""
    scr = p.mat == 9
    p.emit[scr] = np.asarray(color, np.float32) * 0.6
    p.emit *= (0.25 + 1.2 * ((p.t * 38 % 1 < 0.5) & (p.fine > 0.42)))[:, None]
    visor(p)
    for x, y, z in cockpits:
        p.cockpit_light((x, y + 0.02, z - 0.75), color, 0.8, 0.3, 0.5)
        p.cockpit_light((x, y + 0.7, z + 0.1), (0.9, 0.82, 0.7), 0.9, 0.45, 0.5)


def main(name, build, paint, **kw):
    import sys
    from . import export
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    size = int(args[0]) if args else 1024
    kw.setdefault('out_size', int(args[1]) if len(args) > 1 else 1024)      # texture size in the file
    export.reset()
    ship = build()
    assert ship.name == name
    return export.finish_ship(ship, lambda p: paint(p, ship), size=size, samples=24 if size > 1024 else 8, **kw)
