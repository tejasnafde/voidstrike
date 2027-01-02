"""HOLLOW: the inside of a world. A caged red sun in the middle, cities all the way round, a hole to get in."""
from vsloc import *  # noqa: F403

R = 7000.0
SUNR = 400.0
AXIS = unit(np.array([0.16, 0.10, 1.0]))      # the shutters turn about this line
SPIN = {'wow': 0.35, 'play': 1.05}
PANELS = 6   # even, so that both berths always get the same light
COLOR = (1.0, 0.27, 0.075)
THROAT = unit(np.array([0.55, 1.0, -0.42]))   # where the hole is


def height(n):
    """Ground above the shell at direction n, metres towards the sun. Canyons are where the long route runs."""
    p = n * R
    h = fbm(p / 2600, 6, 2) * 260 + fbm(p / 700, 4, 5, ridged=True) * 40
    w = p + np.stack([fbm(p / 1500, 3, k) for k in (31, 32, 33)], -1) * 620
    f1, f2, c = worley(w / 2500.0, 12)
    edge = (f2 - f1) * 2500
    canyon = smooth(300, 170, edge)
    sea = smooth(-0.10, -0.24, fbm(p / 3300, 4, 60))
    h = h * (1 - sea) - 120 * sea
    h = h - canyon * 330
    hole = np.arccos(np.clip(n @ THROAT, -1, 1)) * R
    h = np.where(hole < 2600, h + 260 * np.exp(-((hole - 1000) / 260) ** 2), h)
    return h, canyon, sea, hole, c


def ground():
    m = Mat('ground')
    a = m.noise(900, 7, 0.6)
    col = m.ramp(a, (0.34, (0.016, 0.015, 0.018)), (0.5, (0.046, 0.041, 0.043)), (0.66, (0.11, 0.095, 0.09)))
    f = m.cells(230, 'F1')
    field = m.mix(0.45, (1, 1, 1), f.outputs[1], 'MULTIPLY')
    col = m.mix(0.5, col, m.mix(1.0, col, field, 'MULTIPLY'))
    sea, can = m.attr('sea'), m.attr('canyon')
    col = m.mix(sea, col, (0.010, 0.009, 0.012))
    col = m.mix(m.math('MULTIPLY', can, 0.95), col, (0.006, 0.005, 0.006))
    # street lights: the net of roads seen from the other side of the world
    road = m.ramp(m.cells(310).outputs[0], (0.0, 0.10), (0.016, 0.0))
    road2 = m.ramp(m.cells(90).outputs[0], (0.0, 0.07), (0.04, 0.0))
    city = m.attr('city')
    lit = m.math('MULTIPLY', m.math('ADD', m.math('MULTIPLY', road, 2.2), m.math('MULTIPLY', road2, 0.7)), city)
    rim = m.math('MULTIPLY', can, 0.0)
    h = m.noise(120, 8, 0.62)
    return m.surface(Base_Color=col, Roughness=m.mix(sea, (0.9, 0.9, 0.9), (0.34, 0.34, 0.34)), Normal=m.bump(h, m.math('ADD', 4.0, m.math('MULTIPLY', m.math('SUBTRACT', 1.0, sea), 34.0)), 0.8),
                     Emission_Color=(1.0, 0.43, 0.13), Emission_Strength=m.math('ADD', m.math('MULTIPLY', lit, 2.4), rim))


def city_share(n):
    return smooth(0.02, 0.30, fbm(n * R / 2100, 4, 90) + 0.12)


def sphere_dirs(m, n, pole):
    """Directions in rings round pole, so that the finest cells can sit where the camera is."""
    z = unit(np.array(pole, float))
    x = unit(np.cross(z, (0.3, 0.2, 1)))
    y = np.cross(z, x)
    th = m
    ph = np.linspace(0, 2 * np.pi, n, endpoint=False)
    T, P = np.meshgrid(th, ph, indexing='ij')
    return np.sin(T)[..., None] * (np.cos(P)[..., None] * x + np.sin(P)[..., None] * y) + np.cos(T)[..., None] * z


def shell(name, th, nphi, pole, mat):
    n = sphere_dirs(th, nphi, pole)
    h, can, sea, hole, _ = height(n)
    P = n * (R - h)[..., None]
    city = city_share(n) * (1 - sea) * (1 - can) * smooth(1100, 1500, hole)
    # the hole itself: pull the ground out into a pipe
    away = smooth(760, 690, hole)
    P = P + n * (away * 5200)[..., None]
    return grid(name, P, mat, True, {'sea': sea, 'canyon': can, 'city': city}, wrap_v=True)


def city(mat, n_try, pole=None, spread=None, seed=1, size=1.0, tall=1.0, keep=None, base_share=0.0):
    r = np.random.default_rng(seed)
    if pole is None:
        n = unit(r.normal(size=(n_try, 3)))
    else:
        z = unit(np.array(pole, float))
        n = unit(z + r.normal(size=(n_try, 3)) * spread)
    h, can, sea, hole, c = height(n)
    share = np.maximum(city_share(n), base_share) * (1 - sea) * (can < 0.03) * (hole > 1500)
    ok = r.random(n_try) < share ** 1.3
    if keep is not None:
        ok &= keep(n)
    n, h, share, can = n[ok], h[ok], share[ok], can[ok]
    up = -n
    core = smooth(0.1, 0.5, fbm(n * R / 620, 3, 44))
    H = (14 + 50 * r.random(len(n)) + 330 * core * share * r.random(len(n)) ** 3) * size * tall
    w = (14 + 24 * r.random(len(n))) * size
    yaw = np.round(r.random(len(n)) * 2) * 0.35
    a = unit(np.cross(up, (0.2, 0.5, 1)))
    b = np.cross(up, a)
    X = a * np.cos(yaw)[:, None] + b * np.sin(yaw)[:, None]
    Y = np.cross(up, X)
    base = n * (R - h)[:, None]
    boxes('city', base + up * (H * 0.85)[:, None], np.stack([w, w * r.uniform(0.6, 1.5, len(n)), H], -1), X, Y, up, mat)
    return base, up, H


def spire(d, length, mat, lights, seed, wide=70):
    """A tower long enough to be cover for a whole fight, from the ground towards the sun."""
    d = unit(np.array(d, float))
    h, *_ = height(d[None])
    base = d * (R - h[0] + 40)
    up = -d
    a = unit(np.cross(up, (0.2, 0.5, 1)))
    b = np.cross(up, a)
    r = np.random.default_rng(seed)
    pos, hf = [], []
    z = 0.0
    k = 1.0
    while z < length:
        L = r.uniform(0.07, 0.16) * length
        w = wide * k
        pos.append(base + up * (z + L / 2))
        hf.append((w * r.uniform(0.8, 1.1), w * r.uniform(0.8, 1.1), L / 2))
        pos.append(base + up * (z + L))
        hf.append((w * 1.35, w * 1.35, 9))
        for s in (-1, 1):
            pos.append(base + up * (z + L * 0.4) + a * s * w * 1.05)
            hf.append((w * 0.3, w * 0.45, L * 0.42))
        lights.append((base + up * (z + L + 12) + a * w * 1.3, 5, (36, 12, 4)))
        lights.append((base + up * (z + L + 12) - a * w * 1.3, 5, (36, 12, 4)))
        z += L
        k *= 0.9
    lights.append((base + up * (length + 60), 11, (60, 5, 2)))
    n = len(pos)
    boxes('spire', np.array(pos), np.array(hf), np.tile(a, (n, 1)), np.tile(b, (n, 1)), np.tile(up, (n, 1)), mat)


def basis():
    x = unit(np.cross(AXIS, (0, 1, 0.1)))
    return x, np.cross(AXIS, x), AXIS


def cage(mat, spin, lights):
    """The sun and its shutters: six curved plates on two rings, 1.1 km out."""
    a, b = np.meshgrid(np.linspace(0, np.pi, 80), np.linspace(0, 2 * np.pi, 160, endpoint=False), indexing='ij')
    n = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1)
    m = Mat('sun')
    g = m.noise(150, 6, 0.6)
    m.put(m.out.inputs[0], m.n('Emission', None, Color=m.ramp(g, (0.35, (1.0, 0.10, 0.012)), (0.5, (1.0, 0.30, 0.05)), (0.68, (1.0, 0.62, 0.26))), Strength=26.0).outputs[0])
    grid('sun', n * SUNR, m.mat, wrap_v=True).visible_shadow = False
    L = lamp((0, 0, 0), COLOR, 1.1e10, SUNR * 0.35)
    x, y, z = basis()
    half = 2 * np.pi / PANELS * 0.27
    for i in range(PANELS):
        c = spin + 2 * np.pi * i / PANELS
        U, V = np.meshgrid(np.linspace(-half, half, 26), np.linspace(-0.95, 0.95, 40), indexing='ij')
        for rr in (1100, 1136):
            q = (np.cos(c + U) * np.cos(V))[..., None] * x + (np.sin(c + U) * np.cos(V))[..., None] * y + np.sin(V)[..., None] * z
            grid('panel', q * rr, mat, False)
        # ribs on the outside of each plate, with lamps
        pos, hf, X, Y, Z = [], [], [], [], []
        for v in np.linspace(-0.9, 0.9, 11):
            for uu in np.linspace(-half, half, 7):
                d = (np.cos(c + uu) * np.cos(v)) * x + (np.sin(c + uu) * np.cos(v)) * y + np.sin(v) * z
                t = unit(np.cross(z, d))
                pos.append(d * 1158)
                hf.append((26 if abs(uu) < half * 0.99 else 40, 62, 26))
                X.append(t)
                Y.append(np.cross(d, t))
                Z.append(d)
        boxes('ribs', *(np.array(k, float) for k in (pos, hf, X, Y, Z)), mat)
        for v in np.linspace(-0.9, 0.9, 7):
            for uu in (-half, half):
                d = (np.cos(c + uu) * np.cos(v)) * x + (np.sin(c + uu) * np.cos(v)) * y + np.sin(v) * z
                lights.append((d * 1205, 8, (40, 4, 1.5)))
    for s in (-1, 1):
        t = np.linspace(0, 2 * np.pi, 160)
        sweep('ring', (np.cos(t)[:, None] * x + np.sin(t)[:, None] * y) * 720 + z * s * 930, 46, 46, mat, 10, up=tuple(z + 0.01))
    return L


def columns(mat, lights, dirs):
    """Lift shafts from the ground to the rings: the three landmarks and the spokes of the fight."""
    for d, s in dirs:
        d = unit(np.array(d, float))
        a = d * (R + 50)
        b = AXIS * s * 930 + unit(d - AXIS * (d @ AXIS)) * 720
        t = np.linspace(0, 1, 120)
        path = a + (b - a) * t[:, None]
        sweep('column', path, 52, 52, mat, 8, up=tuple(AXIS))
        u = unit(b - a)
        v = unit(np.cross(u, AXIS))
        w = np.cross(u, v)
        k = np.linspace(0.05, 0.97, 30)
        c = a + (b - a) * k[:, None]
        n = len(k)
        boxes('collar', c, np.tile((84., 84, 14), (n, 1)), np.tile(v, (n, 1)), np.tile(w, (n, 1)), np.tile(u, (n, 1)), mat)
        for q in c:
            for s2 in (-1, 1):
                lights.append((q + v * s2 * 92, 7, (42, 12, 3.5)))


def mats():
    g = ground()
    b = metal('build', (0.085, 0.072, 0.07), rough=0.6, panel=16, lit=(1.0, 0.46, 0.16), lit_strength=7, share=0.13, win=(5, 4.5))
    p = metal('plate', (0.13, 0.105, 0.095), rough=0.45, panel=60, lit=(1.0, 0.35, 0.1), lit_strength=10, share=0.10, win=(12, 9))
    return g, b, p


SPIRES = [((-0.86, 0.10, -0.50), 1500), ((-0.55, 0.78, 0.28), 1700), ((0.1, 0.9, 0.42), 1900), ((0.62, 0.72, -0.35), 1500), ((-0.2, 0.55, -0.81), 1700), ((0.92, -0.3, 0.25), 1600), ((-0.25, 0.25, 0.94), 1500), ((0.35, 0.3, -0.89), 1400)]
COLUMNS = [((-0.35, 0.86, 0.72), 1), ((0.95, 0.35, 0.55), 1), ((0.25, 0.75, -0.95), -1), ((-0.9, -0.5, -0.6), -1)]


def night(n_try, seed, mat, size=10.0):
    """Lamps of the far cities, as they look from the other side of the world."""
    r = np.random.default_rng(seed)
    n = unit(r.normal(size=(n_try, 3)))
    h, can, sea, hole, _ = height(n)
    core = smooth(-0.05, 0.45, fbm(n * R / 620, 4, 44))
    rim = (can > 0.02) * (can < 0.45) * 0.55 * (sea < 0.5)          # the canyon edges are drawn in light
    ok = r.random(n_try) < np.maximum(city_share(n) * (1 - sea) * (can < 0.05) * (0.14 + 0.86 * core ** 1.5), rim) * (hole > 1400)
    n, h = n[ok], h[ok]
    tint = np.array([(1.0, 0.50, 0.18), (1.0, 0.34, 0.09), (1.0, 0.72, 0.42), (0.75, 0.85, 0.8)])[r.choice(4, len(n), p=(.5, .25, .2, .05))]
    dots('night', n * (R - h - 40)[:, None], size * r.uniform(0.6, 1.2, len(n)), tint * (r.pareto(2.2, len(n)) * 5 + 7).clip(0, 60)[:, None], mat)


def throat(mat, lights, top=6750.0, depth=3600.0):
    """The lining of the hole: staves, ring frames and docks with lamps."""
    z = THROAT
    x = unit(np.cross(z, (0.2, 0.1, 1)))
    y = np.cross(z, x)
    r = np.random.default_rng(9)
    pos, hf, X, Y, Z = [], [], [], [], []
    def put(a, rr, l, half):
        d = x * np.cos(a) + y * np.sin(a)
        pos.append(d * rr + z * l)
        hf.append(half)
        X.append(d)
        Y.append(np.cross(z, d))
        Z.append(z)
    for k in range(26):
        l = top + depth * k / 26
        for a in np.linspace(0, 2 * np.pi, 48, endpoint=False):
            put(a + 0.06 * (k % 2), 760 + r.uniform(-16, 20), l, (30, 47, depth / 54))
            if r.random() < 0.16:
                put(a, 715 + r.uniform(0, 15), l + r.uniform(-30, 30), (r.uniform(18, 44), r.uniform(14, 40), r.uniform(20, 60)))
        if k % 4 == 0:
            for a in np.linspace(0, 2 * np.pi, 72, endpoint=False):
                put(a, 712, l, (34, 33, 16))
            for a in np.linspace(0, 2 * np.pi, 36, endpoint=False):
                lights.append((((x * np.cos(a) + y * np.sin(a)) * 672 + z * (l - 4)), 4.5, (44, 13, 4) if k else (58, 7, 2)))
    for j in range(5):   # docks that reach into the hole at its lip
        a = j * 2 * np.pi / 5 + 0.5
        for q in range(4):
            put(a + 0.02 * q, 690 - 42 * q, top + 90 + 26 * q, (30, 60 - 9 * q, 30 - 4 * q))
        lights.append(((x * np.cos(a) + y * np.sin(a)) * 530 + z * (top + 170), 7, (60, 5, 2)))
    boxes('throat', *(np.array(v, float) for v in (pos, hf, X, Y, Z)), mat)


def wow():
    """The way in: the flagship slides out of the Throat and the world opens round it."""
    setup((0.0055, 0.0062, 0.0105))
    g, b, p = mats()
    th = np.concatenate([np.linspace(0.085, 0.45, 380)[:-1], np.linspace(0.45, np.pi, 1250)])
    shell('shell', th, 2100, THROAT, g)
    city(b, 260000, seed=3, size=1.25)
    gl = glow_attr('night')
    night(520000, 8, gl)
    lights = []
    cage(p, SPIN['wow'], lights)
    columns(p, lights, COLUMNS)
    for i, (d, L) in enumerate(SPIRES):
        spire(d, L, b, lights, i, 85)
    throat(metal('lining', (0.15, 0.14, 0.145), rough=0.5, panel=22, lit=(1.0, 0.42, 0.14), lit_strength=8, share=0.010, win=(7, 5)), lights)
    q, s, k = zip(*lights)
    dots('lamps', np.array(q), np.array(s, float), np.array(k, float), glow_attr('lamps'))
    z = -THROAT
    right = unit(np.cross(z, (0, 0, 1)))
    up = np.cross(right, z)
    eye = THROAT * 7820 + right * 120 - up * 40
    at = lambda f, r_, u_: eye + z * f + right * r_ + up * u_  # noqa: E731
    ship('helios-capital', at(1850, -470, -250), unit(z + right * 0.30 + up * 0.03), up, power=1.2)
    ship('umbra-capital', (3300, 400, 120), (-0.55, -1, 0.0))
    for a_, r_, u_ in ((430, 105, -62), (470, 160, -48), (480, 62, -40)):
        ship('helios-fighter', at(a_, r_, u_), unit(z + right * 0.02 + up * 0.05), unit(up + right * 0.2), flame_len=13)
    area(at(-500, 300, 500), at(1850, -470, -250), (0.75, 0.85, 1.0), 5.0e7, 500)
    return dict(cam_pos=eye, look=unit(z - right * 0.03 - up * 0.01), up=unit(up + right * 0.10), fov=66, far=40000)


PLACE = unit(np.array([0.25, -0.35, -0.90]))


def play():
    """Low over a city, straight at the edge of the light. The ground curves up and over."""
    setup((0.0060, 0.0068, 0.0115))
    g, b, p = mats()
    th = np.concatenate([np.linspace(0.0005, 0.42, 1000)[:-1], np.linspace(0.42, 1.5, 420)[:-1], np.linspace(1.5, np.pi, 160)])
    shell('shell', th, 1700, PLACE, g)
    up = -PLACE
    look0 = unit(np.array([0.45, 1, 0.1]) - up * (np.array([0.45, 1, 0.1]) @ up))
    side = unit(np.cross(look0, up))
    h, *_ = height(PLACE[None])
    F = PLACE * (R - h[0]) + up * 560
    def street(n):
        q = n * R - PLACE * R
        x, y = q @ side, q @ look0
        return ~((np.abs(x - 90 * np.sin(y / 800)) < 95) & (y > -400) & (y < 3500))
    city(b, 150000, PLACE, 0.26, 5, 1.0, 1.0, street, 0.45)
    city(b, 220000, None, None, 6, 1.25)
    night(520000, 8, glow_attr('night'))
    lights = []
    cage(p, SPIN['play'], lights)
    columns(p, lights, COLUMNS)
    for i, (d, L) in enumerate(SPIRES):
        spire(d, L, b, lights, i, 85)
    for i, (x, y, L) in enumerate(((-330, 900, 760), (360, 1350, 900), (-260, 2100, 1150), (520, 2500, 1000), (-900, 1700, 1100), (980, 3100, 1400))):
        spire(PLACE * R + side * x + look0 * y, L, b, lights, 40 + i, 62)
    q, s, k = zip(*lights)
    dots('lamps', np.array(q), np.array(s, float), np.array(k, float), glow_attr('lamps'))
    # climbing away, rolled over: the city is a wall on the left, the sun hangs on the right
    look = unit(look0 * 0.72 + up * 0.69)
    right = unit(up - look * (up @ look))
    u2 = unit(np.cross(right, look) + right * 0.42)
    ship('helios-fighter', F, look, u2, flame_len=9)
    E = F + look * 290 - side * 40 + up * 20
    ship('umbra-bomber', E, unit(look - side * 0.25), unit(up - side * 0.7), flame_len=12)
    bolts(F + look * 50, E + side * 6, 'h', 3)
    lamp(E - look * 25 + up * 22, (1.0, 0.8, 0.7), 2.5e5, 10)
    lamp(F - look * 30 + right * 34 + u2 * 40, (0.95, 0.92, 1.0), 3.0e5, 12)
    cam, lk, cu = chase(F, look, u2, 24, 6.5)
    return dict(cam_pos=cam, look=lk, up=cu, fov=76, far=40000)


SHOTS = {'wow': wow, 'play': play}
