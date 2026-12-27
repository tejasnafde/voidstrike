import { expect, test } from 'vitest';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// The committed models are what assets/blender/pack.mjs writes, not Blender's own files.

const files = import.meta.glob<string>('../../../public/models/*.glb', { query: '?inline', import: 'default' });
const MESHOPT = 'KHR_meshopt_compression';

interface Packed { buffer: number; byteOffset: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string }
interface Gltf {
  extensionsRequired: string[];
  images: { mimeType: string }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: { bufferView: number; count: number; min?: number[]; max?: number[] }[];
  bufferViews: { extensions?: Record<string, Packed> }[];
}

async function read(load: () => Promise<string>): Promise<{ json: Gltf; bin: Uint8Array }> {
  const raw = Uint8Array.from(atob((await load()).split(',')[1]!), (c) => c.charCodeAt(0));
  const length = new DataView(raw.buffer).getUint32(12, true);
  return { json: JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + length))) as Gltf, bin: raw.subarray(28 + length) };
}

test('all eight models are there', () => {
  expect(Object.keys(files)).toHaveLength(8);
});

for (const [path, load] of Object.entries(files)) {
  test(`${path.split('/').pop()} is packed, and its corners decode to metres`, async () => {
    const { json, bin } = await read(load);
    expect(json.extensionsRequired).toEqual(expect.arrayContaining([MESHOPT, 'KHR_texture_basisu']));
    expect(json.images.every((i) => i.mimeType === 'image/ktx2')).toBe(true);
    await MeshoptDecoder.ready;
    for (const mesh of json.meshes) for (const p of mesh.primitives) {
      const corners = json.accessors[p.attributes.POSITION!]!;
      const v = json.bufferViews[corners.bufferView]!.extensions![MESHOPT]!;
      const out = new Uint8Array(v.count * v.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, v.count, v.byteStride, bin.subarray(v.byteOffset, v.byteOffset + v.byteLength), v.mode, v.filter);
      const xyz = new Float32Array(out.buffer);
      for (let c = 0; c < 3; c++) {
        let low = Infinity;
        let high = -Infinity;
        for (let i = c; i < xyz.length; i += 3) { low = Math.min(low, xyz[i]!); high = Math.max(high, xyz[i]!); }
        expect(low).toBeCloseTo(corners.min![c]!, 3);
        expect(high).toBeCloseTo(corners.max![c]!, 3);
      }
    }
  });
}
