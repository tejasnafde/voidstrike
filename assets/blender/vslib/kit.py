"""Equipment shared by the fighters: guns, engines, cockpits, missiles, scoops, small machinery."""
import math

import numpy as np

from .geo import PI, Loft, interp, rot_matrix, unit


def scoop(ship, outer, inner, segs=24, n=4.0, cx=0.0, cap_mat=3, **kw):
    """
    Open-fronted duct. outer and inner rows: z, half width, half height, centre y.
    outer runs front to back, inner runs from the lip inward and ends in a face.
    """
    def ring(r):
        a = np.linspace(-PI / 2, 1.5 * PI, segs + 1)
        c, s = np.cos(a), np.sin(a)
        return np.stack([cx + r[1] * np.sign(c) * np.abs(c) ** (2 / n), r[3] + r[2] * np.sign(s) * np.abs(s) ** (2 / n), np.full(segs + 1, r[0])], 1)
    rows = [ring(r) for r in outer[::-1]]
    p = np.array(rows)
    per = 2 * PI * (outer[-1][1] + outer[-1][2]) / 2
    girth = np.linspace(0, per, segs + 1)[None].repeat(len(p), 0)
    pc = np.stack([p[..., 2], girth + 40], -1)
    # Rows run aft to fore here, so reverse the ring to keep faces outward.
    ship.grid(p[:, ::-1][:, :-1], pc[:, ::-1], closed=True, fix=False, **kw)
    q = np.array([ring(outer[0])] + [ring(r) for r in inner])
    d = np.concatenate([[0], np.cumsum(np.abs(np.diff(q[:, 0, 2])) + 0.05)])
    pc = np.stack([np.repeat(d[:, None], segs + 1, 1) + 70, np.repeat(girth[:1], len(q), 0) + 70], -1)
    ship.grid(q[:, ::-1][:, :-1], pc[:, ::-1], closed=True, fix=False, cap=(False, True), mat=cap_mat, dens=0.8, smooth=40)


def cannon(ship, muzzle, back, r=0.09, jacket=0.5, brake=True, mat=11, segs=9):
    """Barrel from the muzzle back to z=back: muzzle brake, bore, cooling jacket, recoil sleeve."""
    x, y, z = muzzle
    L = back - z
    prof = [(r * 0.55, 0.28), (r * 0.6, 0.0), (r * 1.0, 0.0)]
    if brake:
        prof += [(r * 1.35, 0.03), (r * 1.35, 0.16), (r * 0.95, 0.18), (r * 0.95, 0.22), (r * 1.35, 0.24), (r * 1.35, 0.38), (r * 0.9, 0.42)]
    prof += [(r * 0.9, L * (1 - jacket)), (r * 1.5, L * (1 - jacket) + 0.05), (r * 1.5, L * 0.86), (r * 2.0, L * 0.87), (r * 2.0, L)]
    ship.lathe(prof, (x, y, z), segs, mat=mat, dens=1.0, smooth=35, fix=False)
    # Gas tube and clamps along the barrel.
    top = y + r * 1.75
    ship.tube([(x, top - r * 0.5, z + L * 0.32), (x, top, z + L * 0.36), (x, top, back)], r * 0.32, 6, mat=2)
    for k in (0.55, 0.7, 0.84):
        ship.box((x, y + r * 0.7, z + L * k), (r * 2.4, r * 2.6, 0.07), bevel=0, mat=3)


def engine(ship, name, c, r, length=1.7, petals=20, core=0.72, rods=8, mat=5):
    """Exhaust nozzle ending at c, with a turbine face deep inside and actuator rods outside. Adds the emitter node."""
    x, y, z = c
    f = z - length
    prof = [(r * 1.1, f), (r * 1.1, f + length * 0.3), (r * 1.02, f + length * 0.32), (r * 1.02, f + length * 0.42), (r * 1.08, f + length * 0.44)]
    prof += [(r * 1.04, z - length * 0.3), (r * 0.86, z), (r * 0.81, z)]
    ship.lathe([(a, b - z) for a, b in prof], c, int(petals * 1.4), mat=mat, dens=0.9, smooth=24, fix=False)
    inner = [(r * 0.81, 0), (r * 0.9, -length * 0.3), (r * core, -length * 0.62), (r * core, -length * 0.8)]
    ship.lathe(inner, c, petals, mat=12, dens=0.6, smooth=30, fix=False)
    zf = -length * 0.8
    ship.lathe([(r * core, zf), (r * 0.26, zf - 0.02), (r * 0.24, zf + 0.12), (r * 0.12, zf + 0.3), (0.012, zf + 0.36)], c, petals, mat=12, dens=0.6, smooth=40, fix=False)
    for k in range(11):
        a = k / 11 * 2 * PI
        m = r * (core + 0.26) / 2
        ship.box((x + math.cos(a) * m, y + math.sin(a) * m, z + zf + 0.05), (r * (core - 0.26), 0.014, 0.09),
                 rot=(0.6, 0, a), bevel=0, mat=2, dens=0.5)
    # Petal ribs and rods.
    for k in range(8):
        a = (k + 0.5) / 8 * 2 * PI
        ca, sa = math.cos(a), math.sin(a)
        ship.prism([(-length * 0.3, r * 1.03), (-0.02, r * 0.85), (-0.02, r * 0.9), (-length * 0.27, r * 1.1)],
                   c, (0, 0, 1), (ca, sa, 0), 0.05, bevel=0, mat=11, dens=0.8)
    for k in range(rods):
        a = (k + 0.25) / rods * 2 * PI
        d = np.array([math.cos(a), math.sin(a), 0])
        p = np.array(c, dtype=float)
        ship.tube([p + d * r * 1.12 + [0, 0, -length * 0.98], p + d * r * 1.16 + [0, 0, -length * 0.5], p + d * r * 1.07 + [0, 0, -length * 0.24]], 0.024, 5, mat=2)
    ship.empty(name, (x, y, z - length * 0.45), radius=float(r * 0.8), depth=float(length * 0.45))


def pilot(ship, c, lean=0.12, suit=7):
    """Seated pilot and ejection seat; c is the hip point, facing -Z."""
    x, y, z = c
    b = lambda p, s, r=(0, 0, 0), m=suit, bev=0: ship.box((x + p[0], y + p[1], z + p[2]), s, r, bevel=bev, mat=m, dens=1.5)
    # Seat: pan, back, rails, headrest, handles.
    b((0, -0.1, -0.05), (0.52, 0.14, 0.56), m=6)
    b((0, 0.34, 0.24), (0.5, 0.86, 0.12), (-lean, 0, 0), 6)
    b((0, 0.84, 0.33), (0.34, 0.24, 0.12), (-lean, 0, 0), 3)
    for s in (-1, 1):
        b((s * 0.21, 0.42, 0.36), (0.05, 1.1, 0.08), (-lean, 0, 0), 2, 0.01)
        b((s * 0.27, 0.05, -0.02), (0.05, 0.16, 0.5), m=3, bev=0.01)
    b((0, 0.3, 0.08), (0.4, 0.5, 0.24), (-lean, 0, 0))
    b((0, 0.33, -0.06), (0.26, 0.3, 0.09), (-lean, 0, 0), 3, 0.02)
    for s in (-1, 1):
        b((s * 0.24, 0.42, 0.06), (0.15, 0.2, 0.18))
        ship.tube([(x + s * 0.27, y + 0.4, z + 0.04), (x + s * 0.3, y + 0.16, z - 0.1), (x + s * 0.17, y + 0.12, z - 0.42)], (0.062, 0.056, 0.045), 7, mat=suit, dens=1.5)
        b((s * 0.16, 0.12, -0.45), (0.09, 0.09, 0.1), m=6)
        ship.tube([(x + s * 0.11, y + 0.02, z - 0.02), (x + s * 0.13, y + 0.1, z - 0.5), (x + s * 0.13, y - 0.25, z - 0.8)], (0.09, 0.075, 0.055), 7, mat=suit, dens=1.5)
        ship.tube([(x + s * 0.09, y + 0.56, z - 0.02), (x + s * 0.07, y + 0.3, z - 0.085)], 0.018, 5, mat=6, dens=1.5)
    # Helmet: shell, brow, visor, oxygen mask and hose.
    ship.keeping = True
    h = np.array([x, y + 0.72, z + 0.07])
    a = np.linspace(-PI / 2, PI / 2, 7)
    ship.lathe([(max(0.004, 0.145 * math.cos(t)), 0.165 * math.sin(t)) for t in a], h, 12, rot=(PI / 2, 0, 0), mat=8, dens=2, smooth=60)
    ship.lathe([(0.004, -0.152), (0.07, -0.142), (0.112, -0.105), (0.128, -0.05)], h + [0, 0.0, -0.012], 14, squash=0.72, mat=13, dens=2, smooth=60)
    ship.keeping = False
    b((0, 0.63, -0.09), (0.1, 0.09, 0.1), m=6)
    ship.tube([(x, y + 0.6, z - 0.12), (x + 0.05, y + 0.45, z - 0.15), (x + 0.17, y + 0.3, z - 0.06)], 0.022, 6, mat=6, dens=1.5)


def dash(ship, c, w=0.7):
    """Instrument panel, coaming, screens, side consoles, stick and gunsight. c is the panel centre."""
    x, y, z = c
    ship.box((x, y, z), (w, 0.34, 0.1), (0.3, 0, 0), bevel=0, mat=3, dens=1.5)
    ship.box((x, y + 0.2, z - 0.12), (w + 0.06, 0.05, 0.42), (0.1, 0, 0), bevel=0, mat=6, dens=1.5)
    for k, sx in enumerate((-0.22, 0, 0.22)):
        ship.box((x + sx * w / 0.7, y + 0.015, z + 0.056), (0.17, 0.2 if k == 1 else 0.15, 0.02), (0.3, 0, 0), bevel=0, mat=9, dens=3)
    for s in (-1, 1):
        ship.box((x + s * (w / 2 - 0.02), y - 0.18, z + 0.62), (0.14, 0.12, 1.1), bevel=0, mat=3, dens=1.5)
        for q in range(4):
            ship.box((x + s * (w / 2 - 0.02), y - 0.112, z + 0.25 + q * 0.2), (0.09, 0.012, 0.12), bevel=0, mat=9, dens=2)
    ship.tube([(x, y - 0.5, z + 0.42), (x, y - 0.22, z + 0.5), (x, y - 0.12, z + 0.46)], (0.02, 0.018, 0.03), 6, mat=6, dens=1.5)
    # Gunsight: bracket and tilted glass.
    ship.box((x, y + 0.26, z - 0.02), (0.12, 0.09, 0.14), bevel=0, mat=3, dens=1.5)


def canopy(ship, keys, hoops, rails=(0.02,), top_bar=True, stations=10, segs=16, bar=0.055, mat=1, a0=-0.12):
    """Glass on a body loft plus its frame. hoops are z stations; rails are angles above the sill."""
    glass = Loft(ship, keys, stations, segs, a_range=(a0, PI - a0), glass=True, smooth=60)
    glass.build()
    f = Loft(ship, keys, 4, 4)
    ship.keeping = True
    for z in hoops:
        f.patch(z - bar / 2, z + bar / 2, a0, PI - a0, lift=0.022, nz=2, na=13, base=-0.03, mat=mat, smooth=40, dens=1.4)
    lim = (f.z0 + 0.01, f.z1 - 0.01)
    for a in rails:
        for q in (a, PI - a):
            f.patch(*lim, q - 0.06, q + 0.06, lift=0.026, nz=7, na=2, base=-0.04, mat=mat, smooth=40, dens=1.4)
    if top_bar:
        f.patch(*lim, PI / 2 - 0.05, PI / 2 + 0.05, lift=0.022, nz=7, na=2, base=-0.03, mat=mat, smooth=40, dens=1.4)
    ship.keeping = False
    return f


def missile(ship, c, length=2.1, r=0.11, mat=1, band=4, pylon=0.18):
    """Missile hung nose forward under c, with fins, seeker and a pylon above."""
    x, y, z = c
    h = length / 2
    ship.lathe([(0.01, -h), (r * 0.55, -h + 0.05), (r * 0.9, -h + 0.18), (r, -h + 0.32), (r, h - 0.12), (r * 0.8, h), (r * 0.6, h), (r * 0.5, h - 0.1), (0.01, h - 0.1)],
               c, 10, mat=mat, dens=0.8, smooth=40, fix=False)
    ship.lathe([(r * 1.04, -h + 0.42), (r * 1.04, -h + 0.52)], c, 10, mat=band, dens=0.6)
    for k in range(4):
        a = PI / 4 + k * PI / 2
        d = np.array([math.cos(a), math.sin(a), 0])
        ship.prism([(h - 0.42, r * 0.8), (h - 0.12, r * 2.5), (h - 0.02, r * 2.5), (h - 0.02, r * 0.8)], c, (0, 0, 1), d, 0.014, bevel=0, mat=2, dens=0.6)
        ship.prism([(-h * 0.35, r * 0.8), (-h * 0.18, r * 1.9), (-h * 0.1, r * 1.9), (-h * 0.1, r * 0.8)], c, (0, 0, 1), d, 0.012, bevel=0, mat=2, dens=0.6)
    if pylon:
        ship.box((x, y + r + pylon / 2, z), (0.09, pylon + 0.04, length * 0.5), taper=(1, 1), bevel=0.012, mat=0, dens=0.8)
        for q in (-0.3, 0.3):
            ship.box((x, y + r * 0.95, z + q), (0.15, 0.06, 0.08), bevel=0.008, mat=3, dens=0.6)


def clutter(ship, o, u, v, n, w, h, count=18, seed=0, height=0.12, mats=(3, 3, 11, 1, 2), pipes=5):
    """Small boxes, drums and pipes on a patch: origin o, axes u and v, normal n."""
    import random
    rng = random.Random(seed)
    o, u, v, n = (np.asarray(q, dtype=float) for q in (o, u, v, n))
    # Euler for a frame whose columns are v (x), n (y), u (z): decompose Rz Ry Rx.
    m = np.stack([np.cross(n, u), n, u], axis=1)
    ry = math.asin(max(-1, min(1, -m[2, 0])))
    rx = math.atan2(m[2, 1], m[2, 2])
    rz = math.atan2(m[1, 0], m[0, 0])
    assert np.allclose(rot_matrix((rx, ry, rz)), m, atol=1e-3), m
    for _ in range(count):
        a, b = rng.uniform(-w / 2, w / 2) * 0.86, rng.uniform(-h / 2, h / 2) * 0.86
        sa, sb, t = rng.uniform(0.08, 0.34), rng.uniform(0.07, 0.2), height * rng.uniform(0.4, 1.1)
        sa, sb = min(sa, w * 0.4), min(sb, h * 0.4)
        p = o + u * a + v * b + n * t / 2
        if rng.random() < 0.28:
            r = min(sb, sa) * 0.6
            ship.lathe([(0.005, -t / 2), (r, -t / 2), (r, t / 2 - 0.015), (r - 0.015, t / 2), (0.005, t / 2)], p, 8,
                       rot=(rx - PI / 2, ry, rz) if abs(ry) < 1e-3 and abs(rz) < 1e-3 else (rx, ry, rz), mat=rng.choice(mats), dens=0.8)
        else:
            ship.box(p, (sb, t, sa), (rx, ry, rz), bevel=0, mat=rng.choice(mats), dens=0.9)
    for _ in range(pipes):
        b0 = rng.uniform(-h / 2, h / 2) * 0.8
        b1 = max(-h * 0.42, min(h * 0.42, b0 + rng.uniform(-0.2, 0.2)))
        j = rng.uniform(-0.25, 0.25) * w
        t = height * rng.uniform(0.5, 1.1)
        r = rng.uniform(0.014, 0.03)
        path = [o - u * w * 0.48 + v * b0 + n * t, o + u * (j - 0.05) + v * b0 + n * t, o + u * (j + 0.05) + v * b1 + n * t, o + u * w * 0.48 + v * b1 + n * t]
        ship.tube(path, r, 5, mat=rng.choice((10, 2, 6, 2)), dens=0.8)


def lamp(ship, name, pos, color, blink=0.0, phase=0.0, size=0.05):
    parent = ship.nodes[ship._node][0]
    ship.empty(name, pos, color=color, blink=float(blink), phase=float(phase), size=float(size), parent='' if parent == 'body' else parent)


__all__ = [n for n in dir() if not n.startswith('_')]
_ = (interp, unit)
