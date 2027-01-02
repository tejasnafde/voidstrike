"""GLASSWAKE: a small planet split in two, its walls melted to black glass, its core still burning."""
from vsloc import *  # noqa: F403

R = 14000.0           # planet radius; the battle zone's middle is the point where the surface was
CORE = (0, 0, -R)
HOT = (1.0, 0.24, 0.04)


def half_gap(d):
    """Half the width of the crack at depth d below the rim."""
    return 320 + 1480 * np.exp(-(d / 2600.0) ** 1.15) + 3300 * smooth(8600, 11800, d)


def glass():
    """Black glass with molten seams that get brighter with depth."""
    m = Mat('glass')
    deep = m.attr('deep')
    big = m.noise(900, 4, stretch=(1, 1, 0.35))
    col = m.ramp(big, (0.3, (0.012, 0.010, 0.012)), (0.55, (0.035, 0.026, 0.026)), (0.75, (0.085, 0.055, 0.045)))
    layer = m.noise(150, 4, stretch=(0.12, 0.12, 1.0))
    col = m.mix(m.math('MULTIPLY', m.ramp(layer, (0.5, 0.0), (0.62, 1.0)), 0.5), col, (0.11, 0.07, 0.055))
    e = m.cells(420, stretch=(1, 1, 0.55), at=m.n('VectorMath', {'operation': 'ADD'}, i0=m.pos, i1=m.n('VectorMath', {'operation': 'SCALE'}, i0=m.n('TexNoise', None, Vector=m.pos, Scale=0.004, Detail=3.0).outputs[1], Scale=260.0).outputs[0]).outputs[0]).outputs[0]
    seam = m.ramp(e, (0.0, 1.0), (0.007, 0.35), (0.018, 0.0))
    patch = m.ramp(m.noise(1500, 3), (0.47, 0.0), (0.62, 1.0))
    heat = m.math('MULTIPLY', m.math('MULTIPLY', seam, patch), deep)
    h = m.math('ADD', m.noise(60, 6, 0.6, stretch=(1, 1, 0.5)), m.math('MULTIPLY', m.cells(70, 'F1').outputs[0], 0.5))
    return m.surface(Base_Color=col, Roughness=m.ramp(layer, (0.35, 0.16), (0.65, 0.5)), Specular_IOR_Level=0.8,
                     Normal=m.bump(h, 16, 0.75), Emission_Color=m.mix(seam, (1.0, 0.10, 0.01), (1.0, 0.42, 0.10)), Emission_Strength=m.math('MULTIPLY', heat, 14.0))


def crust():
    m = Mat('crust')
    big = m.noise(1700, 6)
    col = m.ramp(big, (0.34, (0.05, 0.045, 0.048)), (0.5, (0.15, 0.13, 0.125)), (0.66, (0.33, 0.29, 0.27)))
    near = m.attr('near')  # 1 at the rim, 0 a few km away
    e = m.cells(900, at=m.n('VectorMath', {'operation': 'ADD'}, i0=m.pos, i1=m.n('VectorMath', {'operation': 'SCALE'}, i0=m.n('TexNoise', None, Vector=m.pos, Scale=0.002, Detail=4.0).outputs[1], Scale=700.0).outputs[0]).outputs[0]).outputs[0]
    fis = m.ramp(e, (0.0, 1.0), (0.012, 0.4), (0.03, 0.0))
    h = m.math('ADD', m.noise(260, 8, 0.62), m.math('MULTIPLY', m.ramp(e, (0.0, 0.0), (0.05, 1.0)), 0.25))
    return m.surface(Base_Color=col, Roughness=0.85, Normal=m.bump(h, 90, 0.9), Emission_Color=(1.0, 0.16, 0.02),
                     Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', fis, m.math('MULTIPLY', near, m.ramp(m.noise(1100, 3), (0.5, 0.0), (0.62, 1.0)))), 5.0))


def half(side, lam, wall_d, cap_phi, mats, rough=1.0):
    """One half of the planet: wall grid and cap grid that share the torn rim."""
    lam = np.asarray(lam)
    rl = R * np.cos(lam)
    y = R * np.sin(lam)
    # the crack is not a ruler line: both walls follow the same slow bends
    bend = 420 * np.sin(y / 2300) + 160 * np.sin(y / 870)
    D, Y = np.meshgrid(wall_d, y)
    rim = -R + rl[:, None]
    z = np.maximum(rim - D, -R * 1.0 - 3000)
    x = side * half_gap(D)
    P = np.stack([x, Y, z], -1)
    q = P * np.array([1, 1, 0.45])
    f1, f2, c = worley(q / 620.0, 3 + side)
    g1, g2, c2 = worley(q / 190.0, 9 + side)
    amp = smooth(0, 500, D) * 0.6 + 0.4
    squeeze = np.minimum(1.0, half_gap(D) / 900.0)
    push = (c - 0.5) * 420 * squeeze + (c2 - 0.5) * 120 * squeeze + fbm(P / 1500, 4, 5 + side) * 420 * squeeze
    ledge = 70 * (np.floor(D / 380 + fbm(P / 2000, 3, 8) * 1.5) % 3 - 1) * squeeze
    P[..., 0] += side * (push * amp + ledge) * rough
    P[..., 0] += bend[:, None] * np.exp(-D / 6000)
    P[..., 2] += fbm(P / 700, 4, 21) * 120 * (D < 1e9)
    deep = smooth(300, 5200, D + fbm(P / 1200, 3, 31) * 900)
    grid('wall', P if side > 0 else P[:, ::-1], mats[0], False, {'deep': deep if side > 0 else deep[:, ::-1]})
    Phi, L = np.meshgrid(cap_phi, lam)
    rl2 = R * np.cos(L)
    C = np.stack([side * (half_gap(0) + rl2 * np.sin(Phi)), R * np.sin(L), -R + rl2 * np.cos(Phi)], -1)
    nrm = np.stack([side * np.cos(L) * np.sin(Phi), np.sin(L), np.cos(L) * np.cos(Phi)], -1)
    away = Phi * R
    _, _, plate = worley(C / 1500.0, 40 + side)
    hgt = fbm(C / 2600, 6, 11) * 330 + fbm(C / 800, 5, 12, ridged=True) * 120 + (plate - 0.5) * 260 * np.exp(-away / 3500)
    k = smooth(0, 500, away)[..., None]
    C = C + nrm * hgt[..., None] * k
    C[..., 0] += bend[:, None] * np.exp(-away / 3000)
    edge = np.exp(-away / 700)
    C[:, :, :] = C * (1 - edge[..., None]) + (P[:, :1] + C - C[:, :1]) * edge[..., None]
    near = np.exp(-away / 1100)
    grid('cap', C if side < 0 else C[:, ::-1], mats[1], True, {'near': near if side < 0 else near[:, ::-1]})
    return P, bend


def stitch(y, mat, lights, broken=False):
    """A pair of anchor towers and the cables that were to hold the planet together."""
    zr = -R + np.sqrt(R * R - y * y)
    b = 420 * np.sin(y / 2300) + 160 * np.sin(y / 870)
    gx = half_gap(0) + 260
    pos, hf = [], []
    for s in (-1, 1):
        x = s * gx + b
        for dx, h, w in ((0, 620, 85), (s * 170, 380, 65), (-s * 90, 260, 50)):
            pos.append((x + dx, y, zr + h * 0.45))
            hf.append((w, w * 1.3, h))
        for k in range(5):
            pos.append((x, y, zr + 120 + 190 * k))
            hf.append((135, 150, 16))
        pos.append((x, y, zr + 930))
        hf.append((60, 210, 40))
        for dy in (-150, 150):
            lights.append(((x, y + dy, zr + 985), 13, (60, 3.5, 1.5)))
            lights.append(((x - s * 140, y + dy, zr + 500), 9, (36, 14, 5)))
    pos, hf = np.array(pos, float), np.array(hf, float)
    n = len(pos)
    boxes('tower', pos, hf, np.tile((1., 0, 0), (n, 1)), np.tile((0, 1., 0), (n, 1)), np.tile((0, 0, 1.), (n, 1)), mat)
    for dy in (-130, 130):
        for dz, sag in ((900, 420), (520, 300)):
            t = np.linspace(0, 1, 90)
            x = b + (2 * t - 1) * gx
            z = zr + dz - sag * (1 - (2 * t - 1) ** 2)
            path = np.stack([x, np.full(90, y + dy), z], -1)
            cut = [(0, 90)]
            if broken:
                cut = [(0, 30), (58, 90)]
                for a, e in cut:
                    tip = np.linspace(0, 1, e - a)
                    tip = tip if a == 0 else tip[::-1]
                    path[a:e, 2] -= 620 * tip ** 3
                    path[a:e, 0] += (-1 if a == 0 else 1) * 160 * tip ** 2
            for a, e in cut:
                sweep('cable', path[a:e], 22, 22, mat_cable(), 10)
                for i in range(a + 6, e - 2, 12):
                    lights.append((tuple(path[i] + (0, 0, 30)), 6, (46, 9, 2.5)))


_cable = []


def mat_cable():
    if not _cable:
        m = Mat('cable')
        _cable.append(m.surface(Base_Color=(0.10, 0.085, 0.08), Roughness=0.5, Metallic=0.6, Normal=m.bump(m.n('TexWave', None, Vector=m.pos, Scale=0.03).outputs[0], 4)))
    return _cable[0]


def glow_floor(depth, strength, lam=1.15):
    """What lights the crack from below: a bright ribbon that follows the curve of the planet."""
    l = np.linspace(-lam, lam, 120)
    r = R - depth
    w = half_gap(depth) * 0.9
    P = np.stack([np.stack([np.full(120, s * w), (R) * np.sin(l), -R + R * np.cos(l) - depth], -1) for s in (-1, 1)], 1)
    m = Mat('floor')
    c = m.ramp(m.noise(700, 5), (0.35, (0.55, 0.05, 0.005)), (0.55, (1.0, 0.22, 0.03)), (0.7, (1.0, 0.55, 0.18)))
    m.put(m.out.inputs[0], m.n('Emission', None, Color=c, Strength=strength).outputs[0])
    return grid('floor', P, m.mat)


def shards(mat, seed=4):
    """The Keystones: slabs of glass that hang in the middle of the battle zone."""
    r = np.random.default_rng(seed)
    done = []
    for i in range(400):
        if len(done) > 46:
            break
        y = r.normal(0, 1000)
        p = np.array([r.uniform(-1300, 1300), y, r.uniform(-900, 1500)])
        s = 60 + 420 * r.random() ** 3
        if abs(y) > 2100 or any(np.linalg.norm(p - q) < s + t + 90 for q, t in done):
            continue
        done.append((p, s))
        hull('shard', p, s, mat, 100 + i, 22, (0.42, 0.55, 1.25))


def dust(mat, lo, hi, n, seed, size=(4, 30)):
    r = np.random.default_rng(seed)
    for i in range(n):
        hull('chip', r.uniform(lo, hi), r.uniform(0, 1) ** 3 * (size[1] - size[0]) + size[0], mat, seed * 1000 + i, 14, (0.6, 0.8, 1.2))


def wow():
    setup((0.0035, 0.004, 0.0065), (0, 0.2, -1), (0.05, 0.008, 0.002), 2.0)
    g, c, t = glass(), crust(), metal('tower', (0.20, 0.17, 0.155), lit=(1.0, 0.45, 0.16), lit_strength=7, share=0.07, win=(9, 7))
    lam = np.concatenate([np.linspace(-0.85, -0.15, 420)[:-1], np.linspace(-0.15, 0.45, 620)[:-1], np.linspace(0.45, 1.3, 320)])
    d = np.concatenate([np.linspace(0, 3000, 300)[:-1], np.linspace(3000, 7600, 150)])
    phi = np.concatenate([np.linspace(0, 0.30, 330)[:-1], np.linspace(0.30, 1.7, 330)])
    for s in (-1, 1):
        half(s, lam, d, phi, (g, c))
    glow_floor(4300, 20)
    lights = []
    for y, br in ((-1700, True), (1700, True), (5300, False), (8300, False)):
        stitch(y, t, lights, br)
    shards(g)
    dust(g, (-1700, -2500, -300), (1700, 4000, 2400), 120, 5, (5, 60))
    p, s, k = zip(*lights)
    dots('lamps', np.array(p, float), np.array(s, float), np.array(k, float), glow_attr('lamps'))
    ship('helios-capital', (-170, -4350, 900), (0.30, 1, -0.03), power=1.3)
    ship('umbra-capital', (250, 3650, 560), (-0.5, -1, 0))
    for q in ((330, -6080, 2085), (366, -6116, 2068), (292, -6122, 2102)):
        ship('helios-fighter', q, (-0.10, 1, -0.34), flame_len=14)
    sun((-0.80, 0.42, 0.34), (0.60, 0.76, 1.0), 6.5, 0.01)
    area((-170, -4300, -900), (-170, -4350, 900), (1.0, 0.30, 0.07), 4.5e7, 900)
    return dict(cam_pos=(280, -6350, 2280), look=(-0.035, 1, -0.44), up=(0.06, 0, 1), fov=66, far=60000)


def play():
    setup((0.004, 0.0022, 0.002))
    g = glass()
    # A stretch of the crack between 5 and 9 km down, with the core at the end.
    lam = np.linspace(-0.22, 0.25, 1300)
    d = np.linspace(4300, 11900, 1150)
    for s in (-1, 1):
        half(s, lam, d, np.linspace(0, 0.02, 3), (g, g), 0.8)
    m = Mat('core')
    e = m.cells(620, at=m.n('VectorMath', {'operation': 'ADD'}, i0=m.pos, i1=m.n('VectorMath', {'operation': 'SCALE'}, i0=m.n('TexNoise', None, Vector=m.pos, Scale=0.002, Detail=6.0).outputs[1], Scale=900.0).outputs[0]).outputs[0]).outputs[0]
    k = m.ramp(e, (0.0, (1.0, 0.72, 0.32)), (0.09, (1.0, 0.30, 0.05)), (0.3, (0.42, 0.035, 0.004)), (0.6, (0.10, 0.008, 0.002)))
    m.put(m.out.inputs[0], m.n('Emission', None, Color=k, Strength=15.0).outputs[0])
    a, b = np.meshgrid(np.linspace(0, np.pi, 120), np.linspace(0, 2 * np.pi, 240, endpoint=False), indexing='ij')
    n = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1)
    grid('core', np.array(CORE) + n * 2300, m.mat, wrap_v=True)
    F = np.array([60., -420, -5600])
    look = unit(np.array([-0.05, 0.16, -1]))
    up = unit(np.array([0.32, 1, 0.1]))
    ship('helios-fighter', F, look, unit(up + np.array([0.35, 0, 0])), flame_len=8)
    hot = Mat('ember')
    w = hot.ramp(hot.noise(9, 4), (0.58, 0.0), (0.66, 1.0))
    hotm = hot.surface(Base_Color=(0.02, 0.016, 0.016), Roughness=0.4, Normal=hot.bump(hot.noise(6, 5), 2), Emission_Color=(1, 0.20, 0.03), Emission_Strength=hot.math('MULTIPLY', w, 5.0))
    side = unit(np.cross(look, up))
    u2 = np.cross(side, look)
    for i, (x, y, z, s) in enumerate(((-50, 30, 120, 13), (66, -14, 190, 20), (-90, -34, 260, 30), (34, 70, 300, 22), (118, 52, 380, 44), (-34, -74, 430, 30), (-128, 74, 520, 62), (80, -104, 640, 52), (-30, 120, 760, 58), (150, -20, 900, 78), (10, 190, 1150, 85), (-90, -190, 1300, 80), (60, 300, 1700, 110), (20, -330, 1900, 120))):
        hull('rock', F + side * x * 1.25 + u2 * y * 1.25 + look * z, s, hotm, 60 + i, 17, (0.5, 0.7, 1.25))
    E = F + look * 330 + side * 26 + u2 * 20
    ship('umbra-fighter', E, unit(look + side * 0.12), unit(up - side * 0.9), flame_len=12)
    bolts(F + look * 60, E - side * 6, 'h', 3)
    t = metal('strut', (0.16, 0.13, 0.12), lit=(1, 0.35, 0.1), lit_strength=12, share=0.2)
    for z, off in ((-7000, 60), (-8100, -80)):
        sweep('strut', np.linspace((-700, off - 300, z + 60), (700, off - 120, z - 60), 40), 34, 34, mat_cable(), 12, 3, 30)
    sun(-look + side * 0.35, (0.62, 0.74, 1.0), 0.9, 0.3)  # light from the open sky far behind
    lamp(F - look * 34 + side * 26 + u2 * 46, (1.0, 0.86, 0.74), 3.2e5, 12)
    cam, lk, cu = chase(F, look, up, 24, 6.5)
    return dict(cam_pos=cam, look=lk, up=cu, fov=74, far=40000)


SHOTS = {'wow': wow, 'play': play}
