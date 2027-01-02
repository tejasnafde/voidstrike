"""
Shared kit for the location pictures. Blender space: metres, Z up. A ship's nose is +Y.
Nothing is downloaded: shapes and surfaces come from noise, ships from public/models (see unpack.mjs).
"""
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

from noise import fbm, smooth, unit, value, worley  # noqa: F401 (re-exported to the scenes)

MODELS = os.environ.get('VS_MODELS', 'models-plain')
HELIOS, UMBRA = (0.08, 0.55, 1.0), (1.0, 0.10, 0.045)
rng = np.random.default_rng(7)


# ------------------------------------------------------------------ meshes

def mesh(name, verts, faces, mat, smooth_shade=True, attrs=None, uv=None):
    """faces: (n, 3) or (n, 4) array. attrs: name -> value per corner point."""
    verts = np.asarray(verts, np.float32).reshape(-1, 3)
    faces = np.asarray(faces, np.int32)
    n, k = faces.shape
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.ravel())
    me.loops.add(n * k)
    me.loops.foreach_set('vertex_index', faces.ravel())
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(0, n * k, k, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.full(n, smooth_shade))
    for key, val in (attrs or {}).items():
        val = np.asarray(val, np.float32)
        if val.ndim == 1:
            me.attributes.new(key, 'FLOAT', 'POINT').data.foreach_set('value', val)
        else:
            me.attributes.new(key, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', val.ravel())
    if uv is not None:
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32)[faces.ravel()].ravel())
    me.update(calc_edges=True)
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    print('MESH', name, len(verts), 'points', n, 'faces', flush=True)
    return ob


def grid_faces(m, n, wrap_u=False, wrap_v=False):
    i = np.arange(m * n).reshape(m, n)
    if wrap_u:
        i = np.vstack([i, i[:1]])
    if wrap_v:
        i = np.hstack([i, i[:, :1]])
    return np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 4)


def grid(name, P, mat, smooth_shade=True, attrs=None, wrap_u=False, wrap_v=False):
    m, n = P.shape[:2]
    return mesh(name, P.reshape(-1, 3), grid_faces(m, n, wrap_u, wrap_v), mat, smooth_shade, {k: v.reshape(m * n, *v.shape[2:]) for k, v in (attrs or {}).items()})


def grid_normals(P):
    return unit(np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1)))


def frame(t, up=(0, 0, 1)):
    """Side and up vectors for tangents t (n, 3)."""
    s = np.cross(t, np.broadcast_to(np.asarray(up, float), t.shape))
    s = unit(s)
    return s, np.cross(s, t)


def spline(pts, n):
    """Catmull-Rom through pts, n samples even in parameter."""
    p = np.asarray(pts, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    u = np.linspace(0, len(p) - 3 - 1e-9, n)
    i = u.astype(int)
    f = (u - i)[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f ** 2 + (3 * b - 3 * c + d - a) * f ** 3)


def sweep(name, path, rx, ry, mat, seg=24, bump=0.0, bump_size=100.0, seed=0, up=(0, 0, 1), attrs=None, power=2.0, smooth_shade=True):
    """A closed tube along path. rx, ry: half width and height per sample. power > 2 squares it off."""
    path = np.asarray(path, float)
    t = unit(np.gradient(path, axis=0))
    s, u = frame(t, up)
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    c, d = np.cos(a), np.sin(a)
    k = (np.abs(c) ** power + np.abs(d) ** power) ** (-1 / power)
    rx, ry = np.broadcast_to(rx, len(path)), np.broadcast_to(ry, len(path))
    off = s[:, None] * (c * k)[None, :, None] * rx[:, None, None] + u[:, None] * (d * k)[None, :, None] * ry[:, None, None]
    P = path[:, None] + off
    if bump:
        P = P + unit(off) * (fbm(P / bump_size, 4, seed) * bump)[..., None]
    at = {k2: np.repeat(np.asarray(v)[:, None], seg, 1) for k2, v in (attrs or {}).items()}
    return grid(name, P, mat, smooth_shade, at, wrap_v=True)


def surface_nets(f, lo, hi, cell, chunk=True):
    """Mesh of the field f(p) = 0 (negative inside) in the box lo..hi."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    xs = [lo[a] + np.arange(n[a]) * cell for a in range(3)]
    vol = np.empty(n, np.float32)
    Y, Z = np.meshgrid(xs[1], xs[2], indexing='ij')
    for i in range(0, n[0], 8):
        X = xs[0][i:i + 8]
        p = np.stack([np.broadcast_to(X[:, None, None], (len(X), *Y.shape)), np.broadcast_to(Y, (len(X), *Y.shape)), np.broadcast_to(Z, (len(X), *Y.shape))], -1)
        vol[i:i + 8] = f(p)
    ins = vol < 0
    c = [(a, b, d) for a in (0, 1) for b in (0, 1) for d in (0, 1)]
    def corner(v, o):
        return v[o[0]:n[0] - 1 + o[0], o[1]:n[1] - 1 + o[1], o[2]:n[2] - 1 + o[2]]
    count = sum(corner(ins, o).astype(np.int8) for o in c)
    act = (count > 0) & (count < 8)
    cells = np.argwhere(act)
    idx = np.full(act.shape, -1, np.int64)
    idx[act] = np.arange(len(cells))
    vals = {o: corner(vol, o)[act] for o in c}
    acc, w = np.zeros((len(cells), 3)), np.zeros(len(cells))
    for a in range(3):
        for o in c:
            if o[a]:
                continue
            q = list(o)
            q[a] = 1
            v0, v1 = vals[o], vals[tuple(q)]
            cross = (v0 < 0) != (v1 < 0)
            t = np.where(cross, v0 / np.where(cross, v0 - v1, 1), 0)
            pos = np.repeat(np.array(o, float)[None], len(cells), 0)
            pos[:, a] = t
            acc += pos * cross[:, None]
            w += cross
    verts = lo + (cells + acc / w[:, None]) * cell
    faces = []
    for a in range(3):
        b, d = (a + 1) % 3, (a + 2) % 3
        s0 = [slice(None)] * 3
        s1 = [slice(None)] * 3
        s0[a], s1[a] = slice(0, -1), slice(1, None)
        ch = ins[tuple(s0)] != ins[tuple(s1)]
        e = np.argwhere(ch)
        e = e[(e[:, b] > 0) & (e[:, d] > 0) & (e[:, b] < n[b] - 1) & (e[:, d] < n[d] - 1)]
        flip = ins[tuple(e.T)]
        def at(db, dd):
            q = e.copy()
            q[:, b] -= db
            q[:, d] -= dd
            return idx[tuple(q.T)]
        F = np.stack([at(1, 1), at(0, 1), at(0, 0), at(1, 0)], -1)
        F = np.where(flip[:, None], F, F[:, ::-1])
        faces.append(F)
    return verts, np.vstack(faces)


_CUBE = np.array([[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], float)
_SIDES = np.array([[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7], [3, 2, 1, 0]])


def boxes(name, pos, half, X, Y, Z, mat, tone=None):
    """Many boxes in one mesh. pos (n,3), half (n,3), axes X, Y, Z (n,3). UV is in metres on each face."""
    n = len(pos)
    local = _CUBE[_SIDES]  # 6, 4, 3
    co = local[None] * half[:, None, None]
    P = pos[:, None, None] + co[..., :1] * X[:, None, None] + co[..., 1:2] * Y[:, None, None] + co[..., 2:] * Z[:, None, None]
    uv = np.empty((n, 6, 4, 2))
    for s, (a, b) in enumerate([(0, 2), (1, 2), (0, 2), (1, 2), (0, 1), (0, 1)]):
        uv[:, s, :, 0], uv[:, s, :, 1] = co[:, s, :, a], co[:, s, :, b]
    uv += (np.arange(n) % 977)[:, None, None, None] * 600.0
    tone = rng.random(n) if tone is None else tone
    F = np.arange(n * 24).reshape(-1, 4)
    top = np.zeros((n, 6, 4))
    top[:, 4] = 1
    return mesh(name, P, F, mat, False, {'tone': np.repeat(tone, 24), 'top': top.ravel()}, uv.reshape(-1, 2))


def dots(name, pos, size, color, mat):
    """Small lights: octahedra whose colour (already multiplied by brightness) is a corner attribute."""
    o = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
    f = np.array([[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]])
    n = len(pos)
    P = np.asarray(pos)[:, None] + o[None] * np.broadcast_to(size, n)[:, None, None]
    F = (f[None] + 6 * np.arange(n)[:, None, None]).reshape(-1, 3)
    return mesh(name, P, F, mat, False, {'glow': np.repeat(np.broadcast_to(color, (n, 3)), 6, 0)})


# --------------------------------------------------------------- materials

class Mat:
    """Thin helper over shader nodes."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.t = self.mat.node_tree
        self.t.nodes.clear()
        self.out = self.t.nodes.new('ShaderNodeOutputMaterial')
        self.pos = self.t.nodes.new('ShaderNodeNewGeometry').outputs['Position']

    def n(self, kind, props=None, **ins):
        node = self.t.nodes.new('ShaderNode' + kind)
        for k, v in (props or {}).items():
            setattr(node, k, v)
        for k, v in ins.items():
            key = int(k[1:]) if k[0] == 'i' and k[1:].isdigit() else k.replace('_', ' ')
            self.put(node.inputs[key], v)
        return node

    def put(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, sock)
        elif isinstance(v, (tuple, list)) and len(v) == 3 and sock.type == 'RGBA':
            sock.default_value = (*v, 1)
        else:
            sock.default_value = v

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        return self.n('Math', {'operation': op, 'use_clamp': clamp}, i0=a, i1=b, i2=c).outputs[0]

    def noise(self, size, detail=5, rough=0.55, at=None, stretch=None, kind='FBM', distort=0.0):
        v = at or self.pos
        k = stretch or (1, 1, 1)
        v = self.n('VectorMath', {'operation': 'MULTIPLY'}, i0=v, i1=tuple(x / size for x in k)).outputs[0]
        return self.n('TexNoise', {'noise_type': kind}, Vector=v, Scale=1.0, Detail=detail, Roughness=rough, Distortion=distort).outputs[0]

    def cells(self, size, feature='DISTANCE_TO_EDGE', at=None, stretch=None):
        k = stretch or (1, 1, 1)
        v = self.n('VectorMath', {'operation': 'MULTIPLY'}, i0=at or self.pos, i1=tuple(x / size for x in k)).outputs[0]
        return self.n('TexVoronoi', {'feature': feature}, Vector=v, Scale=1.0)

    def ramp(self, v, *stops):
        """stops: (position, colour or grey)."""
        r = self.n('ValToRGB', None, Fac=v)
        e = r.color_ramp.elements
        while len(e) < len(stops):
            e.new(0.5)
        for el, (p, c) in zip(e, stops):
            el.position = p
            el.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return r.outputs[0]

    def mix(self, f, a, b, mode='MIX'):
        m = self.n('Mix', {'data_type': 'RGBA', 'blend_type': mode})
        self.put(m.inputs[0], f)
        self.put(m.inputs[6], a)
        self.put(m.inputs[7], b)
        return m.outputs[2]

    def attr(self, name, out='Fac'):
        return self.n('Attribute', {'attribute_name': name}).outputs[out]

    def bump(self, h, dist, strength=1.0, normal=None):
        b = self.n('Bump', None, Strength=strength, Distance=dist, Height=h)
        if normal:
            self.put(b.inputs['Normal'], normal)
        return b.outputs[0]

    def surface(self, **k):
        b = self.n('BsdfPrincipled', None, **k)
        self.t.links.new(b.outputs[0], self.out.inputs[0])
        return self.mat


def glow(name, color, strength):
    m = Mat(name)
    m.put(m.out.inputs[0], m.n('Emission', None, Color=color, Strength=strength).outputs[0])
    return m.mat


def glow_attr(name='dots', strength=1.0):
    m = Mat(name)
    m.put(m.out.inputs[0], m.n('Emission', None, Color=m.attr('glow', 'Color'), Strength=strength).outputs[0])
    return m.mat


def flame(name, color, strength):
    """Soft burner plume: fades along its length and towards its edge."""
    m = Mat(name)
    face = m.math('POWER', m.math('SUBTRACT', 1.0, m.n('LayerWeight', None, Blend=0.5).outputs['Facing']), 1.6)
    f = m.math('MULTIPLY', face, m.math('POWER', m.attr('fade'), 2.0), clamp=True)
    hot = m.mix(m.math('POWER', f, 2.0), color, (1, 0.95, 0.9))
    e = m.n('Emission', None, Color=hot, Strength=strength)
    s = m.n('MixShader', None, i0=f)
    m.put(s.inputs[1], m.n('BsdfTransparent').outputs[0])
    m.put(s.inputs[2], e.outputs[0])
    m.put(m.out.inputs[0], s.outputs[0])
    return m.mat


def metal(name='metal', base=(0.16, 0.15, 0.15), rough=0.55, panel=14.0, lit=None, lit_strength=0.0, share=0.15, win=(7.0, 5.0)):
    """Built things: plates by UV in metres, and rows of lit windows when `lit` is a colour."""
    m = Mat(name)
    uv = m.n('UVMap').outputs[0]
    sep = m.n('SeparateXYZ', None, Vector=uv)
    u, v = sep.outputs[0], sep.outputs[1]
    def cell(a, w):
        q = m.math('DIVIDE', a, w)
        return m.math('FLOOR', q), m.math('FRACT', q)
    cu, fu = cell(u, panel)
    cv, fv = cell(v, panel * 0.6)
    tone = m.n('TexWhiteNoise', {'noise_dimensions': '3D'}, Vector=m.n('CombineXYZ', None, X=cu, Y=cv, Z=1.0).outputs[0]).outputs[0]
    seam = m.math('MINIMUM', m.math('GREATER_THAN', fu, 0.05), m.math('GREATER_THAN', fv, 0.08))
    dirt = m.noise(60, 4)
    k = m.math('MULTIPLY', m.math('ADD', 0.55, m.math('MULTIPLY', tone, 0.6)), m.math('ADD', 0.5, m.math('MULTIPLY', dirt, 1.0)))
    k = m.math('MULTIPLY', k, m.math('ADD', 0.45, m.math('MULTIPLY', seam, 0.55)))
    col = m.mix(1.0, base, m.n('CombineColor', None, Red=k, Green=k, Blue=k).outputs[0], 'MULTIPLY')
    ins = dict(Base_Color=col, Roughness=rough, Metallic=0.4)
    if lit:
        wu, xu = cell(u, win[0])
        wv, xv = cell(v, win[1])
        r = m.n('TexWhiteNoise', {'noise_dimensions': '3D'}, Vector=m.n('CombineXYZ', None, X=wu, Y=wv, Z=5.0).outputs[0]).outputs[0]
        block = m.n('TexWhiteNoise', {'noise_dimensions': '3D'}, Vector=m.n('CombineXYZ', None, X=m.math('FLOOR', m.math('DIVIDE', wu, 6.0)), Y=m.math('FLOOR', m.math('DIVIDE', wv, 4.0)), Z=9.0).outputs[0]).outputs[0]
        on = m.math('LESS_THAN', m.math('MULTIPLY', r, m.math('ADD', 0.25, m.math('MULTIPLY', block, 1.5))), share)
        on = m.math('MULTIPLY', on, m.math('MULTIPLY', m.math('LESS_THAN', xu, 0.6), m.math('LESS_THAN', xv, 0.5)))
        on = m.math('MULTIPLY', on, m.math('SUBTRACT', 1.0, m.attr('top')))
        on = m.math('MULTIPLY', on, m.math('ADD', 0.35, m.math('MULTIPLY', block, 1.3)))
        ins.update(Emission_Color=lit, Emission_Strength=m.math('MULTIPLY', on, lit_strength))
    return m.surface(**ins)


# -------------------------------------------------------------------- ships

def axes(fwd, up=(0, 0, 1)):
    """Rotation that takes the nose (+Y) to fwd with the roof near up."""
    y = Vector(fwd).normalized()
    x = y.cross(Vector(up)).normalized()
    z = x.cross(y)
    return Matrix((x, y, z)).transposed()


_cones = {}


def _plume(parent, at, radius, length, color, strength, key):
    """A cone and a hot disc behind an engine. at: local glTF place turned to Blender axes."""
    if key not in _cones:
        t = np.linspace(0, 1, 14)
        r = (1 - t) ** 0.7 * (1 + 0.25 * np.sin(t * 9) * (1 - t))
        a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
        P = np.stack([r[:, None] * np.cos(a), np.repeat(-t[:, None], 20, 1), r[:, None] * np.sin(a)], -1)
        ob = grid('plume', P, flame('flame' + key, color, strength), True, {'fade': np.repeat(1 - t[:, None], 20, 1)}, wrap_v=True)
        ob2 = mesh('burner', np.stack([0.92 * np.cos(a), np.full(20, 0.02), 0.92 * np.sin(a)], -1), np.stack([np.zeros(18, int), np.arange(1, 19), np.arange(2, 20)], -1), glow('hot' + key, tuple(0.45 + 0.55 * c for c in color), strength * 2.2), False)
        _cones[key] = (ob.data, ob2.data)
        bpy.data.objects.remove(ob)
        bpy.data.objects.remove(ob2)
    for me, s in zip(_cones[key], ((radius, length, radius), (radius, 1, radius))):
        o = bpy.data.objects.new('fx', me)
        bpy.context.collection.objects.link(o)
        o.parent = parent
        o.location = at
        o.scale = s
        o.visible_shadow = False
        o.visible_diffuse = False


_lib = {}


def ship(kind, pos, fwd, up=(0, 0, 1), flame_len=None, power=1.0, scale=1.0):
    """kind: helios-fighter, umbra-capital and so on. Returns its parent empty."""
    if kind not in _lib:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, kind + '.glb'))
        bpy.context.view_layer.update()
        _lib[kind] = [o for o in bpy.data.objects if o not in before]
        for o in _lib[kind]:
            o.hide_render = True
    root = bpy.data.objects.new(kind, None)
    bpy.context.collection.objects.link(root)
    place = Matrix.Translation(Vector(pos)) @ axes(fwd, up).to_4x4() @ Matrix.Scale(scale, 4)
    root.matrix_world = place
    helios = kind.startswith('helios')
    color = HELIOS if helios else UMBRA
    cap = kind.endswith('capital')
    for o in _lib[kind]:
        if o.type == 'MESH' and not o.name.startswith('lod1'):
            c = bpy.data.objects.new(o.name + '.i', o.data)
            bpy.context.collection.objects.link(c)
            c.parent = root
            c.matrix_parent_inverse = Matrix.Identity(4)
            c.matrix_basis = o.matrix_world
        if o.name.split('.')[0] == 'engine' and not cap:
            r = float(o.get('radius', 0.5))
            p = o.matrix_world.translation
            _plume(root, p, r, flame_len or r * 13, color, 26 * power, 'fh' if helios else 'fu')
    if cap:
        for x in (-62, 0, 62):
            _plume(root, (x, -379, 0), 20.6, 190, color, 12 * power, 'ch' if helios else 'cu')
        for x in (-60, 0, 60):
            lamp(place @ Vector((x, 40, 27)), (1.0, 0.72, 0.42) if helios else (1.0, 0.36, 0.14), 9e5 * power, 12)
        # Running lights along the flank, so the hull reads in the dark.
        g = bpy.data.materials.get('run') or glow_attr('run')
        q = np.array([(s * 101, y, z) for s in (-1, 1) for y in np.arange(-300, 160, 46) for z in (-44, 44)], float)
        R = np.array(place)
        dots('runlights', q @ R[:3, :3].T + R[:3, 3], 1.5, np.array((1.0, 0.75, 0.45) if helios else (1.0, 0.25, 0.1)) * 26, g)
    return root


def hull(name, center, size, mat, seed, points=26, stretch=(1, 1, 1), turn=None, flat=True):
    """A broken slab: the convex hull of random points. Cheap to draw and to collide with."""
    import bmesh
    r = np.random.default_rng(seed)
    p = unit(r.normal(size=(points, 3))) * r.uniform(0.75, 1.0, (points, 1)) * np.array(stretch) * size
    if turn is None:
        turn = Matrix.Rotation(r.uniform(0, 6.28), 3, Vector(unit(r.normal(size=3))))
    bm = bmesh.new()
    for q in p:
        bm.verts.new(Vector(center) + turn @ Vector(q))
    res = bmesh.ops.convex_hull(bm, input=bm.verts)
    bmesh.ops.delete(bm, geom=[g for g in res['geom_interior'] if isinstance(g, bmesh.types.BMVert)], context='VERTS')
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.polygons.foreach_set('use_smooth', np.full(len(me.polygons), not flat))
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    return o


def lamp(pos, color, watts, radius=1.0):
    d = bpy.data.lights.new('lamp', 'POINT')
    d.color, d.energy, d.shadow_soft_size = color, watts, radius
    o = bpy.data.objects.new('lamp', d)
    o.location = pos
    bpy.context.collection.objects.link(o)
    return o


def area(pos, target, color, watts, size):
    d = bpy.data.lights.new('area', 'AREA')
    d.shape, d.color, d.energy, d.size = 'DISK', color, watts, size
    o = bpy.data.objects.new('area', d)
    o.location = pos
    o.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)
    return o


def sun(direction_to_sun, color, strength, angle=0.01):
    d = bpy.data.lights.new('sun', 'SUN')
    d.color, d.energy, d.angle = color, strength, angle
    o = bpy.data.objects.new('sun', d)
    o.rotation_euler = Vector(direction_to_sun).to_track_quat('Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)
    return o


def bolts(a, b, team, n=4, length=26, width=0.35, spread=3.0):
    """Laser bolts on the way from a to b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    mat = bpy.data.materials.get('bolt' + team) or glow('bolt' + team, (0.25, 0.75, 1.0) if team == 'h' else (1.0, 0.16, 0.06), 60)
    for i in range(n):
        for s in (-1, 1):
            side = unit(np.cross(d, (0, 0, 1))) * s * spread
            p = a + d * np.linalg.norm(b - a) * (i + 0.5) / n + side
            sweep('bolt', np.linspace(p, p + d * length, 6), width * np.array([.2, .9, 1, 1, .9, .2]), width * np.array([.2, .9, 1, 1, .9, .2]), mat, 8)


def chase(pos, fwd, up=(0, 0, 1), back=26.0, high=6.0, side=0.0):
    """Camera place and look vector behind a fighter, like the game's chase camera."""
    R = axes(fwd, up)
    p = Vector(pos) + R @ Vector((side, -back, high))
    return p, R @ Vector((0, 1, -0.035)), R @ Vector((0, 0, 1))


# ------------------------------------------------------------------- render

def setup(ambient=(0.01, 0.01, 0.012), glow_dir=None, glow_color=None, glow_power=3.0):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    w = bpy.data.worlds.new('w')
    bpy.context.scene.world = w
    w.use_nodes = True
    t = w.node_tree
    bg = t.nodes['Background']
    bg.inputs[0].default_value = (*ambient, 1)
    bg.inputs[1].default_value = 1
    if glow_dir:
        co = t.nodes.new('ShaderNodeTexCoord')
        dot = t.nodes.new('ShaderNodeVectorMath')
        dot.operation = 'DOT_PRODUCT'
        dot.inputs[1].default_value = Vector(glow_dir).normalized()
        t.links.new(co.outputs['Generated'], dot.inputs[0])
        r = t.nodes.new('ShaderNodeMapRange')
        r.inputs[1].default_value = -0.3
        t.links.new(dot.outputs['Value'], r.inputs[0])
        pw = t.nodes.new('ShaderNodeMath')
        pw.operation = 'POWER'
        pw.inputs[1].default_value = glow_power
        t.links.new(r.outputs[0], pw.inputs[0])
        mx = t.nodes.new('ShaderNodeMix')
        mx.data_type = 'RGBA'
        mx.inputs[6].default_value = (*ambient, 1)
        mx.inputs[7].default_value = (*glow_color, 1)
        t.links.new(pw.outputs[0], mx.inputs[0])
        t.links.new(mx.outputs[2], bg.inputs[0])


def shoot(out, cam_pos, look, up=(0, 0, 1), fov=66.0, far=60000.0, samples=48, scale=1.0, bounces=3):
    """Renders and writes out.npz: colour, cover, distance and the camera. fov is vertical, as in the game."""
    sc = bpy.context.scene
    cam = bpy.data.cameras.new('cam')
    cam.sensor_fit = 'VERTICAL'
    cam.angle = math.radians(fov)
    cam.clip_start, cam.clip_end = 0.5, 400000
    o = bpy.data.objects.new('cam', cam)
    o.matrix_world = Matrix.Translation(Vector(cam_pos)) @ (axes(look, up) @ Matrix.Rotation(math.pi / 2, 3, 'X')).to_4x4()
    bpy.context.collection.objects.link(o)
    sc.camera = o
    sc.render.engine = 'CYCLES'
    sc.render.resolution_x, sc.render.resolution_y = int(1600 * scale), int(900 * scale)
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = True
    sc.view_layers[0].use_pass_mist = True
    sc.world.mist_settings.start = 0
    sc.world.mist_settings.depth = far
    sc.world.mist_settings.falloff = 'LINEAR'
    c = sc.cycles
    c.device = 'CPU'
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.02
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    c.max_bounces = bounces
    c.transparent_max_bounces = 16
    c.sample_clamp_indirect = 8
    c.caustics_reflective = c.caustics_refractive = False
    sc.render.image_settings.file_format = 'OPEN_EXR_MULTILAYER'
    sc.render.image_settings.color_depth = '32'
    exr = os.path.abspath(out + '.exr')
    sc.render.filepath = exr
    bpy.ops.render.render(write_still=True)
    import OpenImageIO as oiio
    f = oiio.ImageInput.open(exr)
    s = f.spec()
    px = np.asarray(f.read_image(0, 0, 0, s.nchannels, 'float')).reshape(s.height, s.width, s.nchannels)
    names = list(s.channelnames)
    print('CHANNELS', names)
    pick = lambda e: next(i for i, n in enumerate(names) if n.endswith(e))  # noqa: E731
    rgb = px[..., [pick('Combined.R'), pick('Combined.G'), pick('Combined.B')]]
    a = np.clip(px[..., pick('Combined.A')], 0, 1)
    mist = px[..., next(i for i, n in enumerate(names) if 'Mist' in n)]
    d = np.where(a > 0.004, (mist - (1 - a)) / np.maximum(a, 0.004), 1.0)
    R = np.array(axes(look, up))
    np.savez_compressed(out + '.npz', rgb=np.minimum(rgb, 6e4).astype(np.float16), a=a.astype(np.float16), dist=(np.clip(d, 0, 1) * far).astype(np.float32),
                        cam=np.array(cam_pos, float), R=R, fov=np.float64(fov))
    os.remove(exr)
    print('SHOT', out, rgb.shape, 'mean', rgb.mean(), flush=True)
