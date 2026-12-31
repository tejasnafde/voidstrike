// Shrinks the models Blender wrote: node assets/blender/pack.mjs <in dir> <out dir> [name ...]
// Geometry goes through meshopt and pictures become KTX2, which stays compressed on the GPU.
// Nodes, names and extras are left as they are. run.sh calls this after every model build.
//
// Corners stay plain floats in metres, because the hull shaders and the hit points read them
// so: they are rounded to a grid (GRID) and stored through meshopt's exponential filter.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptEncoder as meshopt } from 'meshoptimizer/encoder';
import sharp from 'sharp';

/** Bits per corner coordinate, texture coordinate and normal. 15 bits is a grid of 1 mm on a fighter and 3 cm on a carrier. */
const GRID = { POSITION: 15, TEXCOORD_0: 15, NORMAL: 10 };
/** ETC1S for all: a quarter of the size of UASTC, and half the GPU memory. Quality runs to 255. */
const PICTURES = {
  base: { srgb: true, uastc: false, quality: 255 },
  emit: { srgb: true, uastc: false, quality: 200 },
  normal: { srgb: false, uastc: false, quality: 255 },
  // With metal in alpha this is the largest picture; from 150 to 255 it only grows.
  orm: { srgb: false, uastc: false, quality: 150 },
};
const MESHOPT = 'KHR_meshopt_compression';
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const ARRAYS = { 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

const pad = (n, to = 4) => Math.ceil(n / to) * to;
const bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

function readGlb(file) {
  const raw = readFileSync(file);
  const length = raw.readUInt32LE(12);
  return { json: JSON.parse(raw.toString('utf8', 20, 20 + length)), bin: raw.subarray(20 + length + 8) };
}

function writeGlb(file, json, chunks) {
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc(pad(text.length) - text.length, 32)]);
  const bin = Buffer.concat(chunks);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(bin.length, 0);
  mid.write('BIN\0', 4);
  writeFileSync(file, Buffer.concat([head, text, mid, bin]));
}

/** Rounds to a grid shared by the whole mesh, so corners that met still meet. */
function snap(values, size, bits) {
  const out = new Float32Array(values.length);
  for (let c = 0; c < size; c++) {
    let top = 0;
    for (let i = c; i < values.length; i += size) top = Math.max(top, Math.abs(values[i]));
    const step = 2 ** (Math.ceil(Math.log2(top || 1)) - bits + 1);
    for (let i = c; i < values.length; i += size) out[i] = Math.round(values[i] / step) * step;
  }
  return out;
}

/** Merges corners that are the same after rounding and puts them in the order the GPU reads them. */
function reorder(indices, attributes, count) {
  const seen = new Map();
  const first = new Uint32Array(count);
  const views = attributes.map((a) => [bytes(a.data), a.data.byteLength / count]);
  for (let i = 0; i < count; i++) {
    const key = views.map(([b, s]) => Buffer.from(b.buffer, b.byteOffset + i * s, s).toString('latin1')).join('');
    if (!seen.has(key)) seen.set(key, i);
    first[i] = seen.get(key);
  }
  const triangles = Uint32Array.from(indices, (i) => first[i]);
  const [remap, used] = meshopt.reorderMesh(triangles, true, true);
  for (const a of attributes) {
    const out = new a.data.constructor(used * a.size);
    for (let i = 0; i < count; i++) if (remap[i] !== 0xffffffff) for (let c = 0; c < a.size; c++) out[remap[i] * a.size + c] = a.data[i * a.size + c];
    a.data = out;
  }
  return { triangles, used };
}

/** The encoder talks a lot. */
async function quietly(work) {
  const { log } = console;
  console.log = () => {};
  try { return await work(); } finally { console.log = log; }
}

async function picture(name, data) {
  const how = PICTURES[name.split('.').pop()];
  if (!how) throw new Error(`No rule for the picture ${name}`);
  return quietly(() => encodeToKTX2(data, {
    isUASTC: how.uastc,
    qualityLevel: how.quality,
    compressionLevel: 4,
    uastcLDRQualityLevel: 2,
    enableRDO: how.uastc,
    rdoQualityLevel: how.rdo,
    needSupercompression: how.uastc,
    generateMipmap: true,
    isPerceptual: how.srgb,
    isSetKTX2SRGBTransferFunc: how.srgb,
    isNormalMap: name.endsWith('.normal'),
    imageDecoder: async (buffer) => {
      const { data: px, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      // ETC1S keeps one colour per 4 x 4 pixels and only varies its brightness, so metal that switches on
      // and off beside a steady roughness came out as whole blocks: teeth along every worn edge.
      // Alpha is stored apart from the colours. Metal goes there, and the hull shaders read it there.
      if (name.endsWith('.orm')) for (let i = 0; i < px.length; i += 4) { px[i + 3] = px[i + 2]; px[i + 2] = px[i + 1]; }
      return { width: info.width, height: info.height, data: px };
    },
  }));
}

async function pack(source, target) {
  const { json, bin } = readGlb(source);
  const views = [];
  const accessors = [];
  const chunks = [];
  let at = 0;
  let expanded = 0;
  const put = (data) => {
    const byteOffset = at;
    const padded = Buffer.alloc(pad(data.byteLength));
    padded.set(data);
    chunks.push(padded);
    at += padded.length;
    return { byteOffset, byteLength: data.byteLength };
  };
  const read = (index) => {
    const a = json.accessors[index];
    const v = json.bufferViews[a.bufferView];
    const size = COMPONENTS[a.type];
    const A = ARRAYS[a.componentType];
    if (v.byteStride && v.byteStride !== size * A.BYTES_PER_ELEMENT) throw new Error('Interleaved input is not supported');
    const from = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return { size, data: new A(bin.buffer.slice(from, from + a.count * size * A.BYTES_PER_ELEMENT)), def: a };
  };
  const store = (encoded, count, byteStride, mode, filter, accessor, targetBuffer) => {
    const byteLength = count * byteStride;
    views.push({ buffer: 1, byteOffset: expanded, byteLength, ...(mode === 'ATTRIBUTES' ? { byteStride } : {}), target: targetBuffer, extensions: { [MESHOPT]: { buffer: 0, ...put(encoded), byteStride, count, mode, ...(filter ? { filter } : {}) } } });
    expanded += pad(byteLength);
    accessors.push({ bufferView: views.length - 1, count, ...accessor });
    return accessors.length - 1;
  };

  for (const mesh of json.meshes) for (const p of mesh.primitives) {
    const attributes = Object.entries(p.attributes).map(([name, index]) => ({ name, ...read(index) }));
    const count = attributes[0].def.count;
    for (const a of attributes) if (GRID[a.name] && a.name !== 'NORMAL') a.data = snap(a.data, a.size, GRID[a.name]);
    const { triangles, used } = reorder(read(p.indices).data, attributes, count);
    p.attributes = {};
    for (const a of attributes) {
      let { data } = a;
      let stride = a.size * data.BYTES_PER_ELEMENT;
      const accessor = { componentType: a.def.componentType, type: a.def.type, ...(a.def.normalized ? { normalized: true } : {}) };
      let filter;
      let packed;
      if (a.name === 'NORMAL') {
        const four = new Float32Array(used * 4);
        for (let i = 0; i < used; i++) four.set(data.subarray(i * 3, i * 3 + 3), i * 4);
        stride = 8;
        filter = 'OCTAHEDRAL';
        packed = meshopt.encodeFilterOct(four, used, stride, GRID.NORMAL);
        accessor.componentType = 5122;
        accessor.normalized = true;
      } else if (GRID[a.name]) {
        filter = 'EXPONENTIAL';
        packed = meshopt.encodeFilterExp(data, used, stride, GRID[a.name] + 1, 'SharedComponent');
      } else packed = bytes(data);
      if (a.name === 'POSITION') {
        accessor.min = [0, 1, 2].map((c) => data.reduce((m, v, i) => (i % 3 === c ? Math.min(m, v) : m), Infinity));
        accessor.max = [0, 1, 2].map((c) => data.reduce((m, v, i) => (i % 3 === c ? Math.max(m, v) : m), -Infinity));
      }
      p.attributes[a.name] = store(meshopt.encodeGltfBuffer(packed, used, stride, 'ATTRIBUTES', 1), used, stride, 'ATTRIBUTES', filter, accessor, 34962);
    }
    const wide = used > 65535;
    const index = wide ? triangles : Uint16Array.from(triangles);
    const size = wide ? 4 : 2;
    p.indices = store(meshopt.encodeGltfBuffer(bytes(index), index.length, size, 'TRIANGLES', 1), index.length, size, 'TRIANGLES', undefined, { componentType: wide ? 5125 : 5123, type: 'SCALAR' }, 34963);
  }
  const geometry = at;

  for (const image of json.images ?? []) {
    const v = json.bufferViews[image.bufferView];
    const data = await picture(image.name, bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    views.push({ buffer: 0, ...put(data) });
    console.log(`PACK   ${image.name.padEnd(13)} ${String(Math.round(v.byteLength / 1000)).padStart(4)} kB -> ${Math.round(data.byteLength / 1000)} kB`);
    image.bufferView = views.length - 1;
    image.mimeType = 'image/ktx2';
  }
  for (const t of json.textures ?? []) {
    const source = t.extensions?.EXT_texture_webp?.source ?? t.source;
    delete t.source;
    t.extensions = { KHR_texture_basisu: { source } };
  }
  json.accessors = accessors;
  json.bufferViews = views;
  json.buffers = [{ byteLength: at }, { byteLength: expanded, extensions: { [MESHOPT]: { fallback: true } } }];
  const used = (json.extensionsUsed ?? []).filter((e) => e !== 'EXT_texture_webp');
  const needed = [MESHOPT, ...(json.images?.length ? ['KHR_texture_basisu'] : [])];
  json.extensionsUsed = [...new Set([...used, ...needed])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []).filter((e) => e !== 'EXT_texture_webp'), ...needed])];
  writeGlb(target, json, chunks);
  const before = readFileSync(source).length;
  const after = readFileSync(target).length;
  console.log(`PACK ${basename(target)} ${(before / 1e6).toFixed(2)} MB -> ${(after / 1e6).toFixed(2)} MB (geometry ${(geometry / 1e6).toFixed(2)}, pictures ${((at - geometry) / 1e6).toFixed(2)})`);
}

await meshopt.ready;
const [from, to, ...names] = process.argv.slice(2);
if (!to || !names.length) {
  console.error('Usage: node assets/blender/pack.mjs <in dir> <out dir> <name ...>');
  process.exit(2);
}
mkdirSync(to, { recursive: true });
for (const name of names) await pack(join(from, `${name}.glb`), join(to, `${name}.glb`));
