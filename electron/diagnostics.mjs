// Zero-dependency diagnostics report packager and privacy sanitizer for Electron.
// Builds a standard ZIP archive containing voidstrike.log, voidstrike.prev.log,
// report.json, and screenshot.png with user names and profile paths stripped.

import { deflateRawSync } from 'node:zlib';

// Standard IEEE 802.3 CRC-32 table.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pack named entries into a standard PKZIP 2.0 archive Buffer.
 * Already-compressed formats (.png, .zip, .jpg) are stored; text/JSON is deflated.
 */
export function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const storeOnly = /\.(png|jpg|jpeg|webp|zip|gz)$/i.test(entry.name) || raw.length < 64;
    const body = storeOnly ? raw : deflateRawSync(raw, { level: 6 });
    const method = storeOnly ? 0 : 8;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }

  const centralSize = centralParts.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/** Format a local timestamp suitable for filenames: YYYYMMDD-HHMMSS. */
export function formatReportStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Strip home/profile paths and usernames from any string before writing report files. */
export function stripPaths(text, roots = []) {
  if (typeof text !== 'string' || !text) return text;
  let out = text;
  for (const root of roots) {
    if (!root || typeof root !== 'string') continue;
    out = out.split(root).join('<app-path>');
    const forward = root.replace(/\\/g, '/');
    if (forward !== root) out = out.split(forward).join('<app-path>');
  }
  out = out.replace(/([A-Za-z]:\\Users\\)[^\\/\s"']+/gi, '$1<user>');
  out = out.replace(/([A-Za-z]:\/Users\/)[^\\/\s"']+/gi, '$1<user>');
  out = out.replace(/(\/Users\/)[^/\s"']+/g, '$1<user>');
  out = out.replace(/(\/home\/)[^/\s"']+/g, '$1<user>');
  return out;
}

/** Recursively sanitize strings in a JSON-serializable report object and strip sensitive keys. */
export function sanitizeValue(value, roots = [], depth = 0) {
  if (depth > 12 || value === null || value === undefined) return value;
  if (typeof value === 'string') return stripPaths(value, roots);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, roots, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'playerName' || k === 'username' || k === 'userName' || k === 'hostname') continue;
    out[k] = sanitizeValue(v, roots, depth + 1);
  }
  return out;
}

/** Trim app.getGPUInfo('complete') to GPU identity and driver/GL fields only. */
export function trimGpuInfo(info) {
  if (!info || typeof info !== 'object') return null;
  const devices = Array.isArray(info.gpuDevice)
    ? info.gpuDevice.map((d) => ({
        active: !!d?.active,
        vendorId: d?.vendorId ?? null,
        deviceId: d?.deviceId ?? null,
        vendorString: d?.vendorString ?? null,
        deviceString: d?.deviceString ?? null,
        driverVendor: d?.driverVendor ?? null,
        driverVersion: d?.driverVersion ?? null,
      }))
    : [];
  const a = info.auxAttributes ?? {};
  const aux = {
    glVendor: a.glVendor ?? null,
    glRenderer: a.glRenderer ?? null,
    glVersion: a.glVersion ?? null,
    pixelShaderVersion: a.pixelShaderVersion ?? null,
    vertexShaderVersion: a.vertexShaderVersion ?? null,
    sandboxed: a.sandboxed ?? null,
    inProcessGpu: a.inProcessGpu ?? null,
    optimus: a.optimus ?? null,
    amdSwitchable: a.amdSwitchable ?? null,
    passthroughCmdDecoder: a.passthroughCmdDecoder ?? null,
    glResetNotificationStrategy: a.glResetNotificationStrategy ?? null,
  };
  return { gpuDevice: devices, auxAttributes: aux };
}
