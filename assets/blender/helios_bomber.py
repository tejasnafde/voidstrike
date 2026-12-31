"""
Helios Vanguard bomber, 23 m. A trimaran: a deep crew and bomb hull between two
engine booms, tied by thick inner wings and a high tailplane across twin fins. The
bomb aimer sits in a glazed nose, a remote turret covers the back. The outer
wings sweep aft in boost.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import kit, style  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402
from vslib.kit import both  # noqa: E402
from vslib.style import DOWN, FWD, GOLD, GREY, INK, RED, UP, band  # noqa: E402

NAME = 'helios-bomber'
ENGINES = [(-5.5, -0.5, 10.1, 0.68), (-0.74, 0, 11.2, 0.62), (0.74, 0, 11.2, 0.62), (5.5, -0.5, 10.1, 0.68)]


def build():
    s = Ship(NAME, 37)
    keys = [
        (-9.75, 1.05, 0.80, 0.92, -0.12, 2.3, 2.5), (-8.4, 1.34, 1.05, 1.12, -0.02, 2.5, 2.8), (-5.5, 1.60, 1.30, 1.32, 0, 2.8, 3.4),
        (-1.0, 1.74, 1.36, 1.40, 0, 3.1, 3.8), (4.0, 1.70, 1.32, 1.34, 0, 3.1, 3.8), (7.6, 1.56, 1.12, 1.14, 0, 3.0, 3.4), (9.4, 1.44, 0.96, 0.96, 0, 3.0, 3.0)]
    f = Loft(s, keys, 24, 28, cuts=[(-8.65, -6.1, *both(1, 76, 104), 0.9), (-2.4, 3.6, *both(1, -112, -68), 0.62), (4.6, 6.4, *both(1, 24, 50), 0.22)], seam=0.0)
    f.build(cap=(False, True))
    # Glazed nose with a frame, a bomb sight and the aimer's couch inside.
    nk = [(-11.4, 0.24, 0.2, 0.24, -0.26, 2, 2), (-11.05, 0.58, 0.46, 0.55, -0.22, 2.1, 2.1), (-10.4, 0.86, 0.68, 0.79, -0.16, 2.2, 2.3), (-9.75, 1.04, 0.79, 0.91, -0.12, 2.3, 2.5)]
    Loft(s, nk, 6, 20, glass=True, smooth=60).build(cap=(True, False))
    g = Loft(s, nk, 4, 4)
    s.keeping = True
    for z in (-11.33, -10.75, -10.2, -9.8):
        g.patch(z - 0.035, z + 0.035, -PI / 2, 1.5 * PI - 1e-3, lift=0.022, nz=2, na=21, base=-0.03, mat=1, smooth=40, dens=1.3)
    for k in range(8):
        a = -PI / 2 + (k + 0.5) / 8 * 2 * PI
        g.patch(-11.36, -9.76, a - 0.035, a + 0.035, lift=0.02, nz=5, na=2, base=-0.03, mat=1, smooth=40, dens=1.3)
    s.keeping = False
    s.box((0, -0.6, -10.2), (1.1, 0.1, 1.5), bevel=0, mat=3)
    s.box((0, -0.3, -10.75), (0.3, 0.45, 0.36), bevel=0.02, mat=11, dens=1.4)
    s.lathe([(0.01, -0.34), (0.09, -0.32), (0.11, -0.2), (0.11, 0.1)], (0, -0.18, -10.85), 10, rot=(0.5, 0, 0), mat=13)
    s.box((0.5, -0.1, -10.1), (0.2, 0.5, 0.7), bevel=0, mat=9, dens=2)
    s.box((-0.5, -0.1, -10.1), (0.2, 0.5, 0.7), bevel=0, mat=9, dens=2)
    s.lathe([(0.98, -9.7), (0.02, -9.7)][::-1], (0, -0.12, 0), 20, squash=0.8, mat=3, fix=False)
    kit.pilot(s, (0, -0.42, -9.95))

    kit.cockpit(s, 0, 1.02, -7.2, 0.9, 1.0)
    sp = [(-6.15, 0.5, 0.58, 0.1, 1.04, 2, 2), (-4.6, 0.48, 0.4, 0.1, 1.14, 2.6, 2), (-1.0, 0.42, 0.3, 0.1, 1.24, 3, 2), (0.2, 0.34, 0.12, 0.1, 1.28, 3, 2)]
    b = Loft(s, sp, 8, 12)
    b.build()
    b.patch(-5.9, -5.5, *both(1, 12, 168), lift=0.022, nz=2, na=9, mat=4)
    b.patch(-4.6, -3.0, *both(1, 28, 152), lift=0.028, nz=3, na=6)
    kit.turret(s, (0, 1.3, 1.6), 0.62)
    kit.turret(s, (0, -1.25, -5.2), 0.5, flip=-1, length=1.4)
    f.patch(-9.6, -9.35, -PI / 2, 1.5 * PI - 1e-3, lift=0.025, nz=2, na=25, mat=4)
    for x in (-1, 1):
        f.patch(-8.7, -6.2, *both(x, 12, 58), lift=0.045, nz=4, na=5)
        f.patch(-6.0, -3.9, *both(x, 20, 66), lift=0.035, nz=3, na=5, mat=0 if x > 0 else 1)
        f.patch(-9.0, -5.9, *both(x, -64, -14), lift=0.04, nz=4, na=5)
        f.patch(3.9, 4.5, *both(x, 12, 70), lift=0.03, nz=2, na=5)
        f.patch(6.6, 9.0, *both(x, 10, 72), lift=0.04, nz=3, na=6)
        f.patch(4.2, 8.6, *both(x, -78, -14), lift=0.035, nz=4, na=5, mat=1 if x > 0 else 0)
        # Bomb doors hang open beside the bay.
        s.prism([(-2.4, 0), (3.6, 0), (3.4, 0.62), (-2.2, 0.62)], (x * 0.98, -1.36, 0), (0, 0, 1), (x * 0.25, -1, 0), 0.05, mat=0, bevel=0.01)
        for q in (-1.6, 0.6, 2.8):
            s.tube([(x * 0.8, -1.2, q), (x * 1.06, -1.66, q)], 0.03, 5, mat=2)
        for q in (-0.9, 2.0):
            kit.missile(s, (x * 0.36, -1.16, q), 2.7, 0.17, pylon=0)
            s.box((x * 0.36, -0.95, q), (0.5, 0.12, 0.12), bevel=0, mat=11)
    o, u, v, n = f.frame(5.5, both(1, 37, 37)[0])
    kit.clutter(s, o - n * 0.2, u, v, n, 1.7, 0.66, 16, 17, 0.15, pipes=6)
    kit.clutter(s, (0, -0.82, 0.6), (0, 0, 1), (1, 0, 0), (0, -1, 0), 5.6, 0.9, 14, 18, 0.14, pipes=4)

    for i, (x, y, z, r) in enumerate(ENGINES):
        kit.engine(s, f'engine.{i}', (x, y, z), r, 1.9, petals=16, rods=5)
    for x in (-0.74, 0.74):
        e = Loft(s, [(7.0, 0.5, 0.5, 0.5, 0, 2, 2, x), (8.4, 0.70, 0.72, 0.72, 0, 2, 2, x), (9.7, 0.70, 0.72, 0.72, 0, 2, 2, x)], 4, 18)
        e.build()

    for i, x in enumerate((-1, 1)):
        side = 'LR'[i]
        # Boom.
        bk = [(-6.1, 0.34, 0.34, 0.36, -1.0, 2.3, 2.3, x * 5.5), (-5.6, 0.52, 0.52, 0.52, -0.96, 2.6, 2.6, x * 5.5), (-3.4, 0.72, 0.74, 0.72, -0.8, 2.8, 2.8, x * 5.5),
              (1.0, 0.80, 0.82, 0.80, -0.6, 2.8, 2.8, x * 5.5), (5.5, 0.78, 0.78, 0.78, -0.5, 2.3, 2.3, x * 5.5), (8.6, 0.76, 0.76, 0.76, -0.5, 2, 2, x * 5.5)]
        b = Loft(s, bk, 13, 20, cuts=[(-4.6, -3.2, *both(x, 14, 54), 0.2), (3.0, 4.6, *both(-x, 20, 52), 0.18)])
        b.build()
        b.patch(-5.5, -5.05, -PI / 2, 1.5 * PI - 1e-3, lift=0.025, nz=2, na=19, mat=4)
        b.patch(-3.0, -0.4, *both(1, 40, 140), lift=0.04, nz=4, na=7)
        b.patch(-3.6, 1.6, *both(1, 215, 325), lift=0.04, nz=4, na=6, mat=1)
        b.patch(7.4, 7.9, -PI / 2, 1.5 * PI - 1e-3, lift=0.03, nz=2, na=19, mat=1)
        for (za, ang, w, h, sd) in ((-3.9, both(x, 34, 34)[0], 1.25, 0.46, 51), (3.8, both(-x, 36, 36)[0], 1.4, 0.4, 53)):
            o, u, v, n = b.frame(za, ang)
            kit.clutter(s, o - n * 0.18, u, v, n, w, h, 10, sd + i, 0.13, pipes=4)
        # Ram intake on the boom's back.
        kit.scoop(s, [(0.0, 0.34, 0.24, 0.42), (0.15, 0.40, 0.29, 0.42), (1.6, 0.42, 0.30, 0.36), (4.0, 0.2, 0.16, 0.24)], [(0.04, 0.30, 0.20, 0.42), (0.7, 0.3, 0.2, 0.42)], n=3.2, segs=16, cx=x * 5.5)
        kit.cannon(s, (x * 5.5, -1.0, -9.0), -5.9, 0.12, 0.5, segs=10)
        s.lathe([(0.2, -6.35), (0.27, -6.3), (0.3, -5.9)], (x * 5.5, -1.0, 0), 14, mat=11, fix=False)
        s.empty(f'muzzle.{i}', (x * 5.5, -1.0, -9.0))
        # Inner wing with a leading-edge radiator, then stores.
        s.wing([(x * 1.2, 0.22, -3.4, 8.2, 0.80), (x * 3.2, -0.10, -2.9, 7.6, 0.72), (x * 5.3, -0.42, -2.4, 7.0, 0.62)], n=9)
        kit.scoop(s, [(-3.75, 1.05, 0.2, -0.08), (-3.6, 1.1, 0.24, -0.08), (-2.2, 1.0, 0.26, -0.08)], [(-3.7, 1.0, 0.155, -0.08), (-3.2, 1.0, 0.15, -0.08)], n=6, segs=16, cx=x * 3.25)
        for q in (2.45, 3.25, 4.05):
            s.box((x * q, -0.08, -3.5), (0.03, 0.32, 0.3), bevel=0, mat=2)
        for q in (2.6, 3.9):
            kit.missile(s, (x * q, -0.86 - (q - 2.6) * 0.16, 0.4), 2.8, 0.16, pylon=0.22)
        # Fin.
        s.wing([(x * 5.5, 0.1, 5.0, 4.2, 0.32), (x * 5.5, 1.7, 6.3, 3.3, 0.25), (x * 5.5, 3.3, 7.6, 2.5, 0.18)], n=8)
        s.lathe([(0.01, -0.5), (0.09, -0.3), (0.13, 0.2), (0.13, 1.8), (0.07, 2.5), (0.01, 2.52)], (x * 5.5, 3.3, 7.7), 10, mat=1, smooth=50)
        kit.lamp(s, f'light.fin{side}', (x * 5.5, 3.48, 8.2), '#ffffff', 0.9, 0.5 * i, 0.06)
        s.node(f'wing.{side}', (x * 5.9, -0.45, 0.8), boost_turn=(0.0, -x * 0.3, 0.0))
        s.wing([(x * 5.7, -0.48, -1.4, 5.2, 0.46), (x * 7.4, -0.2, -0.1, 4.2, 0.36), (x * 9.2, 0.12, 1.3, 3.1, 0.25), (x * 10.7, 0.4, 2.5, 2.1, 0.15)], n=8)
        s.lathe([(0.01, -0.5), (0.07, -0.35), (0.1, 0), (0.1, 1.9), (0.05, 2.4), (0.01, 2.4)], (x * 10.74, 0.41, 2.6), 10, mat=1, smooth=50)
        s.prism([(-1.6, 0), (1.4, 0), (1.2, 0.18), (-1.0, 0.26)], (x * 8.0, 0.04, 2.0), (0, 0, 1), (0, 1, 0), 0.035, mat=1)
        kit.lamp(s, f'light.{side}', (x * 10.86, 0.41, 2.5), '#ff2a1a' if x < 0 else '#25ff6a', size=0.07)
        s.node('body')
    s.wing([(-5.5, 3.2, 7.9, 2.0, 0.2), (-2.6, 3.32, 7.6, 2.2, 0.22), (0, 3.36, 7.5, 2.3, 0.23), (2.6, 3.32, 7.6, 2.2, 0.22), (5.5, 3.2, 7.9, 2.0, 0.2)], n=7)
    kit.lamp(s, 'light.belly', (0, -1.42, 5.2), '#ff3020', 1.3, 0.5, 0.06)
    s.empty('fire.0', (1.1, 1.1, 5.5))
    s.empty('fire.1', (-5.2, 0.3, 3.8))
    return s


def paint(p, ship):
    x, y, z = p.P.T
    ax, hull, soft = abs(x), p.mat == 0, p.fine * 0.04
    style.helios_plates(p, (0.55, 1.15), (1.3, 3.6))
    p.mix(hull * band(z, -9.3, -8.9) * (ax < 1.6) * 0.0, GOLD)
    p.mix(hull * band(z, -9.7, -8.6) * band(ax, -1, 0.55) * (y > 0.5) * 0.92, (58, 60, 62), 0.8)
    p.mix(hull * band(ax + soft, 8.6, 9.3) * 0.9, GOLD)
    p.mix(hull * band(ax + soft, 8.25, 8.45) * 0.9, GREY)
    p.mix(hull * band(ax, 5.2, 5.8) * band(y + soft, 2.4, 2.9) * 0.9, GOLD)
    p.mix(hull * (ax < 5.2) * (y > 3.05) * band(ax, -1, 2.6) * 0.8, GREY)
    p.mix(hull * band(z + soft, 6.7, 7.2) * (ax < 1.7) * 0.88, GOLD)
    p.mix(hull * band(z, -3.0, -2.2) * band(ax, 1.9, 4.7) * (y > -0.1) * 0.7, GREY)
    bays = [((0, -1.15, 6.6), DOWN, 0.9, 2.6), ((-3.0, 0.2, 1.0), UP, 1.0, 0.8), ((3.6, -0.5, 2.6), DOWN, 1.4, 1.0)]
    hatches = [((0, -1.3, -3.6), DOWN, 0.9, 1.2)]
    vents = []
    for s in (-1, 1):
        bays += [((s * 1.7, -0.1, -4.6), (s, 0, 0), 2.6, 0.34), ((s * 3.2, 0.12, 3.75), UP, 3.0, 0.3), ((s * 6.3, -0.55, 1.6), (s, -0.1, 0), 2.8, 0.26), ((s * 5.62, 0.9, 7.4), (s, 0, 0), 2.2, 0.3), ((s * 8.2, 0.0, 3.4), UP, 2.6, 0.18), ((s * 7.4, -0.35, 1.4), DOWN, 1.4, 1.3)]
        hatches += [((s * 2.5, 0.25, -0.6), UP, 0.9, 1.3), ((s * 4.2, 0.0, 0.8), UP, 0.8, 1.0), ((s * 1.45, 0.3, -8.0), (s, 0.3, 0), 0.7, 0.5), ((s * 1.7, 0.2, 1.2), (s, 0.1, 0), 0.8, 1.0), ((s * 7.0, -0.1, 1.5), UP, 0.8, 0.8), ((s * 5.5, -1.35, 3.4), DOWN, 0.7, 1.8)]
        vents += [((s * 2.4, 0.2, 2.4), UP, 1.0, 0.6), ((s * 1.6, 0.15, 7.8), (s, 0.1, 0), 1.2, 0.5), ((s * 6.25, -0.4, 5.6), (s, 0, 0), 1.0, 0.5)]
    style.details(p, bays, hatches, vents, 230, 5)
    for s in (-1, 1):
        p.text((s * 5.62, 1.9, 7.9), (s, 0, 0), UP, '51', 0.9, INK, depth=0.4)
        p.text((s * 1.72, 0.45, -2.6), (s, 0.2, 0), UP, 'HV-2051', 0.34, INK)
        p.text((s * 1.5, 0.65, -7.6), (s, 0.5, 0), UP, 'RESCUE', 0.16, RED, wear=0.2)
        p.text((s * 7.5, 0.0, 1.6), UP, FWD, '51', 1.1, GREY, wear=0.42)
        p.rect((s * 3.2, 0.1, -1.9), UP, FWD, 2.4, 0.04, RED, wear=0.4)
    for k in range(14):
        p.rect((-1.62, 0.55 - 0.2 * (k // 7), -5.9 + (k % 7) * 0.17), (-1, 0.4, 0), UP, 0.07, 0.14, RED, wear=0.33)
    style.history(p, [(s * 5.5, -1.0, -6.0) for s in (-1, 1)], [(x, y, z - 2.2, r) for x, y, z, r in ENGINES], [(s * 2.4, 0.2, 2.6) for s in (-1, 1)] + [(s * 1.6, 0.1, 8.0) for s in (-1, 1)])
    style.cockpit_glow(p, ship.cockpits + [(0, 0.0, -9.9)], (0.22, 0.62, 0.72))


_ = math
if __name__ == '__main__':
    style.main(NAME, build, paint, limit=13400)
