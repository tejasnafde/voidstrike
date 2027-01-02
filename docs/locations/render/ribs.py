"""THE RIBS: a dead creature the size of a city. People live in its bones and keep a red lamp where its heart was."""
from noise import smin
from vsloc import *  # noqa: F403

HEART = np.array([0., 300, -250])
RED = (1.0, 0.045, 0.012)


def spine(y):
    """Centre of the spinal canal at y: an arch over the chest, falling away to the tail."""
    y = np.asarray(y, float)
    z = 1750 - 620 * ((y - 300) / 4200) ** 2 * (y > 300) - 900 * (1 - np.cos(np.clip((300 - y) / 9000, 0, 2.2) * np.pi / 2)) * (y <= 300)
    x = 900 * smooth(-4500, -14000, y) * np.sin((y + 4500) / 4200)
    return np.stack([x, y, z], -1)


def bone():
    m = Mat('bone')
    a = m.noise(420, 7, 0.6)
    col = m.ramp(a, (0.33, (0.16, 0.125, 0.10)), (0.5, (0.40, 0.33, 0.26)), (0.66, (0.68, 0.59, 0.48)))
    pores = m.cells(26, 'F1').outputs[0]
    pit = m.ramp(pores, (0.10, 0.0), (0.34, 1.0))
    where = m.ramp(m.noise(300, 3), (0.48, 0.0), (0.6, 1.0))
    wob = m.n('VectorMath', {'operation': 'ADD'}, i0=m.pos, i1=m.n('VectorMath', {'operation': 'SCALE'}, i0=m.n('TexNoise', None, Vector=m.pos, Scale=0.008, Detail=5.0).outputs[1], Scale=190.0).outputs[0]).outputs[0]
    crack = m.ramp(m.cells(330, at=wob, stretch=(1, 1, 0.45)).outputs[0], (0.0, 0.0), (0.009, 1.0))
    crack = m.math('MAXIMUM', crack, m.ramp(m.noise(700, 3), (0.48, 1.0), (0.56, 0.0)))
    dark = m.mix(m.math('MULTIPLY', m.math('SUBTRACT', 1.0, pit), where), (1, 1, 1), (0.22, 0.17, 0.14))
    col = m.mix(1.0, m.mix(1.0, col, dark, 'MULTIPLY'), m.mix(crack, (0.25, 0.2, 0.17), (1, 1, 1)), 'MULTIPLY')
    h = m.math('ADD', m.noise(70, 7, 0.62), m.math('ADD', m.math('MULTIPLY', m.math('MULTIPLY', pit, where), 0.35), m.math('MULTIPLY', crack, 0.25)))
    return m.surface(Base_Color=col, Roughness=0.72, Normal=m.bump(h, 26, 0.9))


def ellipsoid(p, c, r):
    q = (p - np.array(c)) / np.array(r)
    k = np.linalg.norm(q, axis=-1)
    return (k - 1) * min(r)


def rod(p, a, b, ra, rb):
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def vertebra_field(p):
    """One vertebra about 420 m long around a canal 280 m wide. Mirrored in x."""
    q = p.copy()
    q[..., 0] = np.abs(q[..., 0])
    rad = np.hypot(q[..., 0], q[..., 2])
    waist = 265 + 55 * (q[..., 1] / 190) ** 2
    d = np.maximum(rad - waist, np.abs(q[..., 1]) - 185)
    d = smin(d, rod(q, (0, -20, 240), (0, -260, 980), 105, 34), 90)       # the crest
    d = smin(d, rod(q, (230, 0, 60), (720, -90, 190), 95, 42), 80)        # the side wings
    d = smin(d, rod(q, (150, 120, 220), (215, 300, 260), 62, 40), 50)     # the hooks that link them
    d = d + fbm(q / 190, 4, 3) * 34
    d = np.maximum(d, -(rad - 140))
    for y in (-90, 95):                                                   # windows where nerves went out
        d = np.maximum(d, -(np.sqrt((q[..., 1] - y) ** 2 + (q[..., 2] + 30) ** 2) - 48))
    return d


def vertebrae(mat, ys, cell=17):
    v, f = surface_nets(vertebra_field, (-880, -360, -420), (880, 370, 1100), cell)
    ob = mesh('vertebra', v, f, mat)
    for i, y in enumerate(ys):
        c = spine(y)
        t = spine(y + 60) - spine(y - 60)
        k = 1.0 if y > -4200 else max(0.55, 1 - (-4200 - y) / 24000)
        o = bpy.data.objects.new('v', ob.data)
        o.matrix_world = Matrix.Translation(Vector(c)) @ axes(t).to_4x4() @ Matrix.Diagonal((k, k, k * (1 + 0.1 * math.sin(i * 2.4)), 1))
        bpy.context.collection.objects.link(o)
    ob.hide_render = True


RIB_Y = [-3300 + 620 * i for i in range(12)]


def rib_path(i, s, n=150):
    """Centre line of rib i on side s (-1 or 1): out from the spine, round the chest, in below."""
    y0 = RIB_Y[i]
    k = math.sin(math.pi * (0.20 + 0.66 * i / 11))
    w, h = 2350 * (0.55 + 0.45 * k), 2150 * (0.62 + 0.38 * k)
    top = spine(y0)
    a = np.linspace(0.10, 2.62 if i < 9 else 2.1, n)
    x = w * np.sin(a) ** 0.86
    z = top[2] - 120 - h * (1 - np.cos(a))
    y = y0 - 780 * np.sin(a * 0.75) ** 1.5 + 60 * np.sin(i * 1.7)
    return np.stack([top[0] + s * x, y, z], -1), a


def rib_size(i, t):
    k = 1 - 0.25 * abs(i - 5) / 6
    return k * (150 - 62 * t + 42 * np.exp(-((t - 0.02) / 0.06) ** 2)), k * (96 - 48 * t)


BROKEN = {(3, 1): 0.56, (8, -1): 0.68, (10, 1): 0.42}


def ribs(mat, seg=40, n=260):
    out = []
    for i in range(12):
        for s in (-1, 1):
            p, _ = rib_path(i, s, n)
            e = int(n * BROKEN.get((i, s), 1.0))
            t = np.linspace(0, 1, n)
            rx, ry = rib_size(i, t)
            # broken ends are torn, whole ends are round
            tip = np.clip((np.arange(n)[:e][::-1]) / 5.0, 0.0, 1) ** 0.5
            sweep('rib', p[:e], rx[:e] * np.maximum(tip, 0.03), ry[:e] * np.maximum(tip, 0.03), mat, seg, 46, 260, i * 2 + s, up=(0, 1, 0), power=2.6)
            out.append((i, s, p[:e], rx[:e], ry[:e]))
    return out


def skull_field(p):
    """Three kilometres long, nose towards +Y. Built from round shapes, then hollowed."""
    q = p.copy()
    q[..., 0] = np.abs(q[..., 0])
    d = ellipsoid(q, (0, -350, 150), (900, 950, 760))                     # the brain case
    d = smin(d, ellipsoid(q, (0, 900, -130), (560, 1350, 380)), 260)      # the long face
    d = smin(d, rod(q, (700, -350, 120), (430, 1050, 20), 190, 130), 130)   # brow and cheek
    d = smin(d, rod(q, (760, -600, 560), (1120, -1500, 980), 190, 40), 170)   # swept horns
    d = smin(d, rod(q, (0, -500, 800), (0, -1450, 1250), 170, 50), 200)   # the crest
    d = smin(d, rod(q, (330, 1500, -260), (210, 2230, -560), 120, 40), 90)  # the beak prongs
    d = d + fbm(q / 420, 5, 8) * 70
    for c, r in (((770, 250, 190), (330, 300, 250)), ((600, 950, 130), (230, 190, 150)), ((470, 1400, 20), (150, 130, 100))):
        d = np.maximum(d, -ellipsoid(q, c, r))                            # three eyes on each side
    d = np.maximum(d, -ellipsoid(q, (0, -330, 120), (640, 690, 500)))     # the hall where the brain was
    d = np.maximum(d, -rod(q, (0, -1700, 60), (0, -700, 80), 230, 240))   # way in from the spine
    d = np.maximum(d, -rod(q, (0, 200, 40), (0, 2400, -240), 170, 150))   # way out through the face
    return d


def jaw_field(p):
    q = p.copy()
    q[..., 0] = np.abs(q[..., 0])
    d = rod(q, (760, -500, -260), (620, 300, -900), 150, 170)
    d = smin(d, rod(q, (620, 300, -900), (170, 2050, -1050), 170, 90), 120)
    return d + fbm(q / 300, 4, 5) * 50


SKULL = Matrix.Translation((0, 6650, 760)) @ Matrix.Rotation(math.radians(-7), 4, 'X')


def skull(mat, cell=27):
    v, f = surface_nets(skull_field, (-1350, -1700, -850), (1350, 2450, 1450), cell)
    a = mesh('skull', v, f, mat)
    v, f = surface_nets(jaw_field, (-1000, -750, -1250), (1000, 2250, -50), cell)
    b = mesh('jaw', v, f, mat)
    a.matrix_world = b.matrix_world = SKULL
    k = glow('eye', (1.0, 0.16, 0.03), 30)
    for s in (-1, 1):
        for c, r in (((560, 250, 170), 42), ((470, 950, 110), 28)):
            bpy.context.collection.objects.link(o := bpy.data.objects.new('eye', dots('e', np.array([[0., 0, 0]]), 1, (1, 1, 1), k).data))
            o.location = SKULL @ Vector((s * c[0], c[1], c[2]))
            o.scale = (r, r, r)
    g = np.random.default_rng(5)
    co = np.empty(len(a.data.vertices) * 3, np.float32)
    a.data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    hubs = co[g.integers(0, len(co), 46)]
    near = np.min(np.linalg.norm(co[:, None, :] - hubs[None], axis=-1), 1) if len(co) < 60000 else np.min([np.linalg.norm(co - q, axis=-1) for q in hubs], 0)
    pick = co[(g.random(len(co)) < 0.085 * np.exp(-(near / 95) ** 2))]
    pick = np.array([SKULL @ Vector(q * 1.004) for q in pick])
    tint = np.array([(34, 11, 3.2), (30, 15, 6), (40, 5, 1.3)])[g.integers(0, 3, len(pick))]
    dots('skulltown', pick, g.uniform(3.5, 7.5, len(pick)), tint * 0.8, glow_attr('skull'))
    lamp(SKULL @ Vector((0, -300, 150)), (1.0, 0.12, 0.03), 7e7, 90)
    for y in (700, 1500):
        lamp(SKULL @ Vector((0, y, 0)), (1.0, 0.2, 0.05), 6e6, 40)


def town(ribs_, hab, seed=2, dense=1.0):
    """Homes and lamps on the bones, and cables strung between them."""
    r = np.random.default_rng(seed)
    pos, hf, X, Y, Z = [], [], [], [], []
    lp, ls, lc = [], [], []
    warm = [(34, 11, 3.2), (30, 15, 6), (40, 5, 1.3), (16, 19, 20)]
    def block(c, n, t, sz):
        b = np.cross(n, t)
        pos.append(c)
        hf.append(sz)
        X.append(t)
        Y.append(b)
        Z.append(n)
    for i, s, p, rx, ry in ribs_:
        t = unit(np.gradient(p, axis=0))
        side, up = frame(t, (0, 1, 0))
        for _ in range(int(7 * dense)):
            m = int(r.uniform(0.06, 0.94) * len(p))
            # towns sit on the inside and the flanks of the rib
            a0 = r.uniform(0, 2 * np.pi)
            for _ in range(int(r.uniform(8, 26))):
                k = int(np.clip(m + r.normal(0, 4), 1, len(p) - 2))
                a = a0 + r.normal(0, 0.42)
                n = unit(side[k] * np.cos(a) / rx[k] + up[k] * np.sin(a) / ry[k])
                q = (abs(np.cos(a)) ** 2.6 + abs(np.sin(a)) ** 2.6) ** (-1 / 2.6)
                c = p[k] + (side[k] * np.cos(a) * rx[k] + up[k] * np.sin(a) * ry[k]) * q + t[k] * r.normal(0, 18)
                h = 8 + 46 * r.random() ** 2.5
                block(c + n * h * 0.6, n, t[k], (r.uniform(7, 22), r.uniform(7, 18), h))
                if r.random() < 0.55:
                    lp.append(c + n * (h * 1.7 + 4))
                    ls.append(r.uniform(2.0, 4.5))
                    lc.append(warm[int(r.choice(4, p=(.45, .3, .2, .05)))])
    cab = mat_rope()
    by = {(i, s): p for i, s, p, *_ in ribs_}
    for (i, s), p in by.items():
        for j, s2 in ((i + 1, s), (i, -s)):
            if (j, s2) not in by or (j == i and (s > 0 or i % 2)):
                continue
            for _ in range(3 if j != i else 1):
                u = r.uniform(0.25, 0.9)
                u2 = np.clip(u + r.normal(0, 0.05), 0.1, 0.95)
                q = by[(j, s2)]
                a, b = p[int(u * (len(p) - 1))], q[int(u2 * (len(q) - 1))]
                g = np.linspace(0, 1, 40)
                L = np.linalg.norm(b - a)
                path = a + (b - a) * g[:, None]
                path[:, 2] -= L * 0.12 * 4 * g * (1 - g)
                sweep('rope', path, 5.0, 5.0, cab, 6, up=(0.3, 0.1, 1))
                for k in range(2, 39, 2 if L < 1500 else 3):
                    lp.append(path[k] - (0, 0, 14))
                    ls.append(3.4)
                    lc.append(warm[k % 3])
    boxes('homes', *(np.array(a, float) for a in (pos, hf, X, Y, Z)), hab)
    dots('lamps', np.array(lp), np.array(ls), np.array(lc, float) * 0.9, glow_attr('lamps'))


_rope = []


def mat_rope():
    if not _rope:
        _rope.append(Mat('rope').surface(Base_Color=(0.05, 0.04, 0.035), Roughness=0.6, Metallic=0.5))
    return _rope[0]


def heart(power=1.0):
    """The Heart: a red lamp in a cage, hung on cables from the ribs."""
    k = glow('heart', RED, 34 * power)
    a, b = np.meshgrid(np.linspace(0, np.pi, 40), np.linspace(0, 2 * np.pi, 64, endpoint=False), indexing='ij')
    n = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1)
    grid('heart', HEART + n * 150, k, wrap_v=True)
    cage = metal('cage', (0.10, 0.085, 0.08), lit=(1, 0.3, 0.1), lit_strength=10, share=0.2)
    for j in range(7):
        g = np.linspace(0, 2 * np.pi, 80)
        t = j * np.pi / 7
        ring = np.stack([np.cos(g) * np.cos(t), np.cos(g) * np.sin(t), np.sin(g)], -1)
        sweep('cage', HEART + ring * 290, 15, 9, mat_rope(), 8, up=(math.cos(t + 1.5), math.sin(t + 1.5), 0.01))
    for z in (-205, 0, 205):
        g = np.linspace(0, 2 * np.pi, 90)
        q = math.sqrt(290 ** 2 - z * z)
        sweep('cage', HEART + np.stack([np.cos(g) * q, np.sin(g) * q, np.full(90, z)], -1), 14, 14, mat_rope(), 8)
    m = 26
    g = np.linspace(0, 2 * np.pi, m, endpoint=False)
    d = np.stack([np.cos(g), np.sin(g), 0 * g], -1)
    boxes('cagehomes', HEART + d * 318, np.tile((16., 26, 34), (m, 1)), d, np.stack([-np.sin(g), np.cos(g), 0 * g], -1), np.tile((0, 0, 1.), (m, 1)), cage)
    for s in (-1, 1):
        for i in (4, 6, 7):
            p, _ = rib_path(i, s)
            b = p[88]
            t = np.linspace(0, 1, 40)
            a = HEART + unit(b - HEART) * 290
            path = a + (b - a) * t[:, None]
            path[:, 2] -= 130 * 4 * t * (1 - t)
            sweep('hang', path, 13, 13, mat_rope(), 8)
    lamp(HEART, RED, 5e8 * power, 170)


def world():
    # cold dim sky against the red inside
    setup((0.0045, 0.007, 0.0085), (-0.3, 0.9, 0.5), (0.03, 0.055, 0.06), 3.0)
    return bone(), metal('hab', (0.17, 0.135, 0.115), rough=0.6, panel=9, lit=(1.0, 0.42, 0.13), lit_strength=9, share=0.24, win=(4.5, 4.0))


def wow():
    b, h = world()
    R = ribs(b)
    vertebrae(b, np.arange(-14000, 5300, 470))
    skull(b)
    town(R, h)
    heart(1.6)
    ship('helios-capital', (-3900, 620, -60), (0.22, 1, 0.0), power=1.3)
    ship('umbra-capital', (3900, 300, 0), (0, 1, 0))
    for q in ((-5860, 1940, -455), (-5815, 1890, -445), (-5800, 1955, -468)):
        ship('helios-fighter', q, (1, -0.35, 0.10), flame_len=14)
    sun((0.55, 0.62, 0.62), (0.50, 0.78, 1.0), 8.0, 0.02)          # rim light from behind
    sun((-0.80, 0.35, 0.40), (0.62, 0.80, 0.95), 0.55, 0.3)
    lamp((-1200, 6200, -1500), (1.0, 0.10, 0.03), 9e7, 200)
    return dict(cam_pos=(-6250, 2120, -560), look=(1, 0.03, 0.10), up=(0, 0.05, 1), fov=65, far=60000)


def play():
    b, h = world()
    R = ribs(b, 56, 340)
    vertebrae(b, np.arange(-6000, 5300, 470), 14)
    skull(b)
    town(R, h, dense=1.5)
    heart(1.25)
    F = np.array([-520., -2750, -120])
    look = unit(np.array([0.13, 1, 0.07]))
    up = unit(np.array([0.30, 0, 1]))
    ship('helios-fighter', F, look, up, flame_len=9)
    side = unit(np.cross(look, up))
    u2 = np.cross(side, look)
    E = F + look * 300 + side * 42 + u2 * 34
    ship('umbra-interceptor', E, unit(look + side * 0.3 + u2 * 0.1), unit(up + side * 0.9), flame_len=12)
    ship('umbra-fighter', F + look * 620 - side * 120 + u2 * 70, unit(look - side * 0.5), unit(up - side), flame_len=12)
    bolts(F + look * 50, E - side * 9, 'h', 3)
    sun((-0.75, -0.15, 0.62), (0.55, 0.80, 0.95), 1.3, 0.03)
    lamp(F - look * 30 + side * 30 + u2 * 45, (0.8, 0.88, 1.0), 2.0e5, 12)
    cam, lk, cu = chase(F, look, up, 24, 6.5)
    return dict(cam_pos=cam, look=lk, up=cu, fov=74, far=40000)


SHOTS = {'wow': wow, 'play': play}
