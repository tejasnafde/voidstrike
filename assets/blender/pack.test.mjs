import { readdirSync, readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { expect, test } from 'vitest';

// The committed models are what pack.mjs writes, not Blender's own files.

const folder = new URL('../../public/models/', import.meta.url);
const files = readdirSync(folder).filter((f) => f.endsWith('.glb'));
const MESHOPT = 'KHR_meshopt_compression';

test('all eight models are there', () => {
  expect(files).toHaveLength(8);
});

for (const file of files) {
  test(`${file} is packed, and its corners decode to metres`, async () => {
    const raw = readFileSync(new URL(file, folder));
    const length = raw.readUInt32LE(12);
    const json = JSON.parse(raw.toString('utf8', 20, 20 + length));
    const bin = raw.subarray(28 + length);
    expect(json.extensionsRequired).toEqual(expect.arrayContaining([MESHOPT, 'KHR_texture_basisu']));
    expect(json.images.every((i) => i.mimeType === 'image/ktx2')).toBe(true);
    // Metal is in the alpha of the orm picture, where the hull shaders read it: two streams, not one.
    for (const image of json.images.filter((i) => i.name.endsWith('.orm'))) {
      const at = json.bufferViews[image.bufferView].byteOffset;
      const format = at + bin.readUInt32LE(at + 48) + 4;
      expect((bin.readUInt16LE(format + 6) - 24) / 16, image.name).toBe(2);
    }
    await MeshoptDecoder.ready;
    for (const mesh of json.meshes) for (const p of mesh.primitives) {
      const corners = json.accessors[p.attributes.POSITION];
      const v = json.bufferViews[corners.bufferView].extensions[MESHOPT];
      const out = new Uint8Array(v.count * v.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, v.count, v.byteStride, bin.subarray(v.byteOffset, v.byteOffset + v.byteLength), v.mode, v.filter);
      const xyz = new Float32Array(out.buffer);
      for (let c = 0; c < 3; c++) {
        let low = Infinity;
        let high = -Infinity;
        for (let i = c; i < xyz.length; i += 3) { low = Math.min(low, xyz[i]); high = Math.max(high, xyz[i]); }
        expect(low).toBeCloseTo(corners.min[c], 3);
        expect(high).toBeCloseTo(corners.max[c], 3);
      }
    }
  });
}
