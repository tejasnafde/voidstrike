"""
Helios Vanguard interceptor, 13 m. A joined-wing racer: low front wings sweep
back, high rear wings sweep forward from the fin, and they meet at the tips. One
oversized exhaust, a needle nose, and two long guns hung under the front wings.
The nose foreplanes fold back in boost.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vslib import kit, style  # noqa: E402
from vslib.geo import PI, Loft, Ship  # noqa: E402
from vslib.kit import both  # noqa: E402
from vslib.style import DOWN, FWD, GOLD, GREY, INK, RED, UP, band  # noqa: E402

NAME = 'helios-interceptor'
ENGINE = (0, 0.02, 6.35)


def build():
    s = Ship(NAME, 23)
    keys = [
        (-6.3, 0.08, 0.07, 0.08, -0.14, 2, 2), (-5.6, 0.23, 0.19, 0.23, -0.12, 2, 2), (-4.2, 0.42, 0.38, 0.42, -0.05, 2.2, 2.2),
        (-2.6, 0.56, 0.52, 0.54, 0, 2.2, 2.5), (-0.6, 0.72, 0.60, 0.62, 0, 2.3, 2.8), (1.5, 0.84, 0.72, 0.70, 0, 2.2, 2.6),
        (3.4, 0.90, 0.84, 0.82, 0, 2.1, 2.2), (4.9, 0.86, 0.84, 0.84, 0.02, 2, 2)]
    f = Loft(s, keys, 24, 28, cuts=[(-3.05, -0.5, *both(1, 52, 128), 0.85), (2.1, 3.7, *both(1, 18, 48), 0.2), (0.6, 2.4, *both(-1, -52, -24), 0.18)])
    f.build()
    s.lathe([(0.008, -0.2), (0.04, -0.17), (0.075, -0.06), (0.08, 0.02)], (0, -0.14, -6.32), 12, mat=3, smooth=60)
    s.tube([(0, -0.14, -6.4), (0, -0.14, -7.0)], (0.018, 0.006), 6, mat=2)
    f.patch(-5.45, -5.3, -PI / 2, 1.5 * PI - 1e-3, lift=0.015, nz=2, na=21, mat=4)
    f.patch(4.2, 4.6, -PI / 2, 1.5 * PI - 1e-3, lift=0.03, nz=2, na=25, mat=4)
    for x in (-1, 1):
        f.patch(-2.95, -0.4, *both(x, 12, 48), lift=0.03, nz=5, na=4)
        f.patch(-4.9, -3.2, *both(x, 24, 78), lift=0.022, nz=4, na=4)
        f.patch(-2.4, 0.3, *both(x, -78, -42), lift=0.03, nz=5, na=3)
        f.patch(3.75, 4.15, *both(x, 10, 74), lift=0.03, nz=2, na=5, mat=1)
        # Shoulder intakes.
        kit.scoop(s, [(-0.75, 0.24, 0.27, 0.16), (-0.62, 0.28, 0.31, 0.16), (0.6, 0.33, 0.35, 0.14), (2.2, 0.28, 0.30, 0.1), (3.3, 0.1, 0.16, 0.05)],
                  [(-0.72, 0.205, 0.235, 0.16), (-0.1, 0.21, 0.23, 0.16), (0.0, 0.21, 0.23, 0.16)], n=3.2, segs=16, cx=x * 0.93)
        s.box((x * 0.68, 0.16, -0.5), (0.04, 0.56, 0.8), bevel=0, mat=2)
        for y in (0.06, 0.24):
            s.box((x * 0.93, y, -0.42), (0.4, 0.015, 0.4), bevel=0, mat=2)
    for q, a, d in ((2.9, 33, 0.19), ):
        o, u, v, n = f.frame(q, both(1, a, a)[0])
        kit.clutter(s, o - n * d, u, v, n, 1.5, 0.42, 14, 7, 0.13, pipes=5)
    o, u, v, n = f.frame(1.5, both(-1, -38, -38)[0])
    kit.clutter(s, o - n * 0.17, u, v, n, 1.7, 0.36, 12, 9, 0.12, pipes=5)

    kit.cockpit(s, 0, 0.43, -1.6, 0.86, 0.84)
    sp = [(-0.55, 0.47, 0.46, 0.1, 0.44, 2, 2), (1.0, 0.34, 0.42, 0.1, 0.52, 2.3, 2), (2.6, 0.22, 0.34, 0.1, 0.62, 2.4, 2), (4.6, 0.12, 0.2, 0.1, 0.7, 2.4, 2)]
    b = Loft(s, sp, 8, 14)
    b.build()
    b.patch(-0.35, 0.0, *both(1, 12, 168), lift=0.02, nz=2, na=9, mat=4)
    b.patch(0.2, 0.95, *both(1, 30, 150), lift=0.022, nz=3, na=6)
    s.tube([b.at(0.1, 0.3, 0.03), b.at(1.2, 0.28, 0.035), b.at(2.8, 0.25, 0.03), b.at(4.0, 0.2, 0.02)], 0.026, 6, mat=10)

    kit.engine(s, 'engine.0', ENGINE, 0.78, 1.7, petals=24)

    # Fin, rear wings from its top, front wings, tip pods.
    s.wing([(0, 0.6, 2.0, 3.7, 0.26), (0, 1.5, 3.0, 2.9, 0.22), (0, 2.42, 3.95, 2.15, 0.17)], n=8)
    s.lathe([(0.01, -0.5), (0.07, -0.3), (0.1, 0.1), (0.1, 1.4), (0.06, 1.9), (0.01, 1.92)], (0, 2.44, 4.2), 10, mat=1, smooth=50)
    s.wing([(0, -0.65, 3.2, 2.2, 0.16), (0, -1.5, 4.6, 1.1, 0.08)], n=7)
    for i, x in enumerate((-1, 1)):
        s.wing([(x * 0.05, 2.36, 4.1, 1.8, 0.17), (x * 1.6, 1.68, 3.05, 1.6, 0.15), (x * 3.4, 0.86, 1.75, 1.35, 0.13), (x * 5.0, 0.1, 0.6, 1.2, 0.12)], n=7)
        s.wing([(x * 0.45, -0.34, -2.5, 3.3, 0.28), (x * 1.8, -0.28, -1.65, 2.75, 0.23), (x * 3.2, -0.2, -0.75, 2.2, 0.19), (x * 5.0, -0.05, 0.4, 1.4, 0.13)], n=8)
        s.lathe([(0.01, -0.9), (0.06, -0.7), (0.13, -0.2), (0.14, 0.9), (0.12, 1.7), (0.07, 1.95), (0.05, 1.85), (0.01, 1.85)], (x * 5.05, 0.03, 0.6), 12, mat=0, smooth=45, fix=False)
        s.prism([(-0.9, 0), (0.9, 0), (0.75, 0.15), (-0.5, 0.2)], (x * 2.35, -0.13, -0.1), (0, 0, 1), (0, 1, 0), 0.025, mat=1)
        kit.missile(s, (x * 1.75, -0.66, -0.2), 1.9, 0.1)
        kit.gun_pod(s, x * 3.2, -0.42, -2.1, 1.5, 0.2, 0.2, 40 + i)
        kit.cannon(s, (x * 3.2, -0.4, -6.0), -1.9, 0.068, 0.55)
        s.empty(f'muzzle.{i}', (x * 3.2, -0.4, -6.0))
        kit.lamp(s, 'light.' + 'LR'[i], (x * 5.2, 0.03, 0.4), '#ff2a1a' if x < 0 else '#25ff6a', size=0.05)
        s.node('canard.' + 'LR'[i], (x * 0.36, -0.05, -4.35), boost_turn=(0.0, -x * 0.6, 0.0))
        s.wing([(x * 0.34, -0.06, -4.9, 1.0, 0.07), (x * 1.4, 0.03, -4.15, 0.5, 0.035)], n=6, mat=0)
        s.node('body')
    kit.lamp(s, 'light.fin', (0, 2.57, 4.3), '#ffffff', 1.2, 0.0, 0.045)
    kit.lamp(s, 'light.belly', (0, -0.66, 0.4), '#ff3020', 1.3, 0.5, 0.045)
    s.empty('fire.0', (0.5, 0.65, 2.6))
    s.empty('fire.1', (-0.7, -0.3, 1.6))
    return s


def paint(p, ship):
    x, y, z = p.P.T
    ax, hull, soft = abs(x), p.mat == 0, p.fine * 0.03
    style.helios_plates(p, (0.34, 0.8), (1.0, 2.8))
    p.mix(hull * band(z, -5.2, -2.9) * band(ax, -1, 0.3) * (y > 0.12) * 0.92, (58, 60, 62), 0.8)
    outer = hull * (ax > 1.2)
    p.mix(outer * band(ax + soft, 4.05, 4.5) * 0.9, GOLD)
    p.mix(outer * band(ax + soft, 3.85, 3.96) * 0.9, GREY)
    p.mix(hull * (ax < 0.3) * band(y + soft, 1.9, 2.2) * (z > 2.5) * 0.9, GOLD)
    p.mix(outer * (y > 0.6) * band(ax, 1.3, 2.3) * 0.55, GREY)
    bays, hatches, vents = [((0, -0.6, 1.9), DOWN, 0.5, 1.6)], [((0, -0.55, -1.6), DOWN, 0.5, 1.3), ((0, -0.7, 3.4), DOWN, 0.5, 0.6)], []
    for s in (-1, 1):
        bays += [((s * 0.55, -0.2, -3.4), (s, -0.3, 0), 1.5, 0.2), ((s * 1.6, -0.18, 0.55), UP, 1.7, 0.16), ((s * 2.4, -0.3, -0.2), DOWN, 0.9, 1.0),
                 ((s * 0.12, 1.2, 4.2), (s, 0, 0), 1.7, 0.2), ((s * 2.4, 1.3, 3.2), UP, 1.4, 0.12)]
        hatches += [((s * 1.3, -0.16, -0.7), UP, 0.5, 0.8), ((s * 4.2, 0.0, 0.7), UP, 0.4, 0.4), ((s * 0.3, 0.1, -4.6), (s, 0.8, 0), 0.4, 0.24), ((s * 0.85, -0.2, 3.2), (s, -0.2, 0), 0.6, 0.3)]
        vents += [((s * 0.9, 0.1, 3.95), (s, 0.1, 0), 0.3, 0.5), ((s * 2.8, -0.1, 0.4), UP, 0.5, 0.3)]
    style.details(p, bays, hatches, vents, 130, 3)
    for s in (-1, 1):
        p.text((s * 0.12, 1.65, 4.6), (s, 0, 0), UP, '09', 0.5, INK, depth=0.3)
        p.text((s * 0.6, 0.3, -2.6), (s, 0.5, 0), UP, 'RESCUE', 0.12, RED, wear=0.2)
        p.text((s * 0.85, 0.3, 2.0) if s < 0 else (0.86, -0.3, 2.6), (s, 0.3 * -s, 0), UP, 'HV-1109', 0.17, INK)
        p.text((s * 3.0, -0.1, 0.0), UP, FWD, '09', 0.6, GREY, wear=0.42)
        p.rect((s * 2.6, 0, -1.0), UP, FWD, 1.0, 0.03, RED, wear=0.4)
    for k in range(4):
        p.rect((-0.62, 0.42, -1.7 + k * 0.12), (-1, 0.8, 0), UP, 0.05, 0.12, RED, wear=0.33)
    style.history(p, [(-3.2, -0.4, -2.2), (3.2, -0.4, -2.2)], [(0, 0, 4.4, 0.8)], [(0.9, 0.1, 4.0), (-0.9, 0.1, 4.0), (0.6, 0.4, 3.0)])
    style.cockpit_glow(p, ship.cockpits, (0.22, 0.62, 0.72))


if __name__ == '__main__':
    style.main(NAME, build, paint)
