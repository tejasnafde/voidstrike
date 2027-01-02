"""ICEFALL: a comet that breaks apart as it nears its sun. The sun is -X and a little up; the tail goes to +X."""
from noise import smin
from vsloc import *  # noqa: F403

SUN = unit(np.array([-1.0, 0.10, 0.16]))
LIGHT = (1.0, 0.40, 0.16)


def ice_mat(name='ice'):
    """Dark crust outside, old blue-grey ice in the breaks, red light soaking through thin edges (attribute thin)."""
    m = Mat(name)
    fresh = m.attr('fresh')
    a = m.noise(600, 7, 0.6)
    crust = m.ramp(a, (0.34, (0.016, 0.014, 0.016)), (0.55, (0.055, 0.046, 0.044)), (0.7, (0.13, 0.11, 0.10)))
    band = m.noise(120, 5, stretch=(0.3, 0.3, 1.6))
    ice = m.ramp(band, (0.34, (0.17, 0.21, 0.26)), (0.5, (0.40, 0.46, 0.52)), (0.66, (0.74, 0.77, 0.80)))
    w = m.math('MULTIPLY', fresh, m.ramp(m.noise(260, 6), (0.3, 0.35), (0.5, 1.0)), clamp=True)
    col = m.mix(w, crust, ice)
    veins = m.ramp(m.cells(210).outputs[0], (0.0, 1.0), (0.06, 0.25), (0.25, 0.0))
    thin = m.attr('thin')
    e = m.math('MULTIPLY', thin, m.math('ADD', 0.35, m.math('ADD', m.math('MULTIPLY', veins, 0.25), m.math('MULTIPLY', band, 0.5))))
    h = m.math('ADD', m.noise(90, 7, 0.62), m.math('MULTIPLY', m.cells(75, 'F1').outputs[0], 0.35))
    return m.surface(Base_Color=col, Roughness=m.mix(w, (0.9, 0.9, 0.9), (0.22, 0.22, 0.22)), Normal=m.bump(h, 26, 0.85),
                     Emission_Color=m.mix(m.math('MULTIPLY', thin, 0.8, clamp=True), (1.0, 0.12, 0.035), (1.0, 0.56, 0.32)), Emission_Strength=m.math('MULTIPLY', e, 0.62))


def fragment(name, c, r, seed, mat, cell, cuts=5, tunnel=None, squash=(1, 1, 1)):
    """A broken piece: a lump cut by a few flat breaks. Breaks are fresh ice."""
    g = np.random.default_rng(seed)
    N = unit(g.normal(size=(cuts, 3)))
    D = g.uniform(0.42, 0.80, cuts) * r
    c = np.array(c, float)
    sq = np.array(squash, float)
    def parts(p):
        q = (p - c) / sq
        lump = np.linalg.norm(q, axis=-1) - r * (1 + 0.24 * fbm(q / (r * 0.8), 3, seed) + 0.07 * fbm(q / (r * 0.2), 4, seed + 5))
        w = fbm(p / 420, 4, seed + 9) * 110 + (worley(p / 330.0, seed + 2)[2] - 0.5) * 150 + fbm(p / 900, 3, seed + 31) * 260
        cut = np.max(q @ N.T - D, axis=-1) + w
        return lump, cut
    def f(p):
        a, b = parts(p)
        d = np.maximum(a, b)
        if tunnel is not None:
            d = np.maximum(d, -tunnel(p))
        return d
    e = r * 1.35 * sq
    v, F = surface_nets(f, c - e, c + e, cell)
    a, b = parts(v)
    fresh = smooth(-40, 30, b - a)
    ahead = f(v + SUN * r * 0.16)   # is the sunny side close behind this point
    near = f(v + SUN * r * 0.05)
    thin = np.clip(0.75 * smooth(-r * 0.10, r * 0.03, ahead) + 0.5 * smooth(-r * 0.03, r * 0.015, near), 0, 1) * (0.15 + fresh)
    return mesh(name, v, F, mat, True, {'fresh': fresh, 'thin': thin * 1.5})


def crumbs(mat, center, ext, n, seed, lo=8, hi=170, clear=()):
    r = np.random.default_rng(seed)
    for i in range(n):
        p = r.normal(size=3) * ext + center
        s = lo + (hi - lo) * r.random() ** 5
        if any(np.linalg.norm(p - np.array(q)) < d + s for q, d in clear):
            continue
        o = hull('crumb', p, s, mat, seed * 977 + i, 20, (0.7, 0.85, 1.15))
        k = len(o.data.vertices)
        o.data.attributes.new('fresh', 'FLOAT', 'POINT').data.foreach_set('value', np.full(k, float(r.random() < 0.6), np.float32))
        o.data.attributes.new('thin', 'FLOAT', 'POINT').data.foreach_set('value', np.full(k, r.random() ** 2 * 1.3, np.float32))


def rig(power=1.0):
    setup((0.005, 0.0055, 0.011), tuple(SUN), (0.10, 0.022, 0.008), 5.0)
    sun(SUN, LIGHT, 9.0 * power, 0.35)
    sun((0.75, -0.45, 0.55), (0.42, 0.62, 1.0), 1.7 * power, 0.5)   # cold light from the tail and the sky behind us


NUCLEI = [  # the comet in three pieces: two that shelter the berths and the heart of it behind
    ('left', (-1500, -3900, -250), 1750, 11, (1.0, 1.0, 0.85)),
    ('right', (-1500, 3900, -250), 1750, 29, (1.0, 1.0, 0.85)),
    ('main', (-6400, 300, -700), 3100, 5, (0.9, 1.25, 0.9)),
]


def chasm(p):
    """The split in the main piece that lets the sun through."""
    y = p[..., 1] - 300 - 0.42 * (p[..., 2] + 700) + fbm(p / 1300, 4, 77) * 380
    return np.abs(y) - (150 + 0.12 * np.abs(p[..., 2] + 700))


def wow():
    rig()
    m = ice_mat()
    fragment('left', NUCLEI[0][1], 1750, 47, m, 22, 11, squash=(1.05, 1, 0.95))
    fragment('right', NUCLEI[1][1], 1750, 29, m, 28, 11, squash=(1, 1, 0.85))
    fragment('main', NUCLEI[2][1], 3100, 5, m, 38, 12, chasm, (0.9, 1.25, 0.9))
    crumbs(m, np.array((-1500, 0, 0)), np.array((1900, 1500, 800)), 260, 3, clear=[((900, -3600, 100), 900), ((2350, -3300, 560), 750)])
    crumbs(m, np.array((-3800, 0, -200)), np.array((1200, 3600, 1300)), 220, 4, hi=340, clear=[((900, -3600, 100), 900)])
    ship('helios-capital', (1150, -2500, 190), (0.5, 1, 0.02), power=1.3)
    ship('umbra-capital', (900, 3700, 60), (-0.2, -1, 0))
    for q in ((2868, -3215, 428), (2835, -3180, 417), (2880, -3160, 436)):
        ship('helios-bomber' if q[0] == 2868 else 'helios-fighter', q, (-1, 0.62, -0.06), flame_len=14)
    area((2300, -3600, 900), (1150, -2500, 190), (0.65, 0.78, 1.0), 2.2e7, 300)
    return dict(cam_pos=(3050, -3350, 420), look=(-1, 0.335, 0.045), fov=60, far=90000)


def clear_ice():
    """Old clear ice: steel blue and wet, with frost lines; light from outside glows where it is thin."""
    m = Mat('clear')
    thin = m.attr('thin')
    deep = m.noise(150, 6, 0.55)
    layer = m.noise(26, 4, stretch=(1.0, 0.25, 1.0), distort=0.6)
    col = m.ramp(deep, (0.34, (0.030, 0.050, 0.075)), (0.5, (0.105, 0.155, 0.20)), (0.66, (0.34, 0.41, 0.47)))
    frost = m.ramp(m.cells(48).outputs[0], (0.0, 1.0), (0.02, 0.25), (0.06, 0.0))
    col = m.mix(m.math('MULTIPLY', frost, 0.14), col, (0.62, 0.68, 0.72))
    col = m.mix(m.ramp(layer, (0.55, 0.0), (0.68, 0.5)), col, (0.55, 0.60, 0.64))
    h = m.math('ADD', m.math('MULTIPLY', m.noise(16, 6, 0.6), 0.6), m.math('MULTIPLY', frost, -0.2))
    e = m.math('MULTIPLY', thin, m.math('ADD', 0.4, m.math('MULTIPLY', frost, 0.25)))
    return m.surface(Base_Color=col, Roughness=m.ramp(layer, (0.4, 0.07), (0.7, 0.34)), Specular_IOR_Level=0.75, Normal=m.bump(h, 3.2, 0.7),
                     Emission_Color=m.mix(m.math('MULTIPLY', thin, 0.7, clamp=True), (1.0, 0.16, 0.05), (1.0, 0.60, 0.34)), Emission_Strength=m.math('MULTIPLY', e, 0.9))


def play():
    """Inside the long tunnel of the main piece, 340 m wide, as the next gate closes."""
    setup((0.010, 0.014, 0.022))
    m = clear_ice()
    n = 1700
    y = np.linspace(-500, 4200, n)
    path = np.stack([150 * np.sin(y / 700.0) * smooth(0, 1500, y), y, 110 * np.sin(y / 950.0 + 0.4)], -1)
    t = unit(np.gradient(path, axis=0))
    s, u = frame(t)
    seg = 620
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    rad = s[:, None] * np.cos(a)[None, :, None] + u[:, None] * np.sin(a)[None, :, None]
    P = path[:, None] + rad * 185
    # Melt cups: smooth bowls with sharp lips, as warm gas leaves them in ice.
    w = P + np.stack([fbm(P / 130, 3, k) for k in (51, 52, 53)], -1) * 60
    f1, f2, c = worley(w * np.array([1, 0.62, 1]) / 105.0, 4)
    g1, g2, _ = worley(w * np.array([1, 0.62, 1]) / 38.0, 6)
    lip = smooth(0.45, 0.0, f2 - f1)
    r = 176 + 34 * (1 - f1 ** 2) + 7 * (1 - g1 ** 2) + 46 * fbm(P / 330, 3, 2)
    hoop = np.exp(-((np.mod(y / 300.0, 1) - 0.5) / 0.055) ** 2)[:, None] * 22   # hard bands that melt slower
    P = path[:, None] + rad * (r - hoop)[..., None]
    warm = smooth(0.25, 0.75, fbm(P / 230, 4, 15) * 1.3 + 0.45 * -rad[..., 0] + 0.2 * rad[..., 2])
    thin = (warm * 0.85 + 0.14 * lip * smooth(600, 3000, y)[:, None]) * (0.35 + 0.9 * smooth(0, 3000, y))[:, None]
    grid('bore', P, m, True, {'thin': thin}, wrap_v=True)
    # Gates: blades of ice that slide in from the wall, with red warning light in their roots.
    for gy, shut, seed in ((560, 0.40, 1), (1500, 0.55, 2), (2600, 0.25, 3)):
        k = int(np.argmin(np.abs(y - gy)))
        o, S, U, T = path[k], s[k], u[k], t[k]
        r0 = np.random.default_rng(seed)
        for j in range(8):
            b = 2 * np.pi * (j + r0.uniform(-0.10, 0.10)) / 8 + seed
            d = S * np.cos(b) + U * np.sin(b)
            e = np.cross(T, d)
            tip = 190 * (1 - shut) + r0.uniform(-16, 16)
            x = np.array([tip, tip + 46, 232, 232, tip + 46])
            v = np.array([0, 44, 78, -78, -44])
            ring = np.concatenate([np.stack([x, v * 0.72, np.full(5, z)], -1) for z in (-17, 17)] + [np.stack([x - np.array([7, 2, 0, 0, 2]), v, np.zeros(5)], -1)])
            Q = o + ring[:, :1] * d + ring[:, 1:2] * e + ring[:, 2:] * T + 5 * fbm(ring / 30.0 + j, 2, seed)[:, None] * d
            F_ = [[0, 1, 2, 3], [0, 3, 4, 4], [5, 8, 7, 6], [5, 9, 8, 8]]
            for q in range(5):
                q2 = (q + 1) % 5
                F_ += [[q, q + 10, q2 + 10, q2], [q + 10, q + 5, q2 + 5, q2 + 10]]
            tris = [[f[0], f[1], f[2]] for f in F_] + [[f[0], f[2], f[3]] for f in F_ if f[2] != f[3]]
            heat = np.clip((ring[:, 0] - tip) / 90.0, 0, 1) * 0.9 + 0.12
            mesh('blade', Q, np.array(tris), m, False, {'thin': heat})
        # the gate's warning lamps
        ga = np.linspace(0, 2 * np.pi, 24, endpoint=False)
        dots('gatelamps', o - T * 34 + (S * np.cos(ga)[:, None] + U * np.sin(ga)[:, None]) * 158, 3.0, (60, 6, 2), glow_attr('gl%d' % seed))
    for gy, w_ in ((700, 0.9e7), (1650, 4.5e7), (2750, 8e7), (3500, 1.6e8)):
        k = int(np.argmin(np.abs(y - gy)))
        lamp(path[k] + np.array([-50, 0, 40]), (1.0, 0.36, 0.13), w_, 40)
    end = path[-1]
    area(end + np.array([0, 300, 0]), path[-200], (1.0, 0.5, 0.22), 9e8, 420)
    crumbs(m, np.array((0, 420, -10)), np.array((60, 330, 55)), 46, 8, 0.8, 7, clear=[((0, 30, 0), 70)])
    F = np.array([8., 20, 44 - 20])
    look = unit(np.array([0.035, 1, 0.05]))
    up = unit(np.array([-0.36, 0, 1]))
    ship('helios-fighter', F, look, up, flame_len=8)
    side = unit(np.cross(look, up))
    E = F + look * 250 + side * 34 + np.array([0, 0, 16])
    ship('umbra-interceptor', E, unit(look + np.array([-0.12, 0, 0.05])), unit(np.array([0.8, 0, 1])), flame_len=10)
    bolts(F + look * 40, E - side * 7, 'h', 3)
    lamp(F + np.array([-50, -40, 60]), (0.80, 0.88, 1.0), 3.5e5, 20)
    lamp(F + np.array([30, 190, 90]), (0.55, 0.72, 1.0), 9e5, 30)
    cam, lk, cu = chase(F, look, up, 24, 6.0)
    return dict(cam_pos=cam, look=lk, up=cu, fov=74, far=20000)


SHOTS = {'wow': wow, 'play': play}
