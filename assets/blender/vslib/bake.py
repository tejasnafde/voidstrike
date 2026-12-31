"""Join, unwrap and bake a ship's surface data into numpy arrays."""
import hashlib
import math
import os
import tempfile
import time

import bpy
import numpy as np

SHIFT = 500.0


def select(obs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]


def join(obs, name):
    select(obs)
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    return ob


def cull_hidden(ob, rays=40, reach=5.0):
    """Delete faces no ray can leave from: parts sunk inside other parts. Saves triangles and texture space."""
    import bmesh
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    tree = BVHTree.FromBMesh(bm)
    k = np.arange(rays) + 0.5
    th, z = k * 2.399963, 1 - k / rays * 0.98
    r = np.sqrt(1 - z * z)
    hemi = np.stack([np.cos(th) * r, np.sin(th) * r, z], 1)
    dead = []
    for f in bm.faces:
        n = f.normal
        if n.length < 0.5:
            dead.append(f)
            continue
        t = n.orthogonal().normalized()
        b = n.cross(t)
        c = f.calc_center_median()
        spots = [c + n * 0.004] + [v.co.lerp(c, 0.12) + n * 0.004 for v in f.verts]
        spots += [(v.co + f.verts[i - 1].co).lerp(c * 2, 0.1) / 2 + n * 0.004 for i, v in enumerate(f.verts)]
        # Sample long faces along their length too.
        if any(tree.ray_cast(p, Vector(t * h[0] + b * h[1] + n * h[2]), reach)[0] is None for p in spots for h in hemi):
            continue
        dead.append(f)
    count = len(dead)
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    return count


def flatten(ob, degrees=1.2):
    """Merge coplanar faces: the bakes carry the detail, so flat areas need no grid."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    before = sum(len(f.verts) - 2 for f in bm.faces)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(degrees), use_dissolve_boundaries=False,
                             verts=bm.verts, edges=bm.edges, delimit={'SHARP'})
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    after = sum(len(f.verts) - 2 for f in bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return before - after


def budget(ob, limit):
    """Collapse the cheapest edges until the mesh fits its triangle budget."""
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n <= limit:
        return 0
    d = ob.modifiers.new('d', 'DECIMATE')
    d.ratio = limit / n
    d.use_collapse_triangulate = True
    select([ob])
    bpy.ops.object.modifier_apply(modifier='d')
    ob.data.validate()
    return n - sum(len(p.vertices) - 2 for p in ob.data.polygons)


def unwrap(ob, angle=62, margin=0.0014):
    """Smart projection, then islands scaled to equal density times the `dens` attribute, then packed."""
    me = ob.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.uv_layers.new(name='UVMap')
    select([ob])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=0.0, area_weight=0.6,
                             correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    n = len(me.loops)
    uv = np.zeros(n * 2, dtype=np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    dens = np.zeros(len(me.polygons), dtype=np.float32)
    me.attributes['dens'].data.foreach_get('value', dens)
    # Islands never span two densities: parts are separate shells.
    start = np.zeros(len(me.polygons), dtype=np.int32)
    total = np.zeros(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get('loop_start', start)
    me.polygons.foreach_get('loop_total', total)
    uv *= np.repeat(dens, total)[:, None]
    me.uv_layers[0].data.foreach_set('uv', uv.ravel())
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=margin, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    me.uv_layers[0].data.foreach_get('uv', uv_f := np.zeros(n * 2, dtype=np.float32))
    uv = uv_f.reshape(-1, 2)
    # Share of the sheet that is used, for the log.
    area = 0.0
    for s, t in zip(start, total):
        q = uv[s:s + t]
        area += abs(np.dot(q[:, 0], np.roll(q[:, 1], -1)) - np.dot(q[:, 1], np.roll(q[:, 0], -1))) / 2
    return area


def rim_distance(ob, g, reach=0.05, angle=28):
    """
    Metres from every texel to the nearest outer edge of its own surface, 9 when none is near.
    Exact at any slant, unlike a baked bevel, which is about one texel wide. The facets of a round
    part are not edges, however few it has: only what the mesh marks sharp counts, or a turn above 50 degrees.
    """
    me = ob.data
    get = lambda col, name, k, kind: (lambda a: (col.foreach_get(name, a), a.reshape(-1, k) if k > 1 else a)[1])(np.zeros(len(col) * k, kind))
    co = get(me.vertices, 'co', 3, np.float32)
    co = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)
    start, total = get(me.polygons, 'loop_start', 1, np.int32), get(me.polygons, 'loop_total', 1, np.int32)
    vert, edge = get(me.loops, 'vertex_index', 1, np.int32), get(me.loops, 'edge_index', 1, np.int32)
    uv = get(me.uv_layers[0].data, 'uv', 2, np.float32)
    nrm, mid = get(me.polygons, 'normal', 3, np.float32), get(me.polygons, 'center', 3, np.float32)
    poly = np.repeat(np.arange(len(start)), total)
    loop = np.arange(len(vert))
    after = np.where(loop + 1 == (start + total)[poly], start[poly], loop + 1)
    order = np.argsort(edge, kind='stable')
    e = edge[order]
    pair = np.flatnonzero((e[1:] == e[:-1]) & np.append(e[2:] != e[1:-1], True) & np.insert(e[1:-1] != e[:-2], 0, True))
    A, B = order[pair], order[pair + 1]
    n0, n1 = nrm[poly[A]], nrm[poly[B]]
    sharp = get(me.edges, 'use_edge_sharp', 1, bool)[edge[A]]
    turn = (n0 * n1).sum(1)
    out = (turn < np.where(sharp, math.cos(math.radians(angle)), math.cos(math.radians(50)))) & ((n0 * (mid[poly[B]] - mid[poly[A]])).sum(1) < 0)
    size = g['mask'].shape[0]
    d = np.full((size, size), 9.0, np.float32)
    P = g['P']
    for i in np.concatenate([A[out], B[out]]):
        j = after[i]
        a, b = co[vert[i]], co[vert[j]]
        ab = b - a
        L2 = float(ab @ ab)
        if L2 < 1e-10:
            continue
        t0, t1 = uv[i] * size, uv[j] * size
        pad = min(14, math.ceil(reach * math.hypot(*(t1 - t0)) / math.sqrt(L2)) + 2)
        x0, y0 = (max(0, int(min(t0[k], t1[k])) - pad) for k in (0, 1))
        x1, y1 = (min(size, int(max(t0[k], t1[k])) + pad + 1) for k in (0, 1))
        q = P[y0:y1, x0:x1] - a
        t = np.clip((q @ ab) / L2, 0, 1)
        box = d[y0:y1, x0:x1]
        np.minimum(box, np.linalg.norm(q - t[..., None] * ab, axis=-1), out=box)
    return d


def _image(name, size):
    img = bpy.data.images.new(name, size, size, alpha=True, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    img.generated_color = (0, 0, 0, 0)
    return img


class Baker:
    def __init__(self, ob, size, samples=24, ao_dist=1.6, bevel=0.018):
        self.ob, self.size = ob, size
        sc = bpy.context.scene
        sc.render.engine = 'CYCLES'
        sc.cycles.device = 'CPU'
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 2     # shared machine: see guard.sh
        sc.cycles.use_denoising = False
        sc.cycles.sample_clamp_direct = 0
        sc.cycles.sample_clamp_indirect = 0
        sc.cycles.use_adaptive_sampling = False
        sc.render.bake.margin = 0
        sc.render.bake.use_clear = True
        self.samples, self.ao_dist, self.bevel = samples, ao_dist, bevel
        self.mat = bpy.data.materials.new('bake')
        self.mat.use_nodes = True
        ob.data.materials.clear()
        ob.data.materials.append(self.mat)
        ob.data.polygons.foreach_set('material_index', [0] * len(ob.data.polygons))
        self.log = []

    def _run(self, name, kind, samples, build):
        t = time.time()
        nt = self.mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        build(nt, out)
        img = _image(name, self.size)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        nt.nodes.active = tex
        bpy.context.scene.cycles.samples = samples
        select([self.ob])
        bpy.ops.object.bake(type=kind, margin=0)
        px = np.empty(self.size * self.size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        self.log.append((name, round(time.time() - t, 1)))
        print('BAKE', name, self.log[-1][1], 's', flush=True)
        return px.reshape(self.size, self.size, 4)

    def _emit(self, name, samples, source):
        def build(nt, out):
            em = nt.nodes.new('ShaderNodeEmission')
            nt.links.new(source(nt), em.inputs['Color'])
            nt.links.new(em.outputs[0], out.inputs['Surface'])
        return self._run(name, 'EMIT', samples, build)

    @staticmethod
    def _shift(nt, sock, scale=1.0, add=SHIFT):
        m = nt.nodes.new('ShaderNodeVectorMath')
        m.operation = 'MULTIPLY_ADD'
        nt.links.new(sock, m.inputs[0])
        m.inputs[1].default_value = (scale,) * 3
        m.inputs[2].default_value = (add,) * 3
        return m.outputs[0]

    def cached(self):
        """run(), kept in the temp folder while the mesh, its UVs and the settings stay the same."""
        me = self.ob.data
        co = np.zeros(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        uv = np.zeros(len(me.loops) * 2, np.float32)
        me.uv_layers[0].data.foreach_get('uv', uv)
        mat = np.zeros(len(me.polygons), np.int32)
        me.attributes['mat'].data.foreach_get('value', mat)
        key = hashlib.sha1(co.tobytes() + uv.tobytes() + mat.tobytes() + repr((self.size, self.samples, self.ao_dist, self.bevel)).encode()).hexdigest()[:12]
        folder = os.path.join(tempfile.gettempdir(), 'voidstrike-bake')
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, self.ob.get('ship', 'x') + '.npz')
        if os.path.exists(path):
            with np.load(path) as f:
                if str(f['key']) == key:
                    print('BAKE cached', flush=True)
                    return {k: f[k] for k in f.files if k != 'key'}
        g = self.run()
        np.savez(path, key=key, **g)
        return g

    def run(self):
        """Returns dict of (size, size, k) arrays plus `mask`. P and N are in game space."""
        def position(nt):
            return self._shift(nt, nt.nodes.new('ShaderNodeNewGeometry').outputs['Position'])

        def normal(nt):
            return self._shift(nt, nt.nodes.new('ShaderNodeNewGeometry').outputs['Normal'], 0.5, 0.5)

        def rounded(nt):
            b = nt.nodes.new('ShaderNodeBevel')
            b.samples = 8
            b.inputs['Radius'].default_value = self.bevel
            return self._shift(nt, b.outputs[0], 0.5, 0.5)

        def attr(kind, name):
            def f(nt):
                a = nt.nodes.new('ShaderNodeAttribute')
                a.attribute_type = 'GEOMETRY'
                a.attribute_name = name
                if kind == 'v':
                    return self._shift(nt, a.outputs['Vector'])
                c = nt.nodes.new('ShaderNodeCombineXYZ')
                nt.links.new(a.outputs['Fac'], c.inputs[0])
                c.inputs[1].default_value = 1.0
                return c.outputs[0]
            return f

        def ao(nt):
            a = nt.nodes.new('ShaderNodeAmbientOcclusion')
            a.samples = 4
            a.inputs['Distance'].default_value = self.ao_dist
            return a.outputs['Color']

        def tangent(nt, out):
            b = nt.nodes.new('ShaderNodeBevel')
            b.samples = 8
            b.inputs['Radius'].default_value = self.bevel
            p = nt.nodes.new('ShaderNodeBsdfDiffuse')
            nt.links.new(b.outputs[0], p.inputs['Normal'])
            nt.links.new(p.outputs[0], out.inputs['Surface'])

        g = {}
        m = self._emit('mat', 1, attr('i', 'mat'))
        g['mask'] = m[..., 1] > 0.5
        g['mat'] = np.rint(m[..., 0]).astype(np.int8)
        p = self._emit('position', 1, position)[..., :3] - SHIFT
        g['P'] = np.stack([p[..., 0], p[..., 2], -p[..., 1]], axis=-1)
        n = self._emit('normal', 1, normal)[..., :3] * 2 - 1
        g['N'] = np.stack([n[..., 0], n[..., 2], -n[..., 1]], axis=-1)
        g['pc'] = (self._emit('panels', 1, attr('v', 'pc'))[..., :2] - SHIFT)
        r = self._emit('edges', 6, rounded)[..., :3] * 2 - 1
        r = np.stack([r[..., 0], r[..., 2], -r[..., 1]], axis=-1)
        g['edge'] = np.clip(1 - (r * g['N']).sum(-1), 0, 1)
        g['ao'] = self._emit('occlusion', self.samples, ao)[..., 0]
        g['TN'] = self._run('tangent', 'NORMAL', 6, tangent)[..., :3] * 2 - 1
        return g
