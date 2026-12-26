"""
Umbra Syndicate interceptor, 13 m. Built around one stolen engine: the pilot
rides in a separate gondola bolted to its starboard side. A long scythe wing
balances it to port, a clipped stub carries the second gun. The scythe's outer
blade swings back in boost.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import kit, style  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402
from vslib.kit import both  # noqa: E402
from vslib.style import BONE, CRIMSON, DOWN, FWD, UP, band  # noqa: E402

NAME = 'umbra-interceptor'
ENGINE = (-0.75, 0.0, 6.4)


def build():
    s = Ship(NAME, 61)
    s.mats = style.UMBRA_MATS
    # Engine hull: hard facets, so few sides and a low smoothing angle.
    c = -0.75
    keys = [
        (-5.4, 0.50, 0.34, 0.40, -0.12, 1.5, 1.5, c), (-4.2, 0.72, 0.56, 0.60, -0.06, 1.5, 1.5, c), (-1.6, 0.96, 0.80, 0.80, 0, 1.55, 1.55, c),
        (1.6, 1.10, 0.96, 0.90, 0, 1.6, 1.6, c), (3.6, 1.04, 0.94, 0.92, 0, 1.75, 1.75, c), (4.9, 0.92, 0.88, 0.88, 0, 1.95, 1.95, c)]
    f = Loft(s, keys, 15, 16, cuts=[(0.4, 3.0, *both(-1, 24, 66), 0.24), (-3.6, -1.9, *both(-1, -58, -16), 0.2), (2.2, 3.9, *both(1, -60, -22), 0.2)], smooth=16)
    f.build(cap=(False, True))
    # Ram mouth: an armoured square lip with a grille and a shock cone behind it.
    kit.scoop(s, [(-6.1, 0.44, 0.30, -0.14), (-5.9, 0.54, 0.40, -0.13), (-5.2, 0.58, 0.44, -0.12)], [(-6.05, 0.38, 0.25, -0.14), (-5.2, 0.4, 0.27, -0.13), (-5.1, 0.4, 0.27, -0.13)], n=1.7, segs=16, cx=c, smooth=20)
    s.lathe([(0.01, -6.15), (0.09, -5.9), (0.2, -5.4), (0.22, -5.15)], (c, -0.14, 0), 10, mat=2, fix=False)
    for q in (-0.22, 0, 0.22):
        s.box((c + q, -0.14, -5.75), (0.02, 0.44, 0.3), bevel=0, mat=11)
    f.patch(-4.0, -1.9, *both(1, 30, 88), lift=0.05, nz=3, na=4, smooth=16)
    f.patch(-3.7, -0.2, *both(-1, 34, 86), lift=0.06, nz=4, na=4, mat=1, smooth=16)
    f.patch(-1.4, 2.0, *both(1, -88, -30), lift=0.05, nz=3, na=4, mat=1, smooth=16)
    f.patch(-1.6, 3.4, *both(-1, -86, -20), lift=0.06, nz=4, na=4, smooth=16)
    f.patch(3.95, 4.35, -PI / 2, 1.5 * PI - 1e-3, lift=0.04, nz=2, na=21, mat=4, smooth=16)
    f.patch(0.2, 1.9, *both(1, 34, 86), lift=0.07, nz=3, na=4, smooth=16)
    for z, a, d, w, h, k in ((1.7, both(-1, 45, 45)[0], 0.23, 2.5, 0.7, 20), (-2.75, both(-1, -37, -37)[0], 0.19, 1.6, 0.6, 14), (3.05, both(1, -41, -41)[0], 0.19, 1.6, 0.6, 14)):
        o, u, v, n = f.frame(z, a)
        kit.clutter(s, o - n * d, u, v, n, w, h, k, 60 + k, 0.17, pipes=6)
    # Fat conduits run outside the skin.
    for k, (a, r, m) in enumerate(((78, 0.055, 10), (70, 0.035, 2), (64, 0.045, 6))):
        a = both(1, a, a)[0]
        s.tube([f.at(-1.7, a, -0.03), f.at(-1.4, a, 0.09), f.at(0.6, a, 0.12), f.at(2.4, a - 0.12, 0.1), f.at(3.7, a - 0.12, 0.07), f.at(3.95, a - 0.12, -0.03)], r, 7, mat=m)
    kit.engine(s, 'engine.0', ENGINE, 0.80, 1.65, petals=16, rods=9)
    kit.engine(s, 'engine.1', (1.42, -0.1, 4.35), 0.27, 0.8, petals=12, rods=0)

    # Gondola.
    g = 1.42
    gk = [(-4.7, 0.16, 0.10, 0.18, -0.06, 1.6, 1.6, g), (-3.9, 0.40, 0.28, 0.36, -0.02, 1.7, 1.6, g), (-2.6, 0.56, 0.42, 0.48, 0, 1.9, 1.7, g),
          (-0.6, 0.62, 0.46, 0.52, 0, 2.0, 1.7, g), (1.4, 0.54, 0.46, 0.46, 0, 1.8, 1.7, g), (3.6, 0.32, 0.32, 0.32, -0.08, 2, 2, g)]
    b = Loft(s, gk, 15, 16, cuts=[(-2.95, -0.4, *both(1, 47, 133), 0.8)], smooth=16)
    b.build()
    kit.cockpit(s, g, 0.32, -1.5, 0.86, 0.80, n=1.55, segs=8, bar=0.075)
    b.patch(-4.4, -3.1, *both(1, 24, 156), lift=0.035, nz=3, na=6, mat=1, smooth=16)
    b.patch(-2.8, 0.2, *both(1, -86, -18), lift=0.05, nz=3, na=3, smooth=16)
    b.patch(0.3, 1.5, *both(1, 20, 160), lift=0.05, nz=3, na=7, mat=4, smooth=16)
    b.patch(1.8, 2.9, *both(1, 10, 170), lift=0.03, nz=3, na=7, smooth=16)
    s.lathe([(0.01, -0.12), (0.09, -0.09), (0.12, 0.02), (0.12, 0.2)], (g, -0.36, -3.9), 10, mat=13)
    s.tube([(g + 0.3, -0.2, -4.0), (g + 0.34, -0.24, -5.4)], (0.022, 0.008), 6, mat=2)
    # Bridge between the two: a spar box with struts and hoses.
    s.wing([(-0.2, -0.05, -1.9, 4.4, 0.46), (1.3, -0.08, -1.5, 3.4, 0.36)], n=6, smooth=20)
    for z in (-1.5, -0.2, 1.1):
        s.tube([(-0.05, 0.55, z), (0.95, 0.18, z + 0.1)], 0.045, 6, mat=2)
        s.tube([(-0.05, -0.55, z + 0.3), (0.95, -0.25, z + 0.3)], 0.045, 6, mat=11)
    kit.clutter(s, (0.55, 0.16, 0.2), (0, 0, 1), (1, 0, 0), (0, 1, 0), 2.6, 0.7, 14, 77, 0.2, pipes=5)

    # Port scythe.
    s.wing([(-1.3, 0.05, -0.9, 4.1, 0.44), (-2.4, -0.08, -1.2, 3.5, 0.38), (-3.5, -0.22, -1.7, 2.9, 0.30)], n=7, smooth=20)
    kit.gun_pod(s, -3.2, -0.4, -2.6, 1.4, 0.27, 0.27, 81, n=1.7, collar=4, segs=12)
    kit.cannon(s, (-3.2, -0.4, -6.0), -2.4, 0.10, 0.5)
    s.empty('muzzle.0', (-3.2, -0.4, -6.0))
    kit.missile(s, (-2.2, -0.6, 0.4), 2.0, 0.12)
    # Starboard stub with a twin-barrel gun.
    s.wing([(1.8, -0.02, -0.7, 2.9, 0.34), (2.7, -0.22, -0.7, 2.5, 0.28), (3.55, -0.40, -0.5, 2.0, 0.22)], n=6, smooth=20)
    s.prism([(-0.9, -0.5), (1.3, -0.4), (1.6, 0.5), (0.5, 0.85), (-0.6, 0.3)], (3.58, -0.36, 0.3), (0, 0, 1), (0.12, 1, 0), 0.07, mat=0)
    kit.gun_pod(s, 3.2, -0.42, -2.0, 1.2, 0.24, 0.22, 82, n=1.7, collar=1, segs=12)
    for q in (-0.085, 0.085):
        kit.cannon(s, (3.2 + q, -0.4, -6.0), -1.8, 0.052, 0.35, segs=8)
    s.box((3.2, -0.4, -4.2), (0.36, 0.16, 0.12), bevel=0.02, mat=11)
    s.empty('muzzle.1', (3.2, -0.4, -6.0))
    kit.missile(s, (2.5, -0.66, 0.5), 2.0, 0.12)
    kit.lamp(s, 'light.R', (3.66, -0.3, -0.35), '#25ff6a', size=0.05)

    # Fins: one raked slab on the engine, a short one below, a braced post on the gondola.
    s.wing([(-1.1, 0.7, 1.9, 3.3, 0.26), (-1.65, 1.7, 3.3, 2.3, 0.2), (-2.1, 2.55, 4.5, 1.5, 0.14)], n=6, smooth=20)
    s.wing([(-0.4, -0.7, 2.9, 2.3, 0.2), (0.0, -1.75, 4.6, 1.1, 0.1)], n=6, smooth=20)
    s.tube([(g, 0.4, 2.4), (g, 0.95, 2.7), (g, 0.97, 3.5)], (0.05, 0.04, 0.02), 6, mat=2)
    s.tube([(-1.7, 1.55, 3.6), (-0.95, 0.8, 3.0)], 0.035, 6, mat=2)
    kit.lamp(s, 'light.fin', (-2.13, 2.62, 5.0), '#ff3b1e', 1.4, 0, 0.05)
    s.node('wing.L', (-3.5, -0.22, -0.2), boost_turn=(0.0, 0.42, 0.0))
    s.wing([(-3.5, -0.22, -1.8, 3.0, 0.27), (-4.6, -0.42, -2.6, 2.2, 0.21), (-5.6, -0.66, -3.7, 1.25, 0.14), (-6.1, -0.80, -4.7, 0.5, 0.07)], n=7, smooth=20)
    s.prism([(-1.0, 0), (0.8, 0), (0.6, 0.12), (-0.5, 0.18)], (-4.3, -0.28, -1.2), (0, 0, 1), (0, 1, 0), 0.03, mat=4)
    kit.lamp(s, 'light.L', (-6.14, -0.8, -4.45), '#ff2a1a', size=0.05)
    s.node('body')
    s.empty('fire.0', (-1.3, 0.8, 2.0))
    s.empty('fire.1', (1.3, 0.4, 2.0))
    return s


def paint(p, ship):
    x, y, z = p.P.T
    hull, soft = p.mat == 0, p.fine * 0.04
    style.umbra_plates(p)
    # The scythe came off another ship and kept half its paint.
    p.mix(hull * (x < -3.4) * band(p.pid, 0.35, 2) * 0.85, (88, 83, 75))
    p.mix(hull * band(-x * 0.8 - z * 0.6 + soft, 5.6, 6.3) * (x < -3.4) * 0.92, CRIMSON)
    p.mix(hull * band(z + soft, -0.9, -0.3) * band(x, -9, 0.2) * (y > 0.35) * 0.9, CRIMSON)
    p.mix(hull * band(y + soft, 1.75, 2.15) * (x < -1.2) * 0.9, CRIMSON)
    p.mix(hull * band(z, -4.3, -2.9) * (abs(x - 1.42) < 0.28) * (y > 0.05) * 0.9, (28, 28, 30), 0.85)
    style.welds(p, 17, 4)
    bays = [((-2.4, 0.12, 1.4), UP, 1.0, 1.0), ((-2.4, -0.25, 0.9), DOWN, 1.3, 1.2), ((-4.3, -0.4, -0.9), DOWN, 0.8, 0.9), ((2.6, -0.1, 0.9), UP, 0.8, 0.5),
            ((1.98, 0.0, 0.6), (1, 0, 0), 1.6, 0.24), ((-1.7, 1.5, 4.4), (1, 0.55, 0), 1.3, 0.3), ((-1.7, 1.5, 4.4), (-1, -0.55, 0), 1.3, 0.3)]
    hatches = [((-2.6, 0.05, -0.2), UP, 0.7, 0.7), ((-4.2, -0.3, -1.6), UP, 0.6, 0.5), ((1.9, 0.1, -3.0), (1, 0.4, 0), 0.4, 0.3), ((2.6, -0.1, -0.1), UP, 0.6, 0.4)]
    vents = [((-1.75, 0.2, 3.4), (-1, 0.3, 0), 0.7, 0.5), ((0.2, 0.3, 3.2), (1, 0.4, 0), 0.8, 0.4), ((1.42, 0.45, 2.3), UP, 0.3, 0.6)]
    style.details(p, bays, hatches, vents, 130, 6)
    p.text((-1.7, 1.55, 3.7), (-1, -0.55, 0), UP, '6', 0.8, BONE, wear=0.4)
    p.text((-1.7, 1.55, 3.7), (1, 0.55, 0), UP, '6', 0.8, BONE, wear=0.4)
    p.text((-0.1, 0.25, -2.9), (1, 0.9, 0), UP, 'US-66', 0.24, BONE, wear=0.4)
    p.text((-4.4, -0.3, -1.6), UP, FWD, '66', 0.9, (40, 38, 38), wear=0.4)
    for k in range(9):
        p.rect((1.98, 0.2, -2.3 + k * 0.13), (1, 0.6, 0), UP, 0.05, 0.14, BONE, wear=0.36)
    style.history(p, [(-3.2, -0.4, -2.8), (3.2, -0.4, -2.2)], [(-0.75, 0, 4.4, 0.85), (1.42, -0.1, 3.3, 0.3)], [(-1.75, 0.2, 3.5), (0.2, 0.3, 3.3)], 0.6, 1.15, 0.8, (104, 58, 40))
    style.cockpit_glow(p, ship.cockpits, (0.85, 0.32, 0.08))


if __name__ == '__main__':
    style.main(NAME, build, paint)
