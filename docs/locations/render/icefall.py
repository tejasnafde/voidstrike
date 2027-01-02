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
    e = m.math('MULTIPLY', thin, m.math('ADD', 0.35, m.math('ADD', m.math('MULTIPLY', veins, 1.1), m.math('MULTIPLY', band, 0.5))))
    h = m.math('ADD', m.noise(90, 7, 0.62), m.math('MULTIPLY', m.cells(75, 'F1').outputs[0], 0.35))
    return m.surface(Base_Color=col, Roughness=m.mix(w, (0.9, 0.9, 0.9), (0.22, 0.22, 0.22)), Normal=m.bump(h, 26, 0.85),
                     Emission_Color=m.mix(m.math('MULTIPLY', thin, 0.8, clamp=True), (1.0, 0.085, 0.02), (1.0, 0.36, 0.13)), Emission_Strength=m.math('MULTIPLY', e, 1.0))


def fragment(name, c, r, seed, mat, cell, cuts=5, tunnel=None, squash=(1, 1, 1)):
    """A broken piece: a lump cut by a few flat breaks. Breaks are fresh ice."""
    g = np.random.default_rng(seed)
    N = unit(g.normal(size=(cuts, 3)))
    D = g.uniform(0.35, 0.72, cuts) * r
    c = np.array(c, float)
    sq = np.array(squash, float)
    def parts(p):
        q = (p - c) / sq
        lump = np.linalg.norm(q, axis=-1) - r * (1 + 0.24 * fbm(q / (r * 0.8), 3, seed) + 0.07 * fbm(q / (r * 0.2), 4, seed + 5))
        w = fbm(p / 420, 4, seed + 9) * 70 + (worley(p / 330.0, seed + 2)[2] - 0.5) * 120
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
    fragment('left', NUCLEI[0][1], 1750, 11, m, 24, 6, squash=(1, 1, 0.85))
    fragment('right', NUCLEI[1][1], 1750, 29, m, 30, 6, squash=(1, 1, 0.85))
    fragment('main', NUCLEI[2][1], 3100, 5, m, 42, 6, chasm, (0.9, 1.25, 0.9))
    crumbs(m, np.array((-1500, 0, 0)), np.array((1900, 1500, 800)), 260, 3, clear=[((900, -3600, 100), 900), ((2350, -3300, 560), 750)])
    crumbs(m, np.array((-3800, 0, -200)), np.array((1200, 3600, 1300)), 220, 4, hi=340, clear=[((900, -3600, 100), 900)])
    ship('helios-capital', (1050, -2650, 130), (0.5, 1, 0.02), power=1.3)
    ship('umbra-capital', (900, 3700, 60), (-0.2, -1, 0))
    for q in ((2080, -2960, 430), (2040, -2900, 400), (2130, -2885, 445)):
        ship('helios-bomber' if q[0] == 2080 else 'helios-fighter', q, (-1, 0.62, -0.06), flame_len=14)
    return dict(cam_pos=(3050, -3350, 420), look=(-1, 0.335, 0.045), fov=60, far=90000)


def play():
    """Inside the long tunnel of the main piece, 340 m wide, as the next gate closes."""
    rig(0.6)
    m = ice_mat()
    n = 900
    y = np.linspace(-500, 4200, n)
    path = np.stack([150 * np.sin(y / 700.0) * smooth(0, 1500, y), y, 110 * np.sin(y / 950.0 + 0.4)], -1)
    t = unit(np.gradient(path, axis=0))
    s, u = frame(t)
    seg = 420
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    rad = s[:, None] * np.cos(a)[None, :, None] + u[:, None] * np.sin(a)[None, :, None]
    P = path[:, None] + rad * 185
    f1, f2, c = worley(P / 95.0, 4)
    g1, _, c2 = worley(P / 33.0, 6)
    scallop = (f2 - f1)
    r = 185 + (c - 0.5) * 62 + (c2 - 0.5) * 15 + 14 * fbm(P / 60, 4, 3) + 40 * fbm(P / 420, 3, 2)
    arch = (np.abs(((y / 210.0) % 1) - 0.5) < 0.09)[:, None] * 24   # ribs of hard ice round the bore
    P = path[:, None] + rad * (r - arch)[..., None]
    warm = smooth(0.05, 0.75, fbm(P / 260, 4, 15) + 0.55 * rad[..., 0] * -1 + 0.25 * rad[..., 2])
    thin = (0.10 + warm * 1.25) * (0.35 + 0.9 * smooth(0.35, 0.02, scallop)) * (0.45 + 0.8 * smooth(-200, 3000, y))[:, None]
    grid('bore', P, m, False, {'fresh': np.full(P.shape[:2], 1.0), 'thin': thin}, wrap_v=True)
    # Gates: six blades of clear ice that slide in from the wall.
    for gy, shut, seed in ((620, 0.34, 1), (1500, 0.52, 2), (2500, 0.30, 3)):
        k = int(np.argmin(np.abs(y - gy)))
        o, S, U, T = path[k], s[k], u[k], t[k]
        r0 = np.random.default_rng(seed)
        for j in range(7):
            b = 2 * np.pi * (j + r0.uniform(-0.12, 0.12)) / 7 + seed
            d = S * np.cos(b) + U * np.sin(b)
            e = np.cross(T, d)
            tip = 215 * (1 - shut) + r0.uniform(-14, 14)
            L = 280 - tip
            ob = hull('blade', (0, 0, 0), 1.0, m, seed * 50 + j, 34, (1, 1, 1), Matrix.Identity(3))
            M = Matrix((Vector(d), Vector(e), Vector(T))).transposed()
            ob.matrix_world = Matrix.Translation(Vector(o + d * (tip + L * 0.5))) @ (M @ Matrix.Diagonal((L * 0.62, 62, 24))).to_4x4()
            q = len(ob.data.vertices)
            ob.data.attributes.new('fresh', 'FLOAT', 'POINT').data.foreach_set('value', np.ones(q, np.float32))
            ob.data.attributes.new('thin', 'FLOAT', 'POINT').data.foreach_set('value', np.full(q, 0.9, np.float32))
    for gy, w in ((560, 1.1e7), (1420, 3.2e7), (2420, 6e7), (3500, 1.5e8)):
        k = int(np.argmin(np.abs(y - gy)))
        lamp(path[k + 20] + np.array([-60, 0, 60]), (1.0, 0.30, 0.10), w, 40)
    end = path[-1]
    area(end + np.array([0, 300, 0]), path[-200], (1.0, 0.5, 0.22), 9e8, 420)
    crumbs(m, np.array((0, 500, -20)), np.array((55, 500, 50)), 60, 8, 1.0, 11, clear=[((0, 30, 0), 60)])
    F = np.array([8., 20, 44 - 20])
    look = unit(np.array([0.035, 1, 0.05]))
    up = unit(np.array([-0.36, 0, 1]))
    ship('helios-fighter', F, look, up, flame_len=8)
    side = unit(np.cross(look, up))
    E = F + look * 250 + side * 34 + np.array([0, 0, 16])
    ship('umbra-interceptor', E, unit(look + np.array([-0.12, 0, 0.05])), unit(np.array([0.8, 0, 1])), flame_len=10)
    bolts(F + look * 40, E - side * 7, 'h', 3)
    lamp(F + np.array([-60, -40, 70]), (0.75, 0.82, 1.0), 2.2e5, 25)
    cam, lk, cu = chase(F, look, up, 24, 6.0)
    return dict(cam_pos=cam, look=lk, up=cu, fov=74, far=20000)


SHOTS = {'wow': wow, 'play': play}
