"""Mesh building in game space: metres, +X right, +Y up, forward -Z.

Every part is a Blender object with these attributes, which the bake reads:
  mat  (face, int)      material id, see paint.MATS
  dens (face, float)    texel density relative to the hull
  node (face, int)      index of the exported node the face belongs to
  pc   (corner, vec2)   panel coordinates in metres: along the part, around the part
"""
import math
import random

import bmesh
import bpy
import numpy as np

PI = math.pi


def to_blender(p):
    """Game (x, y, z) to Blender (x, -z, y): the glTF exporter undoes this."""
    p = np.asarray(p, dtype=float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], axis=-1)


def unit(v):
    v = np.asarray(v, dtype=float)
    return v / max(1e-9, np.linalg.norm(v))


def interp(keys, x):
    """Smooth monotone interpolation of rows [x, a, b, ...] (PCHIP)."""
    k = np.asarray(sorted(keys, key=lambda r: r[0]), dtype=float)
    xs, ys = k[:, 0], k[:, 1:]
    x = np.clip(np.atleast_1d(np.asarray(x, dtype=float)), xs[0], xs[-1])
    h = np.diff(xs)[:, None]
    d = np.diff(ys, axis=0) / h
    m = np.zeros_like(ys)
    m[0], m[-1] = d[0], d[-1]
    if len(xs) > 2:
        w1, w2 = 2 * h[1:] + h[:-1], h[1:] + 2 * h[:-1]
        same = d[1:] * d[:-1] > 0
        with np.errstate(divide='ignore', invalid='ignore'):
            hm = (w1 + w2) / (w1 / d[:-1] + w2 / d[1:])
        m[1:-1] = np.where(same, hm, 0)
    i = np.clip(np.searchsorted(xs, x, side='right') - 1, 0, len(xs) - 2)
    hh = h[i]
    t = ((x - xs[i])[:, None]) / hh
    return ((1 + 2 * t) * (1 - t) ** 2 * ys[i] + t * (1 - t) ** 2 * hh * m[i]
            + t * t * (3 - 2 * t) * ys[i + 1] + t * t * (t - 1) * hh * m[i + 1])


class Ship:
    """Collects parts. `nodes` maps an exported node name to its pivot in game space."""

    def __init__(self, name, seed=1):
        self.name = name
        self.rng = random.Random(seed)
        self.parts = []
        self.glass = []
        self.kept = []        # parts the triangle budget may not touch
        self.keeping = False
        self.nodes = [('body', (0, 0, 0))]
        self.empties = []
        self.node_props = {}
        self._node = 0

    def node(self, name, pivot=(0, 0, 0), **props):
        """Parts made after this call belong to this exported node. props go to its glTF extras (boost_turn, boost_shift)."""
        self.node_props.setdefault(name, dict(props, key=name))
        for i, (n, _) in enumerate(self.nodes):
            if n == name:
                self._node = i
                return
        self.nodes.append((name, tuple(pivot)))
        self._node = len(self.nodes) - 1

    def empty(self, name, pos, **props):
        self.empties.append((name, tuple(pos), props))

    # ------------------------------------------------------------ raw mesh

    def mesh(self, verts, faces, pc=None, mat=0, dens=1.0, smooth=32, bevel=0.0, segs=1,
             fix=True, glass=False, face_mat=None, keep=False):
        me = bpy.data.meshes.new('part')
        me.from_pydata(to_blender(verts).tolist(), [], [list(map(int, f)) for f in faces])
        me.validate()
        ob = bpy.data.objects.new('part', me)
        bpy.context.scene.collection.objects.link(ob)
        a = me.attributes.new('mat', 'INT', 'FACE')
        a.data.foreach_set('value', list(face_mat) if face_mat is not None else [mat] * len(me.polygons))
        a = me.attributes.new('dens', 'FLOAT', 'FACE')
        a.data.foreach_set('value', [dens] * len(me.polygons))
        a = me.attributes.new('node', 'INT', 'FACE')
        a.data.foreach_set('value', [self._node] * len(me.polygons))
        a = me.attributes.new('pc', 'FLOAT_VECTOR', 'CORNER')
        if pc is None:
            pc = self._boxmap(verts, faces)
        flat = np.zeros((len(me.loops), 3), dtype=np.float32)
        flat[:, :2] = np.asarray(pc, dtype=np.float32).reshape(-1, 2)
        a.data.foreach_set('vector', flat.ravel())
        if fix or bevel > 0:
            bm = bmesh.new()
            bm.from_mesh(me)
            if fix:
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            if bevel > 0:
                edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(28)]
                bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, profile=0.5,
                                affect='EDGES', clamp_overlap=True)
            bm.to_mesh(me)
            bm.free()
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        me.set_sharp_from_angle(angle=math.radians(smooth))
        (self.glass if glass else self.kept if keep or self.keeping else self.parts).append(ob)
        return ob

    @staticmethod
    def _boxmap(verts, faces):
        v = np.asarray(verts, dtype=float)
        out = []
        for f in faces:
            p = v[list(f)]
            n = np.abs(np.cross(p[1] - p[0], p[2] - p[0]))
            k = int(np.argmax(n))
            uv = p[:, [2, 1]] if k == 0 else p[:, [2, 0]] if k == 1 else p[:, [0, 1]]
            out.extend((uv + 37.0 + 11.0 * k).tolist())
        return out

    def mirror(self, fn):
        """Call fn(side) for side -1 (port) and +1 (starboard)."""
        return fn(-1), fn(1)

    # ------------------------------------------------------------ primitives

    def grid(self, pts, pc, closed=False, cap=(False, False), **kw):
        """Quad skin over pts[i][j]. With closed, j wraps round. pc has the same layout (one extra j when closed)."""
        m, n = pts.shape[:2]
        verts = pts.reshape(-1, 3)
        faces, cc = [], []
        for i in range(m - 1):
            for j in range(n if closed else n - 1):
                k = (j + 1) % n
                faces.append((i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j))
                cc += [pc[i, j], pc[i, j + 1], pc[i + 1, j + 1], pc[i + 1, j]]
        for e, i in ((0, 0), (1, m - 1)):
            if cap[e]:
                f = [i * n + j for j in range(n)]
                faces.append(f if e else f[::-1])
                q = verts[faces[-1]]
                cc += [(a[0] + 60, a[1] + 60) for a in q]
        return self.mesh(verts, faces, pc=cc, **kw)

    def box(self, c, size, rot=(0, 0, 0), taper=(1, 1), bevel=0.015, **kw):
        """rot is XYZ Euler in game space; taper scales the +Z end in x and y."""
        s = np.asarray(size, dtype=float) / 2
        v = np.array([[x, y, z] for z in (-1, 1) for y in (-1, 1) for x in (-1, 1)], dtype=float)
        v[4:, 0] *= taper[0]
        v[4:, 1] *= taper[1]
        v = v * s @ rot_matrix(rot).T + np.asarray(c, dtype=float)
        f = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
        return self.mesh(v, f, bevel=min(bevel, 0.4 * min(size)), **kw)

    def lathe(self, prof, c=(0, 0, 0), segs=20, squash=1.0, rot=(0, 0, 0), arc=None, **kw):
        """Revolve [(radius, z), ...] about the Z axis through c. Walls keep the order given (outside then inside)."""
        prof = np.asarray(prof, dtype=float)
        a0, a1 = arc if arc else (0, 2 * PI)
        n = segs + (1 if arc else 0)
        ang = np.linspace(a0, a1, segs + 1)
        length = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(prof, axis=0).T))])
        ring = np.stack([np.cos(ang), np.sin(ang) * squash], axis=1)
        p = np.zeros((len(prof), segs + 1, 3))
        p[..., 0] = prof[:, 0:1] * ring[None, :, 0]
        p[..., 1] = prof[:, 0:1] * ring[None, :, 1]
        p[..., 2] = prof[:, 1:2]
        p = p @ rot_matrix(rot).T + np.asarray(c, dtype=float)
        rmax = prof[:, 0].max()
        pc = np.zeros((len(prof), segs + 1, 2))
        pc[..., 0] = length[:, None] + 5
        pc[..., 1] = ang[None] * rmax + 9
        return self.grid(p[:, :n] if not arc else p, pc, closed=not arc, **kw)

    def tube(self, path, r, segs=8, **kw):
        """Pipe along a polyline."""
        path = np.asarray(path, dtype=float)
        t = np.gradient(path, axis=0)
        t /= np.linalg.norm(t, axis=1)[:, None]
        up = np.array([0, 1, 0]) if abs(t[0][1]) < 0.9 else np.array([1, 0, 0])
        rings, pc = [], []
        run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
        rr = np.broadcast_to(r, (len(path),))
        for i, p in enumerate(path):
            b = unit(np.cross(t[i], up))
            up = np.cross(b, t[i])
            a = np.linspace(0, 2 * PI, segs + 1)
            rings.append(p + rr[i] * (np.cos(a)[:segs, None] * b + np.sin(a)[:segs, None] * up))
            pc.append(np.stack([np.full(segs + 1, run[i]), a * rr[i]], axis=1))
        return self.grid(np.array(rings), np.array(pc), closed=True, cap=(True, True), **kw)

    def prism(self, poly, c, u, v, thick, taper=1.0, bevel=0.01, **kw):
        """Flat plate: 2D outline poly in the frame (u, v) at c, extruded by thick along u x v, both ways."""
        u, v = unit(u), unit(v)
        w = np.cross(u, v)
        poly = np.asarray(poly, dtype=float)
        mid = poly.mean(axis=0)
        n = len(poly)
        lo = [np.asarray(c) + a * u + b * v - w * thick / 2 for a, b in poly]
        hi = [np.asarray(c) + a * u + b * v + w * thick / 2 for a, b in (poly - mid) * taper + mid]
        f = [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
        f += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        return self.mesh(lo + hi, f, bevel=bevel, **kw)

    def wing(self, stations, n=8, sharp=0.45, tip=True, **kw):
        """
        Stations root to tip: (x, y, z_lead, chord, thickness). The section is a flat-sided
        lens with a blunt trailing edge. pc: span, chord.
        """
        st = np.asarray(stations, dtype=float)
        c = (1 - np.cos(np.linspace(0, PI, n))) / 2
        c = c ** 1.15
        half = np.clip(np.minimum((c / 0.32) ** sharp, 1), 0, 1) * np.where(c > 0.45, 1 - 0.8 * ((c - 0.45) / 0.55) ** 1.4, 1)
        ring_c = np.concatenate([c, c[::-1][:-1]])
        ring_h = np.concatenate([half, -half[::-1][:-1]])
        ring_h[0] = 0
        # Section normal: perpendicular to the span in the XY plane.
        span = np.gradient(st[:, :2], axis=0)
        span /= np.linalg.norm(span, axis=1)[:, None]
        run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(st[:, :2], axis=0), axis=1))])
        pts = np.zeros((len(st), len(ring_c), 3))
        pc = np.zeros((len(st), len(ring_c) + 1, 2))
        for i, (x, y, z, ch, th) in enumerate(st):
            nx, ny = -span[i][1], span[i][0]
            if ny < 0:
                nx, ny = -nx, -ny
            h = ring_h * th / 2
            pts[i, :, 0] = x + nx * h
            pts[i, :, 1] = y + ny * h
            pts[i, :, 2] = z + ring_c * ch
            pc[i, :-1, 0] = z + ring_c * ch + np.where(np.arange(len(ring_c)) >= n, 200, 0)
            pc[i, -1, 0] = z + 200
            pc[i, :, 1] = run[i] + 20
        return self.grid(pts, pc, closed=True, cap=(True, tip), **kw)

    def finish_objects(self):
        return self.parts


def rot_matrix(r):
    x, y, z = r
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


class Loft:
    """
    A body lofted along Z from superellipse sections.
    keys rows: z, half width, top height, bottom height, centre y, top exponent, bottom exponent[, centre x]
    Angles: 0 is +X (starboard), pi/2 the top, -pi/2 the belly.
    """

    def __init__(self, ship, keys, stations=30, segs=32, cuts=(), a_range=None, seam=-PI / 2, **kw):
        self.seam = seam     # where the closed skin starts; keep it away from cuts
        self.ship, self.kw, self.cuts = ship, kw, cuts
        self.keys = [list(k) + [0.0] * (8 - len(k)) for k in keys]
        zs = [k[0] for k in self.keys]
        self.z0, self.z1 = min(zs), max(zs)
        self.a_range = a_range
        # Even spacing plus every key and cut edge, so shapes stay exact there.
        base = np.linspace(self.z0, self.z1, stations)
        hard = sorted(set(zs) | {z for c in cuts for z in c[:2]})
        self.zs = self._merge(base, hard, (self.z1 - self.z0) / stations * 0.45)
        a0, a1 = a_range if a_range else (seam, seam + 2 * PI)
        ha = sorted({a0, a1} | {self._wrap(a) for c in cuts for a in c[2:4]})
        self.angles = self._merge(np.linspace(a0, a1, segs + 1), ha, (a1 - a0) / segs * 0.45)
        rows = interp(self.keys, np.linspace(self.z0, self.z1, 40))
        i = int(np.argmax(rows[:, 0] + rows[:, 1] + rows[:, 2]))
        a = np.linspace(a0, a1, 400)
        p = self._section(rows[i:i + 1], a)[0]
        self._ga = a
        self._gl = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])

    def _wrap(self, a):
        return a + 2 * PI if a < self.seam - 1e-6 else a

    @staticmethod
    def _merge(base, hard, gap):
        keep = [b for b in base if min(abs(b - h) for h in hard) > gap]
        return np.array(sorted(keep + list(hard)))

    @staticmethod
    def _section(rows, a):
        c, s = np.cos(a)[None], np.sin(a)[None]
        hw, top, bot, cy, nt, nb, cx = (rows[:, k:k + 1] for k in range(7))
        n = np.where(s >= 0, nt, nb)
        x = cx + hw * np.sign(c) * np.abs(c) ** (2 / n)
        y = cy + np.where(s >= 0, top, bot) * np.sign(s) * np.abs(s) ** (2 / n)
        return np.stack([x, y], axis=-1)

    def at(self, z, a, lift=0.0):
        """Surface point at station z and angle a, lifted along the normal."""
        p = self._pts(np.atleast_1d(float(z)), np.atleast_1d(float(a)))[0, 0]
        return p + self.normal(z, a) * lift if lift else p

    def _pts(self, z, a):
        sec = self._section(interp(self.keys, z), a)
        return np.concatenate([sec, np.broadcast_to(z[:, None, None], sec.shape[:2] + (1,))], axis=-1)

    def normal(self, z, a):
        e = 1e-3
        za = np.clip(np.array([z - e, z + e], dtype=float), self.z0, self.z1)
        q = self._pts(np.array([za[0], za[1]]), np.array([a - e, a + e]))
        du = q[1].mean(axis=0) - q[0].mean(axis=0)
        dv = q[:, 1].mean(axis=0) - q[:, 0].mean(axis=0)
        return unit(np.cross(dv, du))

    def _pc(self, z, a):
        t = np.interp(a, self._ga, self._gl)
        if self.a_range is None:
            under, over = a < self._ga[0] - 1e-6, a > self._ga[-1] + 1e-6
            t = np.where(under, np.interp(a + 2 * PI, self._ga, self._gl) - self._gl[-1], t)
            t = np.where(over, np.interp(a - 2 * PI, self._ga, self._gl) + self._gl[-1], t)
        out = np.zeros((len(z), len(a), 2))
        out[..., 0] = z[:, None]
        out[..., 1] = t[None]
        return out

    def build(self, cap=(True, True), cut_mat=3, cut_dens=1.0):
        zs, an = self.zs, self.angles
        closed = self.a_range is None
        p = self._pts(zs, an)
        pc = self._pc(zs, an)
        m, n = len(zs), len(an)
        verts = [tuple(q) for q in p.reshape(-1, 3)]
        faces, cc, mats = [], [], []
        idx = lambda i, j: i * n + (j % (n - 1) if closed else j)
        hole = np.zeros((m - 1, n - 1), dtype=int)
        zm, am = (zs[1:] + zs[:-1]) / 2, (an[1:] + an[:-1]) / 2
        for k, c in enumerate(self.cuts):
            a0, a1 = self._wrap(c[2]), self._wrap(c[3])
            hole[np.ix_((zm > c[0]) & (zm < c[1]), (am > a0) & (am < a1))] = k + 1
        mat = self.kw.get('mat', 0)
        for i in range(m - 1):
            for j in range(n - 1):
                if hole[i, j]:
                    continue
                faces.append((idx(i, j), idx(i, j + 1), idx(i + 1, j + 1), idx(i + 1, j)))
                cc += [pc[i, j], pc[i, j + 1], pc[i + 1, j + 1], pc[i + 1, j]]
                mats.append(mat)
        if closed:
            for e, i in ((0, 0), (1, m - 1)):
                if cap[e]:
                    f = [idx(i, j) for j in range(n - 1)]
                    f = f if e else f[::-1]
                    faces.append(f)
                    cc += [(verts[q][0] + 60, verts[q][1] + 60) for q in f]
                    mats.append(mat)
        kw = dict(self.kw)
        kw.pop('mat', None)
        ob = self.ship.mesh(verts, faces, pc=cc, face_mat=mats, fix=not (self.a_range or len(self.cuts)), **kw)
        for k, c in enumerate(self.cuts):
            self._recess(k + 1, hole, c, cut_mat, cut_dens)
        return ob

    def _recess(self, k, hole, c, mat, dens):
        """Walls and floor of a cut: (z0, z1, a0, a1, depth)."""
        ii, jj = np.where(hole == k)
        i0, i1, j0, j1 = ii.min(), ii.max() + 1, jj.min(), jj.max() + 1
        zs, an = self.zs[i0:i1 + 1], self.angles[j0:j1 + 1]
        top = self._pts(zs, an)
        am = (an[0] + an[-1]) / 2
        n = self.normal((zs[0] + zs[-1]) / 2, am)
        n = unit([n[0], n[1], 0])
        floor = top - n * c[4]
        rows = [top[0:1] + (floor[0:1] - top[0:1]) * 0, floor, top[-1:]]
        g = np.concatenate(rows, axis=0)
        left, right = g.copy(), g.copy()
        left[:, 1:] = 0
        full = np.concatenate([np.concatenate([top[:1, :1], top[:, :1], top[-1:, :1]])[:, :], g,
                               np.concatenate([top[:1, -1:], top[:, -1:], top[-1:, -1:]])], axis=1)
        pc = np.zeros(full.shape[:2] + (2,))
        pc[..., 0] = full[..., 2] + 80
        pc[..., 1] = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(full[len(full) // 2], axis=0), axis=1))])[None] + 80
        self.ship.grid(full, pc, mat=mat, dens=dens, fix=False, smooth=30)

    def patch(self, z0, z1, a0, a1, lift=0.02, nz=6, na=6, inset=0.0, chamfer=0.012, base=-0.02, **kw):
        """
        A raised plate that follows the body between two stations and two angles.
        Its rim is chamfered and its skirt sinks to `base` below the surface.
        """
        zs = np.linspace(z0, z1, nz)
        an = np.linspace(a0, a1, na)
        if inset:  # clipped corners would need n-gons; a plain taper reads as well
            pass
        p = self._pts(zs, an)
        nrm = np.array([[self.normal(z, a) for a in an] for z in zs])
        pcg = self._pc(zs, an)
        top = p + nrm * lift
        rim = p + nrm * (lift - chamfer)
        skirt = p + nrm * base
        # Pull the top face in by the chamfer.
        zz = np.clip(np.linspace(z0, z1, nz), z0 + chamfer, z1 - chamfer)
        q = self._pts(zz, an)
        top = q + nrm * lift
        rows = [skirt[:1], rim[:1], top, rim[-1:], skirt[-1:]]
        pcs = [pcg[:1], pcg[:1], pcg, pcg[-1:], pcg[-1:]]
        g = np.concatenate(rows)
        pg = np.concatenate(pcs)

        def side(j, dj):
            col = np.concatenate([skirt[:1, j:j + 1], rim[:1, j:j + 1], rim[:, j:j + 1], rim[-1:, j:j + 1], skirt[-1:, j:j + 1]])
            col2 = np.concatenate([skirt[:1, j:j + 1], skirt[:1, j:j + 1], skirt[:, j:j + 1], skirt[-1:, j:j + 1], skirt[-1:, j:j + 1]])
            return col2, col
        l2, l1 = side(0, 1)
        r2, r1 = side(na - 1, -1)
        full = np.concatenate([l2, l1, g, r1, r2], axis=1)
        pf = np.concatenate([pg[:, :1], pg[:, :1], pg, pg[:, -1:], pg[:, -1:]], axis=1)
        kw.setdefault('mat', 0)
        ob = self.ship.grid(full, pf, fix=False, **kw)
        clean(ob)
        return ob

    def frame(self, z, a):
        """(origin, along, around, normal) at a surface point, for placing equipment."""
        n = self.normal(z, a)
        along = unit(np.array([0, 0, 1.0]) - n * n[2])
        return self.at(z, a), along, np.cross(n, along), n


def clean(ob, dist=1e-4):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=dist)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.set_sharp_from_angle(angle=math.radians(32))


def triangles(obs):
    return sum(len(p.vertices) - 2 for o in obs for p in o.data.polygons)
