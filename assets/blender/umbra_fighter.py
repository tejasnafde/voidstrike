"""
Umbra Syndicate fighter, 16 m. An armoured gunship: a shovel nose, a plated tub
for the pilot, and three mismatched engines slung high on the back where ground
fire cannot reach them. A rotary cannon hangs to port, twin guns to starboard.
The drooped outer wings lift level in boost.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import kit, style  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402
from vslib.kit import both  # noqa: E402
from vslib.style import BONE, CRIMSON, DOWN, FWD, UP, band  # noqa: E402

NAME = 'umbra-fighter'
ENGINES = [(-1.55, 1.35, 6.7, 0.80), (1.15, 1.55, 6.0, 0.48), (2.05, 0.75, 6.2, 0.48)]


def nacelle(s, x, y, z0, z1, r, seed, side):
    k = [(z0, r * 0.95, r * 0.95, r * 0.95, y, 2.6, 2.6, x), (z0 + (z1 - z0) * 0.3, r * 1.16, r * 1.14, r * 1.14, y, 2.6, 2.6, x), (z1 - 0.6, r * 1.14, r * 1.12, r * 1.12, y, 2.2, 2.2, x), (z1, r * 1.08, r * 1.08, r * 1.08, y, 2, 2, x)]
    L = z1 - z0
    cut = (z0 + L * 0.38, z0 + L * 0.68, *both(side, 8, 58), r * 0.2)
    n = Loft(s, k, 9, 18, cuts=[cut], smooth=20)
    n.build(cap=(False, True))
    kit.scoop(s, [(z0 - r * 0.7, r * 0.86, r * 0.86, y), (z0 - r * 0.55, r * 1.0, r * 1.0, y), (z0 + 0.05, r * 1.02, r * 1.02, y)],
              [(z0 - r * 0.66, r * 0.78, r * 0.78, y), (z0, r * 0.74, r * 0.74, y), (z0 + 0.1, r * 0.74, r * 0.74, y)], n=2.6, segs=18, cx=x, mat=1)
    s.lathe([(0.01, z0 - r * 0.8), (r * 0.16, z0 - r * 0.6), (r * 0.3, z0)], (x, y, 0), 10, mat=2, fix=False)
    for q in range(7):
        a = q / 7 * 2 * PI
        s.box((x + math.cos(a) * r * 0.5, y + math.sin(a) * r * 0.5, z0 - 0.02), (r * 0.52, 0.02, 0.2), rot=(0.6, 0, a), bevel=0, mat=11, dens=0.7)
    n.patch(z0 + L * 0.06, z0 + L * 0.3, *both(1, 20, 160), lift=0.05, nz=3, na=7, smooth=20)
    n.patch(z1 - 0.5, z1 - 0.15, -PI / 2, 1.5 * PI - 1e-3, lift=0.035, nz=2, na=19, mat=4 if side < 0 else 1)
    o, u, v, nn = n.frame((cut[0] + cut[1]) / 2, (cut[2] + cut[3]) / 2)
    kit.clutter(s, o - nn * r * 0.19, u, v, nn, (cut[1] - cut[0]) * 0.94, r * 0.85, int(12 * r + 6), seed, r * 0.17, pipes=5)


def build():
    s = Ship(NAME, 71)
    s.mats = style.UMBRA_MATS
    keys = [
        (-7.9, 1.02, 0.07, 0.10, -0.52, 5, 5), (-7.0, 1.14, 0.26, 0.26, -0.44, 4, 5), (-5.6, 1.14, 0.56, 0.52, -0.28, 3, 4.5), (-3.8, 1.14, 0.76, 0.72, -0.10, 2.6, 4.5),
        (-1.0, 1.26, 0.82, 0.86, -0.02, 2.8, 4.5), (3.0, 1.16, 0.80, 0.80, 0, 3, 4.5), (6.4, 0.72, 0.52, 0.50, 0.05, 3, 4)]
    f = Loft(s, keys, 20, 20, cuts=[(-4.65, -2.1, *both(1, 73, 107), 0.88), (0.6, 3.4, *both(1, -40, -8), 0.2), (-2.0, 0.2, *both(-1, -42, -8), 0.2)], smooth=18)
    f.build()
    kit.cockpit(s, 0, 0.58, -3.2, 0.92, 0.88, n=1.5, segs=8, bar=0.085)
    b = Loft(s, [(-2.15, 0.52, 0.5, 0.1, 0.6, 1.7, 2), (-1.0, 0.5, 0.42, 0.1, 0.66, 1.8, 2), (1.5, 0.34, 0.3, 0.1, 0.68, 1.8, 2), (3.4, 0.16, 0.14, 0.1, 0.66, 1.8, 2)], 7, 10, smooth=18)
    b.build()
    b.patch(-1.95, -1.4, *both(1, 14, 166), lift=0.035, nz=2, na=7, mat=4, smooth=18)
    # The tub: slabs of armour bolted round the pilot, standing proud on spacers.
    for x in (-1, 1):
        s.prism([(-1.5, -0.42), (1.5, -0.5), (1.65, 0.12), (1.0, 0.46), (-1.0, 0.36), (-1.7, 0.0)], (x * 1.22, 0.06, -3.4), (0, 0, 1), (-x * 0.12, 1, 0), 0.09, mat=0 if x > 0 else 1, bevel=0.02)
        for q, w in ((-1.1, -0.2), (1.2, -0.25), (0.9, 0.22), (-0.9, 0.18)):
            s.lathe([(0.07, 0), (0.07, 0.1), (0.045, 0.12), (0.01, 0.12)], (x * 1.24, 0.06 + w, -3.4 + q), 7, rot=(0, x * PI / 2, 0), mat=2)
        f.patch(-7.2, -5.6, *both(x, 28, 84), lift=0.05, nz=3, na=4, mat=0 if x < 0 else 1, smooth=18)
        f.patch(-7.4, -4.4, *both(x, -84, -22), lift=0.05, nz=3, na=4, smooth=18)
        f.patch(-1.6, 1.4, *both(x, 24, 58), lift=0.05, nz=3, na=3, smooth=18)
        # Nose skids double as sensor teeth.
        s.box((x * 0.72, -0.66, -7.2), (0.16, 0.24, 1.1), taper=(1, 1.3), bevel=0.03, mat=11)
        s.box((x * 0.45, -0.5, -7.95), (0.3, 0.09, 0.2), bevel=0.02, mat=13)
    for z, a, k in ((2.0, both(1, -24, -24)[0], 18), (-0.9, both(-1, -25, -25)[0], 14)):
        o, u, v, n = f.frame(z, a)
        kit.clutter(s, o - n * 0.19, u, v, n, 2.4 if k == 18 else 2.0, 0.5, k, 90 + k, 0.15, pipes=6)

    # Engines on the back.
    nacelle(s, -1.55, 1.35, 0.7, 5.3, 0.80, 101, -1)
    nacelle(s, 1.15, 1.55, 1.7, 4.9, 0.48, 102, 1)
    nacelle(s, 2.05, 0.75, 1.9, 5.1, 0.48, 103, 1)
    for i, (x, y, z, r) in enumerate(ENGINES):
        kit.engine(s, f'engine.{i}', (x, y, z), r, 1.7 if r > 0.6 else 1.3, petals=16 if r > 0.6 else 12, rods=7 if r > 0.6 else 4)
    for x, y, w in ((-1.05, 0.72, 0.7), (0.75, 0.95, 0.6), (1.45, 0.45, 0.8)):
        s.box((x, y, 2.9), (w, 0.62, 1.8), (0, 0, -0.5 if x > 0 else 0.5), bevel=0.04, mat=1)
        s.box((x, y, 4.3), (w * 0.8, 0.4, 0.5), (0, 0, -0.5 if x > 0 else 0.5), bevel=0.03, mat=3)
    for q in range(4):
        z = 1.6 + q * 0.7
        s.tube([(-0.75, 0.95, z), (-0.3, 0.98, z + 0.1), (0.2, 0.92, z + 0.1), (0.75, 1.3, z + 0.2)], 0.045, 6, mat=(10, 2, 6, 10)[q])
    kit.clutter(s, (0, 0.74, 3.4), (0, 0, 1), (1, 0, 0), (0, 1, 0), 2.6, 0.9, 16, 95, 0.24, pipes=4)

    # Tail block: heat exchanger face, tow hook, trim jets.
    s.box((0, 0.05, 6.5), (1.0, 0.7, 0.25), bevel=0.04, mat=11)
    kit.clutter(s, (0, 0.05, 6.6), (0, -1, 0), (1, 0, 0), (0, 0, 1), 0.66, 0.95, 12, 96, 0.16, pipes=3)
    for q in (-0.36, 0.36):
        s.lathe([(0.12, -0.1), (0.13, 0.26), (0.09, 0.26), (0.07, 0.05), (0.01, 0.05)], (q, -0.3, 6.55), 10, mat=5, fix=False)

    # Wings and guns.
    for i, x in enumerate((-1, 1)):
        side = 'LR'[i]
        s.wing([(x * 0.9, 0.05, -2.4, 5.8, 0.60), (x * 2.7, -0.18, -1.9, 5.2, 0.52), (x * 4.9, -0.46, -1.2, 4.4, 0.42)], n=7, smooth=20)
        s.prism([(-1.4, 0), (1.2, 0), (0.9, 0.2), (-0.7, 0.3)], (x * 3.4, 0.0, 1.0), (0, 0, 1), (0, 1, 0), 0.05, mat=1)
        kit.missile(s, (x * 2.0, -0.78, 0.3), 2.3, 0.14)
        kit.missile(s, (x * 3.1, -0.92, 0.6), 2.3, 0.14, mat=0)
        s.empty(f'muzzle.{i}', (x * 4.5, 0, -6.0))
        s.node(f'wing.{side}', (x * 4.9, -0.46, 1.0), boost_turn=(0.0, 0.0, x * 0.34))
        s.wing([(x * 4.85, -0.45, -1.2, 4.4, 0.38), (x * 6.0, -0.98, -0.2, 3.3, 0.28), (x * 7.2, -1.55, 1.1, 2.2, 0.18)] if x < 0 else
               [(x * 4.85, -0.45, -1.2, 4.4, 0.38), (x * 5.8, -0.9, -0.5, 3.6, 0.3), (x * 6.6, -1.28, 0.1, 3.0, 0.22)], n=7, smooth=20)
        tip = (-7.24, -1.57, 1.0) if x < 0 else (6.64, -1.3, 0.0)
        s.prism([(-0.4, -0.3), (2.2, -0.25), (2.7, 0.5), (0.9, 0.4)], (tip[0], tip[1], tip[2]), (0, 0, 1), (x * -0.2, 1, 0), 0.06, mat=4)
        kit.lamp(s, f'light.{side}', (tip[0] + x * 0.05, tip[1], tip[2]), '#ff2a1a' if x < 0 else '#25ff6a', size=0.055)
        s.node('body')
    # Port: six-barrel rotary with its drum.
    kit.gun_pod(s, -4.5, 0.0, -3.0, 2.2, 0.42, 0.42, 111, n=1.8, segs=12)
    for k in range(6):
        a = k / 6 * 2 * PI
        c, d = math.cos(a) * 0.12, math.sin(a) * 0.12
        s.lathe([(0.026, -5.9), (0.028, -6.0), (0.048, -6.0), (0.045, -3.2)], (-4.5 + c, d, 0), 7, mat=11, fix=False, dens=0.7)
    for z in (-5.7, -4.7, -3.7):
        s.lathe([(0.02, z - 0.05), (0.19, z - 0.05), (0.19, z + 0.05), (0.02, z + 0.05)], (-4.5, 0, 0), 12, mat=2, fix=False)
    s.lathe([(0.01, -0.5), (0.3, -0.5), (0.34, -0.44), (0.34, 0.44), (0.3, 0.5), (0.01, 0.5)], (-3.75, 0.12, -0.3), 14, rot=(0, 0, 0), mat=0, smooth=30)
    s.tube([(-3.85, 0.35, -0.6), (-4.1, 0.45, -1.2), (-4.4, 0.36, -1.7)], 0.09, 7, mat=2)
    # Starboard: twin guns in a lighter mount.
    kit.gun_pod(s, 4.5, 0.0, -2.6, 1.8, 0.32, 0.28, 112, n=1.8, collar=1, segs=12)
    for q in (-0.13, 0.13):
        kit.cannon(s, (4.5 + q, 0, -6.0), -2.4, 0.066, 0.4, segs=8)
    s.box((4.5, 0, -4.0), (0.5, 0.2, 0.16), bevel=0.02, mat=11)

    # Fins: a tall slab beside the big engine, two short canted ones.
    s.wing([(-2.4, 1.3, 3.4, 2.9, 0.24), (-2.75, 2.4, 4.6, 2.1, 0.18), (-3.0, 3.3, 5.6, 1.5, 0.12)], n=6, smooth=20)
    s.wing([(2.5, 0.8, 3.7, 2.2, 0.2), (3.35, 1.75, 5.0, 1.3, 0.11)], n=6, smooth=20)
    s.wing([(0, -0.5, 4.0, 2.6, 0.2), (0.0, -1.5, 5.6, 1.4, 0.1)], n=6, smooth=20)
    s.tube([(-2.9, 2.9, 5.6), (-3.1, 3.9, 6.0)], (0.03, 0.01), 6, mat=2)
    kit.lamp(s, 'light.fin', (-3.02, 3.36, 6.2), '#ff3b1e', 1.4, 0, 0.055)
    s.tube([(0.6, 0.7, -1.7), (0.7, 1.7, -1.4)], (0.03, 0.01), 6, mat=2)
    s.lathe([(0.01, -0.02), (0.36, -0.12), (0.38, -0.08), (0.05, 0.05), (0.05, 0.3)], (0.72, 1.12, -0.5), 14, rot=(0.7, 0.3, 0), mat=1)
    kit.lamp(s, 'light.belly', (0, -0.9, 0.8), '#ff3020', 1.2, 0.5, 0.05)
    s.empty('fire.0', (-1.9, 2.1, 3.0))
    s.empty('fire.1', (2.2, 0.2, 2.0))
    return s


def paint(p, ship):
    x, y, z = p.P.T
    hull, soft = p.mat == 0, p.fine * 0.05
    style.umbra_plates(p, (0.42, 0.95), (0.9, 2.6))
    p.mix(hull * band(z + soft, -7.2, -6.5) * (y > -0.45) * (abs(x) < 1.3) * 0.92, CRIMSON)
    p.mix(hull * band(-x + soft, 5.4, 6.2) * 0.92, CRIMSON)
    p.mix(hull * (x > 5.0) * 0.8 * band(p.pid, 0.3, 2), (88, 83, 75))
    p.mix(hull * band(y + soft, 2.3, 2.75) * (x < -2) * 0.92, CRIMSON)
    p.mix(hull * band(z, -6.3, -4.7) * (abs(x) < 0.42) * (y > 0) * 0.92, (28, 28, 30), 0.85)
    # Hazard bars by the intakes.
    haz = band(z, 0.35, 0.75) * (y > 0.9) * (x < -0.6)
    p.mix(p.painted * haz * ((x + y + z) * 3.2 % 1 < 0.5) * 0.85, BONE)
    style.welds(p, 24, 5)
    bays = [((-2.6, 0.2, 1.8), UP, 1.6, 0.8), ((2.4, 0.2, -0.8), UP, 0.9, 1.1), ((0, -0.85, 2.6), DOWN, 0.9, 2.2), ((-2.62, 2.2, 5.6), (-1, -0.3, 0), 1.5, 0.3), ((-2.62, 2.2, 5.6), (1, 0.3, 0), 1.5, 0.3)]
    hatches, vents = [((0, -0.85, -1.8), DOWN, 0.9, 1.4), ((0.55, 0.3, -6.4), UP, 0.5, 0.5)], [((-1.55, 2.3, 4.2), UP, 0.8, 0.6)]
    for s in (-1, 1):
        bays += [((s * 3.6, 0.0, 2.75), UP, 2.6, 0.24), ((s * 3.6, -0.5, 1.4), DOWN, 1.8, 1.4), ((s * 5.8, -0.95, 1.9), UP, 1.3, 0.2)]
        hatches += [((s * 3.8, 0.0, -0.4), UP, 0.8, 0.9), ((s * 5.7, -0.8, 0.8), UP, 0.6, 0.6), ((s * 1.2, -0.3, -5.6), (s, 0, 0), 0.6, 0.4)]
        vents += [((s * 1.1, 0.1, 4.6), (s, 0.1, 0), 1.0, 0.4), ((s * 2.2, 0.2, 0.6), UP, 0.5, 0.6)]
    style.details(p, bays, hatches, vents, 150, 7)
    p.text((-2.72, 2.35, 4.9), (-1, -0.3, 0), UP, '13', 0.8, BONE, wear=0.4)
    p.text((-2.72, 2.35, 4.9), (1, 0.3, 0), UP, '13', 0.8, BONE, wear=0.4)
    p.text((1.28, 0.05, -3.3), (1, 0.12, 0), UP, 'US-213', 0.34, BONE, wear=0.42)
    p.text((3.9, 0, 0.8), UP, FWD, '13', 1.0, BONE, wear=0.46)
    for k in range(12):
        p.rect((-1.28, 0.2 - 0.2 * (k // 6), -4.2 + (k % 6) * 0.16), (-1, 0.1, 0), UP, 0.06, 0.14, BONE, wear=0.36)
    style.history(p, [(-4.5, 0, -3.2), (-4.5, 0, -3.0), (4.5, 0, -2.8)], [(x, y, z - 1.9, r) for x, y, z, r in ENGINES], [(s * 1.1, 0.1, 4.8) for s in (-1, 1)], 0.6, 1.15, 0.8, (104, 58, 40))
    style.cockpit_glow(p, ship.cockpits, (0.85, 0.32, 0.08))


if __name__ == '__main__':
    style.main(NAME, build, paint, limit=13600)
