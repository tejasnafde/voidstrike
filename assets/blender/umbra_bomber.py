"""
Umbra Syndicate bomber, 23 m. An armoured crew block and an engine block with
nothing between them but an open truss, a fuel tank and eight clamped torpedoes.
Heavy guns stand out on two arms, one armoured, one a bare lattice. The cockpit sits off
centre to port. Radiator wings on the engine block swing aft in boost.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import kit, style  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402
from vslib.kit import both  # noqa: E402
from vslib.style import BONE, CRIMSON, DOWN, FWD, UP, band  # noqa: E402

NAME = 'umbra-bomber'
ENGINES = [(-1.12, 0.84, 11.0, 0.76), (1.12, 0.84, 11.0, 0.76), (-1.12, -0.84, 11.0, 0.76), (1.05, -0.82, 10.7, 0.62)]


def build():
    s = Ship(NAME, 83)
    s.mats = style.UMBRA_MATS
    # Crew block: a blunt armoured prow, wider than it is tall.
    keys = [
        (-11.2, 1.05, 0.16, 0.40, -0.50, 5, 5), (-10.2, 1.70, 0.60, 0.86, -0.36, 4.5, 5), (-8.8, 2.10, 1.02, 1.16, -0.16, 4.5, 5),
        (-5.2, 2.25, 1.22, 1.30, -0.04, 4.5, 5), (-3.4, 2.05, 1.12, 1.20, 0, 4.5, 5)]
    f = Loft(s, keys, 14, 24, cuts=[(-8.75, -6.2, *both(1, 90.6, 107), 0.88), (-6.6, -4.2, *both(1, -30, 24), 0.26)], smooth=18)
    f.build()
    cx = -0.98
    kit.cockpit(s, cx, 0.93, -7.3, 0.9, 0.92, n=1.5, segs=8, bar=0.09)
    s.box((cx, 1.2, -5.55), (1.1, 0.5, 1.5), taper=(0.8, 0.5), bevel=0.05, mat=4)
    # Sensor mast and turret balance the cockpit on the other side.
    kit.turret(s, (0.95, 1.13, -6.6), 0.55, length=1.6)
    s.box((0.9, 1.0, -8.7), (0.8, 0.34, 1.0), taper=(1.1, 1.3), bevel=0.05, mat=1)
    s.lathe([(0.01, -0.2), (0.14, -0.16), (0.19, 0.0), (0.19, 0.2)], (0.9, 1.0, -9.25), 12, mat=13)
    for x in (-1, 1):
        f.patch(-10.6, -8.9, *both(x, -18, 14), lift=0.09, nz=3, na=4, mat=0 if x > 0 else 1, smooth=18)
        f.patch(-10.7, -7.0, *both(x, -86, -34), lift=0.09, nz=4, na=5, mat=0, smooth=18)
        f.patch(-4.1, -3.55, *both(x, -80, 80), lift=0.06, nz=2, na=9, mat=4, smooth=18)
        # Slab armour across the prow, split round the spotlight.
        s.box((x * 0.78, -0.56, -11.24), (0.86, 0.46, 0.14), (0.22, 0, 0), bevel=0.03, mat=0 if x < 0 else 1)
        s.box((x * 0.78, -0.2, -10.95), (0.8, 0.1, 0.5), (-0.42, 0, 0), bevel=0.02, mat=11)
    f.patch(-6.5, -4.3, *both(-1, -28, 24), lift=0.1, nz=3, na=4, smooth=18)
    o, u, v, n = f.frame(-5.4, both(1, -3, -3)[0])
    kit.clutter(s, o - n * 0.25, u, v, n, 2.2, 1.0, 22, 121, 0.22, pipes=7)
    s.lathe([(0.02, 0.0), (0.3, 0.02), (0.42, 0.14), (0.42, 0.3)], (0, -0.62, -11.35), 14, mat=11)

    # Truss: four longerons, frames, diagonals, tank and feed lines.
    R = [(0.82, 0.86), (-0.82, 0.86), (-0.82, -0.86), (0.82, -0.86)]
    zs = np.linspace(-3.5, 5.0, 6)
    for x, y in R:
        s.box((x, y, 0.75), (0.17, 0.17, 8.8), bevel=0.0, mat=0)
    for k, z in enumerate(zs):
        for a in range(4):
            p, q = np.array([*R[a], z]), np.array([*R[(a + 1) % 4], z])
            s.tube([p, q], 0.055, 5, mat=11)
            if k < 5:
                r = np.array([*R[(a + 1) % 4], zs[k + 1]])
                s.tube([p, r], 0.042, 5, mat=2 if (k + a) % 3 else 4)
    s.lathe([(0.02, -2.9), (0.4, -2.75), (0.6, -2.3), (0.6, 3.6), (0.4, 4.1), (0.02, 4.25)], (0, 0, 0), 18, mat=1, smooth=40)
    for z in (-2.0, 0.6, 3.2):
        s.lathe([(0.6, z - 0.1), (0.66, z - 0.1), (0.66, z + 0.1), (0.6, z + 0.1)], (0, 0, 0), 18, mat=2)
    for (x, y), r, m in zip(((0.35, 0.78), (0.12, 0.84), (-0.25, 0.8), (-0.3, -0.8)), (0.07, 0.045, 0.06, 0.08), (10, 2, 6, 2)):
        s.tube([(x, y, -3.6), (x, y, -0.5), (x * 0.4, y, 0.2), (x * 0.4, y, 5.2)], r, 6, mat=m)
    # Eight torpedoes in clamps, four a side.
    for x in (-1, 1):
        for y in (0.56, -0.56):
            for z in (-1.45, 2.75):
                kit.missile(s, (x * 1.42, y, z), 3.7, 0.25, mat=0 if (y > 0) == (x > 0) else 1, pylon=0)
                for q in (-0.9, 0.7):
                    s.box((x * 1.08, y, z + q), (0.62, 0.3, 0.16), bevel=0.02, mat=11)
                    s.lathe([(0.262, -0.09), (0.31, -0.09), (0.31, 0.09), (0.262, 0.09)], (x * 1.42, y, z + q), 12, mat=2)

    # Engine block with four exhausts, one of them the wrong size.
    ek = [(4.7, 1.95, 1.38, 1.38, 0, 5, 5), (5.6, 2.25, 1.66, 1.62, 0, 5, 5), (8.4, 2.30, 1.74, 1.70, 0, 4.5, 4.5), (9.5, 2.05, 1.56, 1.52, 0, 4, 4)]
    e = Loft(s, ek, 8, 24, cuts=[(5.9, 8.1, *both(-1, -26, 24), 0.3), (6.0, 8.0, *both(1, 62, 100), 0.26)], smooth=18)
    e.build()
    for x in (-1, 1):
        e.patch(5.0, 5.5, *both(x, -80, 80), lift=0.07, nz=2, na=9, mat=1, smooth=18)
        e.patch(8.5, 9.2, *both(x, -80, 80), lift=0.06, nz=2, na=9, mat=4 if x < 0 else 0, smooth=18)
        e.patch(5.8, 8.2, *both(x, -84, -36), lift=0.08, nz=3, na=5, smooth=18)
    e.patch(5.9, 8.1, *both(1, -26, 24), lift=0.1, nz=3, na=4, mat=0, smooth=18)
    for z, a, w, h, k in ((7.0, both(-1, -1, -1)[0], 2.0, 1.2, 24), (7.0, both(1, 81, 81)[0], 1.85, 1.7, 26)):
        o, u, v, n = e.frame(z, a)
        kit.clutter(s, o - n * 0.28, u, v, n, w, h, k, 130 + k, 0.24, pipes=6)
    for i, (x, y, z, r) in enumerate(ENGINES):
        s.lathe([(r * 1.2, 9.2), (r * 1.2, z - 1.45)], (x, y, 0), 18, mat=1)
        kit.engine(s, f'engine.{i}', (x, y, z), r, 1.7, petals=14, rods=3)

    # Gun arms: armoured to port, lattice to starboard.
    s.wing([(-1.9, -0.55, -8.4, 3.9, 0.95), (-3.6, -0.8, -8.0, 3.4, 0.82), (-5.5, -1.0, -7.4, 2.8, 0.66)], n=6, smooth=20)
    s.prism([(-1.5, -1.0), (1.2, -1.1), (1.5, 0.8), (-0.9, 1.1)], (-3.7, -0.36, -6.4), (0, 0, 1), (1, 0.14, 0), 0.12, bevel=0.03, mat=1)
    for z in (-7.8, -5.2):
        for y in (-0.35, -1.05):
            s.tube([(1.9, y, z), (5.4, -1.0 + (y + 0.7) * 0.6, z + 0.3)], 0.10, 6, mat=0)
    for k in range(5):
        x0, x1 = 2.0 + k * 0.66, 2.66 + k * 0.66
        s.tube([(x0, -0.4 - k * 0.1, -7.75), (x1, -1.0, -7.6)], 0.045, 5, mat=2)
        s.tube([(x0, -0.42 - k * 0.09, -7.75 if k % 2 else -5.1), (x1, -0.5 - k * 0.09, -5.1 if k % 2 else -7.6)], 0.055, 5, mat=4)
    s.tube([(1.9, -0.6, -6.6), (3.0, -0.62, -6.5), (4.4, -0.84, -6.4), (5.2, -0.8, -6.2)], 0.12, 7, mat=6)
    for x, a, b in ((-5.5, 0.5, 0.52), (5.5, 0.4, 0.42)):
        kit.gun_pod(s, x, -1.0, -8.0 if x < 0 else -7.7, -3.6 if x < 0 else -4.4, a, b, 141, n=2.2, collar=4 if x < 0 else 1, segs=14)
    kit.cannon(s, (-5.5, -1.0, -9.0 - 0.0), -7.7, 0.2, 0.3)
    for q in (-0.16, 0.16):
        kit.cannon(s, (5.5 + q, -1.0, -9.0), -7.4, 0.085, 0.3, segs=8)
    for i, x in enumerate((-5.5, 5.5)):
        s.empty(f'muzzle.{i}', (x, -1.0, -9.0))
        kit.lamp(s, 'light.' + 'LR'[i], (x + (0.56 if x > 0 else -0.6), -0.9, -5.6), '#ff2a1a' if x < 0 else '#25ff6a', size=0.07)

    # Radiator wings, unequal, with exposed tube banks; they swing aft in boost.
    for i, x in enumerate((-1, 1)):
        y = 0.4 if x < 0 else 0.1
        s.box((x * 2.35, y, 7.0), (0.5, 0.6, 1.4), bevel=0.05, mat=11)
        s.node('wing.' + 'LR'[i], (x * 2.4, y, 7.0), boost_turn=(0.0, -x * 0.35, 0.0))
        w = [(2.4, y, 5.5, 3.2, 0.36), (4.8, y - 0.35, 5.6, 2.8, 0.26), (7.4, y - 0.8, 6.0, 2.2, 0.16)] if x < 0 else [(2.4, y, 5.5, 3.2, 0.36), (4.0, y - 0.25, 5.4, 3.0, 0.3), (5.8, y - 0.55, 5.7, 2.6, 0.2)]
        s.wing([(x * a, b, c, d, t) for a, b, c, d, t in w], n=7, smooth=20)
        for q in range(4):
            a0, a1 = w[0], w[-1]
            zz = lambda t, a0=a0, a1=a1, q=q: a0[2] + (a1[2] - a0[2]) * t + 0.7 + q * 0.34
            s.tube([(x * (2.7 + (a1[0] - 3.1) * t), a0[1] + (a1[1] - a0[1]) * (0.06 + t * 0.9) + 0.2 - 0.07 * t, zz(t)) for t in (0, 0.5, 1)], 0.05, 5, mat=10 if q % 2 else 2)
        s.node('body')
    # One tall fin, off centre, and a short keel.
    s.wing([(1.3, 1.55, 5.7, 3.6, 0.32), (1.45, 2.9, 7.1, 2.5, 0.23), (1.55, 4.0, 8.2, 1.7, 0.15)], n=6, smooth=20)
    s.wing([(-0.6, -1.5, 6.2, 2.8, 0.26), (-0.7, -2.6, 7.9, 1.6, 0.14)], n=6, smooth=20)
    s.tube([(-1.3, 1.6, 6.0), (-1.4, 3.4, 6.3)], (0.05, 0.015), 6, mat=2)
    kit.lamp(s, 'light.fin', (1.57, 4.08, 8.9), '#ff3b1e', 1.2, 0, 0.07)
    kit.lamp(s, 'light.belly', (0, -1.38, -5.0), '#ff3020', 1.0, 0.5, 0.06)
    s.empty('fire.0', (-1.9, 1.2, 6.8))
    s.empty('fire.1', (0.4, 0.8, 1.0))
    return s


def paint(p, ship):
    x, y, z = p.P.T
    hull, soft = p.mat == 0, p.fine * 0.06
    style.umbra_plates(p, (0.5, 1.15), (1.0, 3.0))
    p.mix(hull * band(z + soft, -9.6, -8.9) * (abs(x) < 2.4) * 0.92, CRIMSON)
    p.mix(hull * band(y + soft, 2.7, 3.3) * 0.92, CRIMSON)
    p.mix(hull * band(-x + soft, 6.0, 6.8) * (z > 4) * 0.92, CRIMSON)
    haz = band(z, 5.02, 5.5) + band(z, -4.1, -3.6)
    p.mix(p.painted * haz * (abs(x) < 2.6) * ((x * 0.7 + y) * 1.7 % 1 < 0.5) * 0.7, BONE)
    # Torpedo bodies: bare primer with a warning band.
    style.welds(p, 30, 6)
    bays = [((0, -1.35, -6.6), DOWN, 2.0, 1.8), ((0, -1.68, 7.2), DOWN, 1.6, 1.4), ((-3.4, -0.35, -7.6), UP, 1.8, 0.4), ((-3.6, -1.1, -6.2), DOWN, 2.0, 1.4),
            ((1.42, 2.6, 8.3), (1, -0.1, 0), 1.8, 0.4), ((1.42, 2.6, 8.3), (-1, 0.1, 0), 1.8, 0.4), ((2.25, -0.5, -8.0), (1, 0, 0), 1.6, 0.3)]
    hatches = [((0.4, 1.15, -4.6), UP, 0.9, 0.9), ((0, -1.3, -9.0), DOWN, 1.2, 1.0), ((-2.2, -0.4, -8.2), (-1, 0, 0), 0.9, 0.8), ((-1.0, 1.7, 7.0), UP, 1.2, 1.2)]
    vents = [((2.3, 0.9, 8.0), (1, 0.4, 0), 0.8, 0.5), ((-0.9, 1.7, 8.2), UP, 1.0, 0.4), ((-2.2, 0.5, -5.0), (-1, 0.1, 0), 1.0, 0.4)]
    style.details(p, bays, hatches, vents, 190, 8)
    p.text((1.45, 2.7, 7.6), (1, -0.1, 0), UP, '08', 1.1, BONE, wear=0.4)
    p.text((1.45, 2.7, 7.6), (-1, 0.1, 0), UP, '08', 1.1, BONE, wear=0.4)
    p.text((2.4, -0.1, 6.9), (1, 0, 0), UP, 'US-808', 0.42, BONE, wear=0.42)
    p.text((-2.35, 0.0, -5.4), (-1, 0, 0), UP, 'US-808', 0.42, BONE, wear=0.42)
    for k in range(18):
        p.rect((-2.2, 0.35 - 0.24 * (k // 9), -8.0 + (k % 9) * 0.17), (-1, 0, 0), UP, 0.07, 0.17, BONE, wear=0.36)
    style.history(p, [(-5.5, -1.0, -8.1), (5.5, -1.0, -7.7)], [(x, y, z - 2.0, r) for x, y, z, r in ENGINES], [(2.3, 0.7, 8.2), (-0.9, 1.7, 8.3)], 0.6, 1.15, 0.8, (104, 58, 40))
    style.cockpit_glow(p, ship.cockpits, (0.85, 0.32, 0.08))


_ = (PI, FWD)
if __name__ == '__main__':
    style.main(NAME, build, paint, limit=12700)
