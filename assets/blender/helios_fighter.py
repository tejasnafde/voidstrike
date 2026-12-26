"""
Helios Vanguard fighter, 16 m. A long-nosed single seater on inverted gull wings:
the forward reactor sits ahead of the pilot and dumps heat through exhaust
stubs, a chin radiator hangs below it, one heavy gun sits at each wing bend and
two exhausts sit under a single tall fin. The outer wings flatten in boost.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import export, kit  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402

NAME = 'helios-fighter'
D = math.radians


def build():
    s = Ship(NAME, 11)
    # Fuselage. Columns: z, half width, top, bottom, centre y, top and bottom exponent.
    keys = [
        (-6.35, 0.74, 0.72, 0.72, 0, 2.0, 2.0), (-5.0, 0.76, 0.74, 0.74, 0, 2.1, 2.1), (-3.6, 0.72, 0.70, 0.72, 0, 2.2, 2.2),
        (-2.2, 0.76, 0.70, 0.72, 0, 2.4, 2.4), (-1.0, 0.86, 0.74, 0.76, 0, 2.4, 2.6),
        (1.2, 1.10, 0.80, 0.78, 0, 2.4, 3.0), (3.2, 1.30, 0.80, 0.74, 0, 2.6, 3.2), (6.0, 1.34, 0.66, 0.66, 0, 3.0, 3.4)]
    cuts = [(-1.45, 1.1, D(66), D(114), 0.85), (2.3, 3.7, D(28), D(52), 0.2), (-4.5, -3.2, D(-60), D(-30), 0.17)]
    f = Loft(s, keys, 22, 28, cuts=cuts)
    f.build(cap=(False, True))
    # Open cowl: a rolled lip, a deep throat, and the reactor's heat exchanger behind stator vanes.
    s.lathe([(0.60, -6.4), (0.585, -6.7), (0.60, -7.12), (0.635, -7.26), (0.70, -7.26), (0.755, -7.1), (0.785, -6.7), (0.77, -6.32), (0.735, -6.3)],
            (0, 0, 0), 28, mat=0, fix=False, smooth=50)
    s.lathe([(0.2, -6.42), (0.62, -6.42)], (0, 0, 0), 24, mat=12, dens=1.3, fix=False)
    s.lathe([(0.01, -7.44), (0.085, -7.44), (0.10, -7.47), (0.15, -7.4), (0.225, -7.15), (0.25, -6.85), (0.25, -6.4)], (0, 0, 0), 16, mat=1, fix=False, smooth=50)
    s.lathe([(0.005, -7.485), (0.05, -7.475), (0.082, -7.45)], (0, 0, 0), 10, mat=13, fix=False, smooth=60)
    for r in (0.36, 0.48):
        s.lathe([(r - 0.012, -6.44), (r - 0.012, -6.78), (r + 0.012, -6.78), (r + 0.012, -6.44)], (0, 0, 0), 16, mat=2, fix=False, dens=0.7)
    for k in range(9):
        q = k / 9 * 2 * PI
        s.box((math.cos(q) * 0.42, math.sin(q) * 0.42, -6.74), (0.36, 0.02, 0.26), rot=(0.35, 0, q), bevel=0, mat=11, dens=0.8)
    # Cowl gills, standing a little open.
    for k in range(12):
        q = (k + 0.5) / 12 * 2 * PI - PI / 2
        c, n = f.at(-4.72, q), f.normal(-4.72, q)
        s.prism([(-0.2, -0.02), (0.2, 0.045), (0.2, 0.06), (-0.2, 0.012)], c, (0, 0, 1), n, 0.31, bevel=0, mat=1 if k % 5 == 2 else 0)

    # Armoured collars and shoulder plates that follow the hull.
    f.patch(-6.1, -5.85, -PI / 2, 1.5 * PI - 1e-3, lift=0.018, nz=2, na=29, mat=4)
    for sd in (0, 1):
        m = (lambda a: a) if sd == 0 else (lambda a: PI - a)
        span = lambda a, b: tuple(sorted((m(a), m(b))))
        f.patch(-2.75, 1.0, *span(D(20), D(55)), lift=0.035, nz=6, na=4)
        f.patch(-4.4, -2.85, *span(D(38), D(80)), lift=0.028, nz=4, na=4)
        f.patch(1.3, 2.2, *span(D(18), D(50)), lift=0.03, nz=4, na=5, mat=0 if sd else 1)
        f.patch(3.9, 5.7, *span(D(14), D(52)), lift=0.03, nz=4, na=4)
        f.patch(-2.2, 2.6, *span(D(-80), D(-48)), lift=0.03, nz=6, na=3)
        # Exhaust stubs of the forward reactor, set in a scorched tray.
        f.patch(-4.45, -2.75, *span(D(4), D(26)), lift=0.02, nz=5, na=3, mat=5, dens=1.2)
        for k in range(6):
            z = -4.27 + k * 0.27
            p = f.at(z, m(D(15)))
            sx = 1 if sd == 0 else -1
            s.lathe([(0.07, -0.1), (0.075, 0.1), (0.082, 0.24), (0.062, 0.24), (0.055, 0.06), (0.005, 0.06)], p + [sx * 0.02, 0.0, 0], 8, squash=1.35,
                    rot=(0, sx * D(58), 0), mat=5, dens=0.9, fix=False, smooth=40)
        # Reaction jets on the cheeks.
        q = f.at(-5.45, m(D(12)))
        s.box(q, (0.12, 0.2, 0.34), (0, 0, 0), bevel=0.03, mat=1)
        for dz in (-0.09, 0.09):
            s.lathe([(0.04, -0.03), (0.052, 0.06), (0.045, 0.06), (0.02, 0)], q + [sx * 0.05, 0, dz], 8, rot=(0, sx * PI / 2, 0), mat=5, dens=0.7, fix=False)

    # Machinery in the open bays.
    o, u, v, n = f.frame(3.0, D(40))
    kit.clutter(s, o - n * 0.19, u, v, n, 1.36, 0.52, 16, 5, 0.13, pipes=6)
    o, u, v, n = f.frame(-3.7, D(-43))
    kit.clutter(s, o - n * 0.15, u, v, n, 1.26, 0.36, 12, 8, 0.1, pipes=5)

    # Chin radiator: duct, splitter vanes, exit flap.
    kit.scoop(s, [(-4.55, 0.40, 0.27, -0.92), (-4.4, 0.45, 0.32, -0.92), (-3.4, 0.50, 0.36, -0.84), (-2.2, 0.44, 0.30, -0.74), (-1.5, 0.34, 0.16, -0.66)],
              [(-4.52, 0.36, 0.235, -0.88), (-4.0, 0.38, 0.25, -0.88), (-3.9, 0.38, 0.25, -0.88)], n=3.2, segs=20, mat=0)
    for x in (-0.18, 0, 0.18):
        s.box((x, -0.88, -4.18), (0.02, 0.46, 0.4), bevel=0, mat=2)
    s.box((0, -0.88, -4.3), (0.7, 0.02, 0.2), bevel=0, mat=2)

    # Cockpit.
    ck = [(-2.15, 0.26, 0.05, 0.12, 0.60, 2, 2), (-1.55, 0.43, 0.34, 0.12, 0.60, 2, 2), (-0.7, 0.49, 0.62, 0.12, 0.60, 2, 2),
          (0.3, 0.54, 0.66, 0.12, 0.60, 2, 2), (1.05, 0.55, 0.58, 0.12, 0.62, 2, 2), (1.35, 0.55, 0.54, 0.12, 0.62, 2, 2)]
    kit.canopy(s, ck, (-1.42, -0.55, 0.35, 1.02), rails=(0.03, 0.62), top_bar=True, mat=1)
    kit.pilot(s, (0, 0.16, 0.2))
    kit.dash(s, (0, 0.52, -0.95), 0.66)
    s.box((0, 0.36, 0.85), (0.8, 0.6, 0.5), bevel=0.03, mat=3)
    kit.clutter(s, (0, 0.66, 0.85), (0, 0, 1), (1, 0, 0), (0, 1, 0), 0.5, 0.7, 9, 3, 0.18, pipes=3)

    # Spine from the canopy to the fin, with a conduit run on one side.
    sp = [(1.05, 0.565, 0.60, 0.1, 0.62, 2.0, 2), (2.4, 0.36, 0.50, 0.1, 0.66, 2.4, 2), (4.2, 0.27, 0.42, 0.1, 0.62, 2.6, 2), (6.5, 0.16, 0.26, 0.1, 0.56, 2.6, 2)]
    b = Loft(s, sp, 9, 14)
    b.build()
    b.patch(1.3, 1.75, D(12), D(168), lift=0.022, nz=2, na=9, mat=4)
    b.patch(2.0, 2.9, D(30), D(150), lift=0.025, nz=3, na=6)
    s.tube([b.at(1.8, D(20), 0.03), b.at(2.6, D(18), 0.04), b.at(3.6, D(16), 0.04), b.at(5.0, D(14), 0.02)], 0.03, 7, mat=10)
    s.tube([b.at(1.8, D(8), 0.03), b.at(2.8, D(6), 0.04), b.at(4.2, D(6), 0.04)], 0.022, 6, mat=2)
    s.prism([(-0.16, 0), (0.12, 0), (0.1, 0.36), (0.0, 0.36)], (0, 1.12, 2.55), (0, 0, 1), (0, 1, 0), 0.025, mat=1)

    # Side intakes at the wing root.
    for x in (-1, 1):
        kit.scoop(s, [(-1.25, 0.25, 0.36, 0.05), (-1.1, 0.29, 0.40, 0.05), (0.2, 0.34, 0.44, 0.05), (2.0, 0.30, 0.36, 0.05), (3.0, 0.14, 0.24, 0.05)],
                  [(-1.22, 0.215, 0.325, 0.05), (-0.5, 0.22, 0.3, 0.05), (-0.4, 0.22, 0.3, 0.05)], n=4.5, segs=18, cx=x * 1.16, mat=0)
        s.box((x * 0.86, 0.05, -1.0), (0.05, 0.78, 0.9), taper=(1, 1), bevel=0.015, mat=2)
        for y in (-0.12, 0.05, 0.22):
            s.box((x * 1.16, y, -0.85), (0.44, 0.018, 0.5), bevel=0, mat=2)

    # Engines: two barrels buried in the tail.
    for i, x in enumerate((-0.72, 0.72)):
        en = [(3.4, 0.55, 0.5, 0.5, 0.0, 2, 2, x), (4.6, 0.70, 0.70, 0.70, 0.0, 2, 2, x), (6.25, 0.71, 0.71, 0.71, 0.0, 2, 2, x)]
        e = Loft(s, en, 6, 24)
        e.build()
        e.patch(5.75, 6.0, 0, 2 * PI - 1e-3, lift=0.03, nz=2, na=25, mat=4 if i else 1)
        kit.engine(s, f'engine.{i}', (x, 0, 7.75), 0.61, 1.75)
    s.box((0, 0.1, 6.3), (0.34, 0.5, 0.9), taper=(0.5, 0.4), bevel=0.03, mat=3)
    kit.clutter(s, (0, 0.42, 6.15), (0, 0, 1), (1, 0, 0), (0, 1, 0), 0.6, 0.5, 8, 21, 0.12, pipes=2)

    # Fin with a radar-warning pod, and two ventral fins.
    s.wing([(0, 0.85, 2.9, 4.0, 0.24), (0, 1.9, 4.05, 3.05, 0.19), (0, 3.15, 5.35, 1.95, 0.12)], n=9)
    s.lathe([(0.01, -0.5), (0.055, -0.36), (0.075, -0.1), (0.075, 1.1), (0.05, 1.5), (0.01, 1.52)], (0, 3.16, 5.7), 10, mat=1, smooth=50)
    kit.lamp(s, 'light.fin', (0, 3.26, 6.3), '#ffffff', 1.1, 0.0, 0.05)
    for x in (-1, 1):
        s.wing([(x * 0.85, -0.5, 3.7, 2.5, 0.17), (x * 1.55, -1.62, 5.1, 1.35, 0.09)], n=8)

    # Inner wings, gun pods, stores, outer wings.
    for i, x in enumerate((-1, 1)):
        side = 'LR'[i]
        s.wing([(x * 0.7, 0.22, -1.0, 4.9, 0.44), (x * 2.2, -0.02, -1.3, 4.75, 0.40), (x * 3.3, -0.19, -1.55, 4.55, 0.36), (x * 4.35, -0.34, -1.8, 4.3, 0.32)], n=8)
        # Fences and flap track fairings.
        s.prism([(-1.6, 0.0), (1.9, 0.0), (1.7, 0.17), (-1.0, 0.25)], (x * 2.75, 0.03, 0.7), (0, 0, 1), (0, 1, 0), 0.03, mat=1)
        for q in (1.75, 3.3):
            t = [(1.6, 0.03, 0.03, 0.05, -0.26 - q * 0.02, 2, 2, x * q), (2.3, 0.07, 0.05, 0.13, -0.24 - q * 0.02, 2, 2, x * q), (3.5, 0.05, 0.05, 0.07, -0.16 - q * 0.02, 2, 2, x * q)]
            Loft(s, t, 4, 7, dens=0.7).build()
        kit.missile(s, (x * 2.25, -0.62, 0.3))
        kit.missile(s, (x * 3.15, -0.74, 0.45))
        # Pod over the bend.
        pk = [(-3.5, 0.20, 0.20, 0.22, 0, 2.6, 2.6, x * 4.5), (-3.1, 0.30, 0.28, 0.32, -0.02, 3, 3, x * 4.5), (-1.4, 0.36, 0.34, 0.44, -0.04, 3, 3, x * 4.5),
              (1.2, 0.35, 0.32, 0.46, -0.06, 3, 3, x * 4.5), (2.9, 0.17, 0.16, 0.24, -0.12, 2.4, 2.4, x * 4.5), (3.3, 0.06, 0.06, 0.08, -0.14, 2, 2, x * 4.5)]
        ga = (D(20), D(66)) if x > 0 else (D(114), D(160))
        p = Loft(s, pk, 9, 16, cuts=[(-2.5, -1.3, *ga, 0.12)])
        p.build()
        p.patch(-3.05, -2.7, -PI / 2, 1.5 * PI - 1e-3, lift=0.02, nz=2, na=17, mat=4)
        p.patch(-0.9, 1.1, D(35), D(145), lift=0.03, nz=3, na=6, mat=0)
        p.patch(-2.4, 0.8, D(215), D(325), lift=0.03, nz=3, na=6, mat=1)
        o, u, v, n = p.frame(-1.9, (ga[0] + ga[1]) / 2)
        kit.clutter(s, o - n * 0.11, u, v, n, 1.1, 0.26, 10, 31 + i, 0.08, pipes=3)
        kit.cannon(s, (x * 4.5, 0, -6.0), -3.3, 0.085, 0.45)
        s.lathe([(0.13, -0.45), (0.17, -0.42), (0.18, 0.1)], (x * 4.5, 0, -3.45), 14, mat=11)

        s.node(f'wing.{side}', (x * 4.5, -0.3, 0.6), boost_turn=(0.0, 0.0, -x * 0.31))
        s.wing([(x * 4.55, -0.32, -1.7, 4.2, 0.30), (x * 5.4, -0.06, -0.95, 3.6, 0.25), (x * 6.6, 0.36, 0.25, 2.75, 0.18), (x * 7.7, 0.78, 1.5, 1.8, 0.11)], n=8)
        s.lathe([(0.01, -0.35), (0.05, -0.25), (0.065, 0), (0.065, 1.5), (0.03, 1.9), (0.01, 1.9)], (x * 7.72, 0.79, 1.6), 10, mat=1, smooth=50)
        s.prism([(-1.2, 0), (0.9, 0), (0.8, 0.12), (-0.8, 0.16)], (x * 6.1, 0.24, 1.6), (0, 0, 1), (0, 1, 0), 0.025, mat=1)
        kit.lamp(s, f'light.{side}', (x * 7.79, 0.79, 1.5), '#ff2a1a' if x < 0 else '#25ff6a', 0, 0, 0.055)
        s.node('body')
        s.empty(f'muzzle.{i}', (x * 4.5, 0, -6.0))
    kit.lamp(s, 'light.belly', (0, -0.8, 1.0), '#ff3020', 1.3, 0.5, 0.05)

    s.empty('fire.0', (0.55, 0.62, 3.2))
    s.empty('fire.1', (-1.9, 0.2, 2.2))

    # Belly aerials and the ventral sensor.
    s.prism([(-0.2, 0), (0.2, 0), (0.12, 0.3), (0.0, 0.3)], (0.25, -0.74, 2.6), (0, 0, 1), (0, -1, 0), 0.03, mat=1)
    s.lathe([(0.13, 0.05), (0.13, -0.05), (0.1, -0.12), (0.01, -0.16)], (0, -0.76, -0.9), 14, rot=(PI / 2, 0, 0), mat=13, smooth=50)
    return s


def paint(p):
    # Faded squadron colours go on before the plating, so seams and wear cut through them.
    x, y, z = p.P.T
    hull = p.mat == 0
    grey, gold = (116, 120, 121), (170, 124, 46)
    p.panels((0.42, 0.95), (1.1, 3.0))
    p.plate_tones(0.2, [(0.05, (146, 143, 118), 0.62, 0.0), (0.035, (150, 147, 142), 0.42, 0.9), (0.07, (158, 150, 132), 0.6, 0.0), (0.05, (134, 136, 134), 0.55, 0.0)])
    ax = abs(x)
    soft = p.fine * 0.03
    p.mix(hull * (y > 0.45) * (z < -2.0) * (ax < 0.42) * 0.92, (58, 60, 62), 0.8)       # anti-glare deck
    p.mix(hull * (ax > 6.55 + soft) * (ax < 7.05 + soft) * 0.88, gold)
    p.mix(hull * (ax > 6.3 + soft) * (ax < 6.44 + soft) * 0.88, grey)
    p.mix(hull * (ax < 0.4) * (y > 2.35) * (y < 2.75) * 0.88, gold)
    p.mix(hull * (ax < 0.4) * (y > 2.85) * 0.9, grey)
    p.mix(hull * (z > -7.4) * (z < -6.95 + soft) * (ax < 0.9) * 0.9, gold)
    p.mix(hull * (z > -1.35) * (z < -0.75) * (ax > 1.4) * (ax < 4.2) * (y < 0.5) * 0.7, grey)

    # Doors, vents, bays.
    up, aft, dn = (0, 1, 0), (0, 0, 1), (0, -1, 0)
    for s in (-1, 1):
        p.hatch((s * 1.9, 0.3, 0.6), up, (0, 0, -1), 0.7, 0.9, raised=0.003, tone=0.94)
        p.hatch((s * 3.5, 0.0, 1.4), up, (0, 0, -1), 0.5, 0.7, tone=1.04)
        p.louvres((s * 2.0, 0.25, 2.0), up, (0, 0, -1), 0.7, 0.4, 7)
        p.hatch((s * 1.0, -0.2, 3.4), (s, 0, 0), up, 0.6, 0.35)
        p.louvres((s * 1.3, 0.1, 5.0), (s, 0, 0), up, 0.9, 0.34, 6)
        p.hatch((s * 0.6, -0.72, 0.6), dn, (0, 0, -1), 0.5, 1.7, raised=0.004, tone=0.93)
        p.hatch((s * 5.6, 0.1, 1.5), up, (0, 0, -1), 0.5, 0.5)
        p.hatch((s * 0.7, 0.2, -5.45), (s, 0.5, 0), up, 0.44, 0.28)
    p.hatch((0, -0.7, -2.3), dn, (0, 0, -1), 0.6, 1.1, tone=0.92)
    p.bay((-2.9, 0.02, 0.3), up, (0, 0, -1), 0.62, 0.5, 4, 0.14, 0.07)
    p.bay((1.7, -0.3, 1.0), dn, (0, 0, -1), 0.8, 0.6, 9, 0.16, 0.08)
    p.bay((5.5, -0.2, 1.1), dn, (0, 0, -1), 0.5, 0.6, 12, 0.14, 0.06)
    # Long service trenches: along the flanks, ahead of the flaps, beside the fin.
    for s in (-1, 1):
        p.bay((s * 0.76, -0.16, -2.75), (s, -0.1, 0), up, 2.0, 0.26, 30 + s, 0.19, 0.07)
        p.bay((s * 1.26, -0.32, 2.6), (s, -0.35, 0), up, 2.6, 0.24, 40 + s, 0.19, 0.07)
        p.bay((s * 2.7, 0.0, 2.45), up, (0, 0, -1), 2.3, 0.2, 50 + s, 0.17, 0.06)
        p.bay((s * 5.9, 0.2, 2.35), up, (0, 0, -1), 1.7, 0.13, 60 + s, 0.15, 0.05)
        p.bay((s * 2.4, -0.2, 0.1), dn, (0, 0, -1), 1.3, 1.7, 70 + s, 0.3, 0.09)
        p.bay((s * 0.12, 1.25, 4.9), (s, 0, 0), up, 1.5, 0.22, 80 + s, 0.17, 0.05, depth=0.3)
    p.bay((0, -0.74, 3.6), dn, (0, 0, -1), 0.5, 2.6, 90, 0.25, 0.08)
    p.machinery((3,), 2)
    p.scatter(170, 5)

    # Markings.
    ink, white, red = (44, 45, 48), (206, 202, 190), (138, 52, 38)
    for s in (-1, 1):
        p.text((s * 0.12, 1.75, 5.3), (s, 0, 0), up, '27', 0.62, ink, depth=0.3)
        p.text((s * 1.05, 0.34, 4.4), (s, 0.7, 0), up, 'HV-0427', 0.2, ink)
        p.text((s * 0.86, 0.42, -2.1), (s, 0.5, 0), up, 'RESCUE', 0.14, red, wear=0.2)
        for k in range(7 if s < 0 else 0):
            p.rect((s * 0.9, 0.52, -1.5 + k * 0.13), (s, 0.8, 0), up, 0.05, 0.13, red, wear=0.36)
        p.text((s * 5.9, 0.15, 1.7), up, (0, 0, -1), '27', 0.8, grey, wear=0.42)
    p.rect((3.6, 0, -0.1), up, (0, 0, -1), 1.0, 0.03, red, wear=0.4)
    p.rect((-3.6, 0, -0.1), up, (0, 0, -1), 1.0, 0.03, red, wear=0.4)

    # History.
    p.fade(0.13)
    p.streaks(0.75)
    for s in (-1, 1):
        for k in range(6):
            p.soot((s * 0.78, 0.2, -4.17 + k * 0.27), (s * 0.05, 0.05, 1), 2.6, 0.12, 0.34, 0.5)
        p.soot((s * 4.5, 0.1, -3.6), (0, 0, 1), 2.4, 0.4, 0.55, 0.75)
        p.soot((s * 0.72, 0, 5.7), (0, 0, 1), 1.4, 0.95, 1.1, 0.7)
        p.soot((s * 2.0, 0.2, 2.1), (0, 0, 1), 1.5, 0.35, 0.45, 0.5)
    p.soot((0, -0.8, -1.7), (0, 0.02, 1), 3.4, 0.5, 0.7, 0.7)
    p.grime(1.05)
    p.chips(0.85)
    p.heat_tint((5,))
    scr = p.mat == 9
    lines = (np_frac(p.t * 38) < 0.5) * (p.fine > 0.42)
    p.emit[scr] = (0.05, 0.42, 0.5)
    p.emit *= (0.25 + 1.2 * lines)[:, None]
    p.cockpit_light((0, 0.62, -0.75), (0.22, 0.62, 0.72), 0.8, 0.9)
    p.cockpit_light((0, 1.3, 0.1), (0.9, 0.82, 0.7), 0.9, 0.4)


def np_frac(a):
    return a % 1


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    size = int(args[0]) if args else 1024
    export.reset()
    export.finish_ship(build(), paint, size=size, samples=24 if size > 1024 else 8)
