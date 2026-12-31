"""Split the baked mesh into nodes, add the low-detail copy, write the GLB that pack.mjs then shrinks."""
import json
import math
import os
import resource
import tempfile
import time

import bpy
import numpy as np

from . import bake, geo

# run.sh says where; pack.mjs turns what lands there into public/models.
OUT = os.environ.get('VOIDSTRIKE_RAW') or os.path.join(tempfile.gettempdir(), 'voidstrike-raw')


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if bpy.context.scene.world is None:
        bpy.context.scene.world = bpy.data.worlds.new('w')


def image(name, px, tmp, size=None, srgb=False):
    h, w = px.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = px / 255.0
    img.pixels.foreach_set(rgba.ravel())
    if size and size != w:
        img.scale(size, size)
    img.filepath_raw = os.path.join(tmp, name + '.png')
    img.file_format = 'PNG'
    img.save()
    return img


def material(name, maps, tmp, sizes=None):
    sizes = sizes or {}
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')

    def tex(key, srgb=False):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image(f'{name}.{key}', maps[key], tmp, sizes.get(key), srgb)
        return t
    nt.links.new(tex('base', True).outputs['Color'], p.inputs['Base Color'])
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tex('normal').outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs[0], p.inputs['Normal'])
    orm = tex('orm')
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(orm.outputs['Color'], sep.inputs[0])
    nt.links.new(sep.outputs[1], p.inputs['Roughness'])
    nt.links.new(sep.outputs[2], p.inputs['Metallic'])
    # The exporter reads occlusion from a group with this name.
    g = bpy.data.node_groups.get('glTF Material Output')
    if g is None:
        g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    gn = nt.nodes.new('ShaderNodeGroup')
    gn.node_tree = g
    nt.links.new(sep.outputs[0], gn.inputs['Occlusion'])
    if maps['emit'].max() > 3:
        nt.links.new(tex('emit', True).outputs['Color'], p.inputs['Emission Color'])
        p.inputs['Emission Strength'].default_value = 1.0
    return m


def glass_material():
    m = bpy.data.materials.new('glass')
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (0.02, 0.025, 0.03, 1)
    p.inputs['Roughness'].default_value = 0.06
    p.inputs['Alpha'].default_value = 0.3
    return m


def split_nodes(ob, nodes):
    """One object per exported node, its origin at the pivot."""
    idx = np.zeros(len(ob.data.polygons), dtype=np.int32)
    ob.data.attributes['node'].data.foreach_get('value', idx)
    out = {}
    for k, (name, pivot) in enumerate(nodes):
        if not (idx == k).any():
            continue
        o = ob.copy()
        o.data = ob.data.copy()
        bpy.context.scene.collection.objects.link(o)
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(o.data)
        lay = bm.faces.layers.int['node']
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[lay] != k], context='FACES')
        off = geo.to_blender(np.array(pivot))
        for v in bm.verts:
            v.co.x -= off[0]
            v.co.y -= off[1]
            v.co.z -= off[2]
        bm.to_mesh(o.data)
        bm.free()
        o.location = off
        o.name = o.data.name = name
        out[name] = o
    return out


def strip(ob):
    for a in ('mat', 'dens', 'node', 'pc'):
        if a in ob.data.attributes:
            ob.data.attributes.remove(ob.data.attributes[a])


def peak_mb():
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1048576)


def finish_ship(ship, painter_fn, size=2048, samples=24, lod_ratio=0.2, ao_dist=1.6, bevel=0.018, limit=14400, out_size=None):
    """The whole back half of the pipeline for a fighter."""
    from . import paint
    t0 = time.time()
    body = bake.join(ship.parts, 'all')
    hidden = bake.cull_hidden(body)
    print('MESH flat grid saved', bake.flatten(body, 2.2))
    if ship.kept:
        kept = bake.join(ship.kept, 'kept')
        print('MESH trimmed to budget', bake.budget(body, limit - geo.triangles([kept])))
        body = bake.join([body, kept], 'all')
    else:
        print('MESH trimmed to budget', bake.budget(body, limit))
    tris = geo.triangles([body])
    used = bake.unwrap(body)
    print(f'MESH {ship.name}: {tris} triangles ({hidden} hidden faces dropped), uv use {used:.2f}', flush=True)
    b = bake.Baker(body, size, samples, ao_dist, bevel)
    body['ship'] = ship.name
    g = b.cached()
    g['rim'] = bake.rim_distance(body, g)
    p = paint.Painter(g, ship.rng.randrange(1, 9999), getattr(ship, 'mats', None))
    print(f'PAINT {len(p.idx)} texels, {np.median(p.tpm):.0f} per metre', flush=True)
    painter_fn(p)
    maps = p.finish()
    with tempfile.TemporaryDirectory() as tmp:
        o = min(size, out_size or size)
        mat = material('hull', maps, tmp, {'base': o, 'normal': o, 'orm': o, 'emit': min(o, 1024)})
        body.data.materials.clear()
        body.data.materials.append(mat)
        low = body.copy()
        low.data = body.data.copy()
        bpy.context.scene.collection.objects.link(low)
        d = low.modifiers.new('d', 'DECIMATE')
        d.ratio = lod_ratio
        d.use_collapse_triangulate = True
        bake.select([low])
        bpy.ops.object.modifier_apply(modifier='d')
        low.name = low.data.name = 'lod1'
        strip(low)
        parts = split_nodes(body, ship.nodes)
        bpy.data.objects.remove(body)
        for n, o in parts.items():
            strip(o)
            for k, v in ship.node_props.get(n, {}).items():
                o[k] = v
        glass = None
        if ship.glass:
            glass = bake.join(ship.glass, 'glass')
            glass.data.materials.clear()
            glass.data.materials.append(glass_material())
            strip(glass)
        root = bpy.data.objects.new(ship.name, None)
        bpy.context.scene.collection.objects.link(root)
        for o in [*parts.values(), low] + ([glass] if glass else []):
            o.parent = root
        for name, pos, props in ship.empties:
            e = bpy.data.objects.new(name, None)
            bpy.context.scene.collection.objects.link(e)
            e.location = geo.to_blender(np.array(pos))
            e.parent = root
            for k, v in props.items():
                e[k] = v
        path = write(root, ship.name)
    info = dict(name=ship.name, triangles=tris, lod_triangles=geo.triangles([low]), bytes=os.path.getsize(path),
                bake=b.log, seconds=round(time.time() - t0), peak_mb=peak_mb())
    print('DONE', json.dumps(info), flush=True)
    return info


def write(root, name, quality=86, **extra):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_image_format='WEBP',
                              export_image_quality=quality, export_yup=True, export_apply=False,
                              export_tangents=False, export_extras=True, export_animations=False,
                              export_cameras=False, export_lights=False, export_attributes=False, **extra)
    return path
