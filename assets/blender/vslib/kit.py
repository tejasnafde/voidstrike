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
    ship.lathe([(0.14, 0.03), (0.17, 0.12), (0.185, 0.3), (0.225, 0.44), (0.17, 0.53), (0.075, 0.57), (0.065, 0.64)], (x, y, z + 0.08), 10,
               squash=0.62, rot=(-PI / 2 - lean, 0, 0), mat=suit, dens=1.5, smooth=60, fix=False)
    b((0, 0.33, -0.06), (0.26, 0.3, 0.09), (-lean, 0, 0), 3, 0.02)
    for s in (-1, 1):
        ship.tube([(x + s * 0.17, y + 0.49, z + 0.07), (x + s * 0.27, y + 0.4, z + 0.04), (x + s * 0.3, y + 0.16, z - 0.1), (x + s * 0.17, y + 0.12, z - 0.42)], (0.07, 0.078, 0.058, 0.045), 7, mat=suit, dens=1.5)
        b((s * 0.16, 0.12, -0.45), (0.09, 0.09, 0.1), m=6)
        ship.tube([(x + s * 0.11, y + 0.02, z - 0.02), (x + s * 0.13, y + 0.1, z - 0.5), (x + s * 0.13, y - 0.25, z - 0.8)], (0.09, 0.075, 0.055), 7, mat=suit, dens=1.5)
        ship.tube([(x + s * 0.09, y + 0.56, z - 0.02), (x + s * 0.07, y + 0.3, z - 0.085)], 0.018, 5, mat=6, dens=1.5)
    b((0, 0.44, -0.075), (0.17, 0.12, 0.07), (-lean, 0, 0), 3)          # chest unit with its readout
    b((0, 0.45, -0.115), (0.09, 0.05, 0.02), (-lean, 0, 0), 9)
    # Helmet. (across, up) are degrees from straight ahead; k swells the shell a little.
    ship.keeping = True
    h = np.array([x, y + 0.735, z + 0.06])

    def shell(across, up, k, m, smooth=60):
        u, v = np.radians(across), np.radians(up)
        p = np.zeros((len(v), len(u), 3))
        jaw = np.where(v < 0, 1 + 0.16 * np.sin(v), 1)[:, None]        # narrower towards the jaw
        p[..., 0] = 0.142 * k * jaw * np.sin(u)[None] * np.cos(v)[:, None]
        p[..., 1] = 0.165 * k * np.sin(v)[:, None]
        p[..., 2] = -0.172 * k * np.cos(u)[None] * np.cos(v)[:, None]
        pc = np.stack(np.broadcast_arrays(u[None] * 0.16 + 3, v[:, None] * 0.16 + 3), -1)
        ship.grid((p + h)[::-1], pc[::-1], mat=m, dens=2.4, smooth=smooth, fix=False)
    shell(np.linspace(-180, 180, 17), np.array([-52, -30, -5, 20, 45, 68, 89]), 1.0, 8)
    shell(np.linspace(-76, 76, 9), np.array([-27, -10, 8, 24]), 1.07, 15)                   # visor, proud of the shell
    shell(np.linspace(-84, 84, 9), np.array([22, 25, 34, 40]), 1.105, 16)                   # its hood
    shell(np.linspace(-84, 84, 9), np.array([-33, -26]), 1.09, 6)                           # rubber seal below it
    ship.lathe([(0.125, 0.0), (0.135, 0.02), (0.135, 0.05), (0.11, 0.06)], h + [0, -0.185, 0.0], 12, rot=(-PI / 2, 0, 0), mat=2, dens=1.5, fix=False)
    for s in (-1, 1):                    # ear pieces
        ship.lathe([(0.052, 0.0), (0.052, 0.022), (0.036, 0.034), (0.004, 0.034)], h + [s * 0.132, -0.02, 0.03], 8, rot=(0, s * PI / 2, 0), mat=3, dens=2, fix=False)
    # Oxygen mask and its hose.
    ship.lathe([(0.004, -0.085), (0.034, -0.085), (0.044, -0.05), (0.062, 0.02)], h + [0, -0.105, -0.115], 8, squash=0.85, rot=(-0.25, 0, 0), mat=6, dens=2, fix=False)
    ship.keeping = False
    ship.tube([(x, y + 0.61, z - 0.12), (x + 0.06, y + 0.5, z - 0.16), (x + 0.15, y + 0.36, z - 0.12), (x + 0.2, y + 0.2, z + 0.0)], 0.022, 6, mat=6, dens=1.5)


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
    # Gunsight: a low projector and the tilted glass above it.
    ship.box((x, y + 0.235, z - 0.06), (0.12, 0.035, 0.16), bevel=0, mat=3, dens=1.5)
    ship.box((x, y + 0.3, z - 0.04), (0.13, 0.11, 0.008), (-0.6, 0, 0), bevel=0, mat=9, dens=3)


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


def cockpit(ship, x, y, z, w=1.0, h=1.0, n=2.0, segs=16, top_bar=True, mat=1, aft=True, bar=0.055, suit=7):
    """
    Seat, pilot, panel and framed canopy. (x, y, z) is the middle of the sill; the
    hull below needs a cut from z - 1.45 to z + 1.1, about 0.42 * w each way.
    n below 2 gives flat panes. Paint adds the instrument light with style.cockpit_glow.
    """
    ck = [(-2.15, 0.26, 0.05), (-1.55, 0.43, 0.34), (-0.7, 0.49, 0.62), (0.3, 0.54, 0.66), (1.05, 0.55, 0.58), (1.35, 0.55, 0.54)]
    keys = [(z + a, b * w, c * h, 0.12, y, n, 2, x) for a, b, c in ck]
    f = canopy(ship, keys, [z + q for q in (-1.42, -0.55, 0.35, 1.02)], rails=(0.03, 0.62), top_bar=top_bar, segs=segs, mat=mat, bar=bar)
    pilot(ship, (x, y - 0.44, z + 0.2), suit=suit)
    dash(ship, (x, y - 0.08, z - 0.95), 0.66 * w)
    if aft:
        ship.box((x, y - 0.24, z + 0.85), (0.8 * w, 0.6, 0.5), bevel=0, mat=3)
        clutter(ship, (x, y + 0.06, z + 0.85), (0, 0, 1), (1, 0, 0), (0, 1, 0), 0.5, 0.7 * w, 7, 3, 0.18 * h, pipes=2)
    ship.cockpits = getattr(ship, 'cockpits', []) + [(x, y, z)]
    return f


def both(side, a, b):
    """Angles a..b on the starboard side (side 1) or mirrored to port (side -1), sorted, in radians from degrees."""
    a, b = math.radians(a), math.radians(b)
    return (a, b) if side > 0 else tuple(sorted((PI - a, PI - b)))


def gun_pod(ship, x, y, z0, z1, hw=0.3, hh=0.34, seed=1, n=3, bay=True, collar=4, segs=14):
    """Housing behind a gun: collar, top and belly plates, an open loading bay on the outer flank."""
    L = z1 - z0
    k = [(z0, hw * 0.55, hh * 0.55, hh * 0.6, y, n, n, x), (z0 + L * 0.08, hw * 0.86, hh * 0.84, hh * 0.9, y, n, n, x), (z0 + L * 0.32, hw, hh, hh * 1.2, y, n, n, x),
         (z0 + L * 0.68, hw, hh * 0.95, hh * 1.2, y, n, n, x), (z1 - L * 0.05, hw * 0.45, hh * 0.45, hh * 0.6, y - 0.05, n, n, x), (z1, hw * 0.2, hh * 0.2, hh * 0.25, y - 0.06, 2, 2, x)]
    side = 1 if x > 0 else -1
    a = both(side, 20, 64)
    cz = (z0 + L * 0.16, z0 + L * 0.38)
    p = Loft(ship, k, 8, segs, cuts=[(*cz, *a, hw * 0.35)] if bay else [])
    p.build()
    p.patch(z0 + L * 0.075, z0 + L * 0.125, -PI / 2, 1.5 * PI - 1e-3, lift=0.02, nz=2, na=segs + 1, mat=collar)
    p.patch(z0 + L * 0.42, z0 + L * 0.72, *both(1, 35, 145), lift=0.03, nz=3, na=5)
    p.patch(z0 + L * 0.2, z0 + L * 0.66, math.radians(215), math.radians(325), lift=0.03, nz=3, na=5, mat=1)
    if bay:
        o, u, v, nn = p.frame(sum(cz) / 2, sum(a) / 2)
        clutter(ship, o - nn * hw * 0.32, u, v, nn, (cz[1] - cz[0]) * 0.92, hw * 0.8, 8, seed, hw * 0.24, pipes=3)
    ship.lathe([(hw * 0.4, z0 - 0.25), (hw * 0.52, z0 - 0.22), (hw * 0.56, z0 + L * 0.06)], (x, y, 0), 12, mat=11, fix=False)
    return p


def turret(ship, c, r=0.6, barrels=2, length=1.7, pitch=0.12, flip=1, yaw=0.0):
    """Remote twin-gun turret on a ring; flip -1 hangs it under the hull."""
    x, y, z = c
    R = (PI / 2 * flip, 0, 0)
    ship.lathe([(r * 1.15, 0.12 if flip > 0 else 0.12), (r * 1.15, -0.05), (r, -0.1), (r, -0.16)], c, 18, rot=R, mat=11)
    prof = [(r * 0.96, 0.1), (r * 0.94, -r * 0.35), (r * 0.7, -r * 0.72), (r * 0.3, -r * 0.88), (0.01, -r * 0.9)]
    ship.lathe(prof, c, 14, rot=R, mat=0, smooth=30)
    ship.box((x, y + flip * r * 0.42, z - r * 0.5), (r * 1.0, r * 0.5, r * 0.9), (pitch * flip, 0, 0), bevel=0.03, mat=1)
    for k in range(barrels):
        o = (k - (barrels - 1) / 2) * r * 0.62
        q = np.array([x + o, y + flip * r * 0.45, z - r * 0.8])
        d = np.array([0, math.sin(pitch) * flip, -math.cos(pitch)])
        ship.tube([q, q + d * length * 0.45, q + d * length * 0.46, q + d * length], (0.075, 0.075, 0.045, 0.04), 8, mat=11)
        ship.tube([q + d * length * 0.9, q + d * length * 1.02], 0.06, 8, mat=11)
    ship.box((x + r * 0.7, y + flip * r * 0.5, z + r * 0.1), (0.14, 0.2, 0.3), bevel=0.02, mat=3)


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
    """Equipment on a patch: origin o, axes u (along) and v, normal n. count is the most small parts it may use."""
    import random
    rng = random.Random(seed)
    o, u, v, n = (np.asarray(q, dtype=float) for q in (o, u, v, n))
    # Euler for a frame whose columns are v (x), n (y), u (z): decompose Rz Ry Rx.
    m = np.stack([np.cross(n, u), n, u], axis=1)
    ry = math.asin(max(-1, min(1, -m[2, 0])))
    rx = math.atan2(m[2, 1], m[2, 2])
    rz = math.atan2(m[1, 0], m[0, 0])
    assert np.allclose(rot_matrix((rx, ry, rz)), m, atol=1e-3), m
    rot = (rx, ry, rz)
    at = lambda p, q, r: o + u * p + v * q + n * r
    # One machine after another along the bay, a frame between them, two service pipes past them all.
    units = max(1, min(5, round(w / max(0.26, h * 0.95)), count // 2))
    L, lane, wide = w * 0.96 / units, h * 0.12, h * 0.56
    first = rng.randrange(3)
    for k in range(units):
        c = -w * 0.48 + L * (k + 0.5)
        if k:
            ship.box(at(c - L / 2, 0, height * 0.42), (h * 0.92, height * 0.84, 0.035), rot, bevel=0, mat=1, dens=0.8)
        long = L * 0.76
        kind = (first + k) % 3
        if kind == 0:               # a tank between two straps
            r = min(wide * 0.5, height * 0.62)
            ship.lathe([(r * 0.5, -long / 2), (r, -long * 0.38), (r, long * 0.38), (r * 0.5, long / 2)], at(c, lane, r * 0.95), 8, rot=rot, mat=2 if k % 2 else 8, dens=0.9, smooth=50, fix=False, cap=(True, True))
            for e in (-0.24, 0.24):
                ship.box(at(c + long * e, lane, r * 0.95), (r * 2.12, r * 2.12, 0.03), rot, bevel=0, mat=11, dens=0.7)
        elif kind == 1:             # a finned cooler
            ship.box(at(c, lane, height * 0.3), (wide, height * 0.6, long), rot, bevel=0, mat=11, dens=0.9)
            for e in range(4):
                ship.box(at(c + long * (e - 1.5) * 0.23, lane, height * 0.52), (wide * 0.9, height * 0.8, long * 0.09), rot, bevel=0, mat=2, dens=0.8)
        else:                       # an electronics box with a cover and a plug
            ship.box(at(c - long * 0.08, lane, height * 0.38), (wide, height * 0.76, long * 0.72), rot, bevel=0, mat=mats[3 % len(mats)], dens=1.0)
            ship.box(at(c - long * 0.08, lane, height * 0.8), (wide * 0.7, height * 0.12, long * 0.5), rot, bevel=0, mat=3, dens=1.0)
            ship.box(at(c + long * 0.4, lane, height * 0.28), (wide * 0.4, height * 0.5, long * 0.2), rot, bevel=0, mat=10, dens=0.8)
    for k in range(min(pipes, 2)):
        r = max(0.014, min(0.026, h * 0.05))
        q = -h * (0.42 - 0.13 * k)
        t = height * (0.62 + 0.2 * k)
        ship.tube([at(-w * 0.48, q, 0), at(-w * 0.44, q, t), at(w * 0.44, q, t), at(w * 0.48, q, 0)], r, 6, mat=(10, 2)[k], dens=0.8)


def lamp(ship, name, pos, color, blink=0.0, phase=0.0, size=0.05):
    parent = ship.nodes[ship._node][0]
    ship.empty(name, pos, color=color, blink=float(blink), phase=float(phase), size=float(size), parent='' if parent == 'body' else parent)


__all__ = [n for n in dir() if not n.startswith('_')]
_ = (interp, unit)
