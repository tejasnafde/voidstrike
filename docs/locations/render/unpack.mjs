// Turns the packed ship models into plain glTF that Blender can read (no meshopt, PNG pictures).
// node docs/locations/render/unpack.mjs <out dir>
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const basis = join(root, 'node_modules/three/examples/jsm/libs/basis');
const box = { module: { exports: {} }, require: createRequire(import.meta.url), process, console, WebAssembly, TextDecoder, URL, performance, setTimeout, __dirname: basis, __filename: join(basis, 'basis_transcoder.js') };
box.exports = box.module.exports;
vm.runInNewContext(readFileSync(join(basis, 'basis_transcoder.js'), 'utf8') + ';module.exports = BASIS;', box);
const B = await box.module.exports({ wasmBinary: readFileSync(join(basis, 'basis_transcoder.wasm')) });
B.initializeBasis();
await MeshoptDecoder.ready;

async function png(data, name) {
  const f = new B.KTX2File(new Uint8Array(data));
  const [width, height] = [f.getWidth(), f.getHeight()];
  f.startTranscoding();
  const px = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, 13));
  if (!f.transcodeImage(px, 0, 0, 0, 13, 0, -1, -1)) throw new Error(`Cannot read ${name}`);
  f.close();
  f.delete();
  // pack.mjs moved metal to alpha; glTF wants it in blue.
  if (name.endsWith('.orm')) for (let i = 0; i < px.length; i += 4) { px[i + 2] = px[i + 3]; px[i + 3] = 255; }
  return sharp(Buffer.from(px), { raw: { width, height, channels: 4 } }).removeAlpha().png({ compressionLevel: 3 }).toBuffer();
}

const out = process.argv[2];
mkdirSync(out, { recursive: true });
for (const file of readdirSync(join(root, 'public/models')).filter((f) => f.endsWith('.glb'))) {
  const raw = readFileSync(join(root, 'public/models', file));
  const n = raw.readUInt32LE(12);
  const json = JSON.parse(raw.toString('utf8', 20, 20 + n));
  const bin = raw.subarray(28 + n);
  const chunks = [];
  let at = 0;
  const views = [];
  const put = (b, extra = {}) => {
    const p = Buffer.alloc(Math.ceil(b.byteLength / 4) * 4);
    p.set(b);
    chunks.push(p);
    views.push({ buffer: 0, byteOffset: at, byteLength: b.byteLength, ...extra });
    at += p.length;
    return views.length - 1;
  };
  for (const a of json.accessors) {
    const v = json.bufferViews[a.bufferView];
    const m = v.extensions.KHR_meshopt_compression;
    const plain = new Uint8Array(m.count * m.byteStride);
    MeshoptDecoder.decodeGltfBuffer(plain, m.count, m.byteStride, bin.subarray(m.byteOffset, m.byteOffset + m.byteLength), m.mode, m.filter);
    a.bufferView = put(plain, v.byteStride ? { byteStride: v.byteStride, target: 34962 } : { target: 34963 });
  }
  for (const i of json.images ?? []) {
    const v = json.bufferViews[i.bufferView];
    i.bufferView = put(await png(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength), i.name));
    i.mimeType = 'image/png';
  }
  for (const t of json.textures ?? []) { t.source = t.extensions.KHR_texture_basisu.source; delete t.extensions; }
  json.bufferViews = views;
  json.buffers = [{ byteLength: at }];
  delete json.extensionsUsed;
  delete json.extensionsRequired;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + at, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(at, 0);
  mid.write('BIN\0', 4);
  writeFileSync(join(out, file), Buffer.concat([head, text, mid, ...chunks]));
  console.log('UNPACK', file);
}
