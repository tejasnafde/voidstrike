import { inflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { buildZip, crc32, formatReportStamp, sanitizeValue, stripPaths, trimGpuInfo } from '../electron/diagnostics.mjs';

describe('electron diagnostics packager', () => {
  test('builds a valid PKZIP archive that round-trips text and binary entries', () => {
    const logBytes = Buffer.from('2026-12-28T00:00:00.000Z [vs] menu first frame ok\n'.repeat(20), 'utf8');
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
    const zip = buildZip([
      { name: 'voidstrike.log', data: logBytes },
      { name: 'screenshot.png', data: pngBytes },
    ]);

    // Check local header signature and EOCD signature.
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2);

    // Parse first entry (deflated text) and decompress.
    const method0 = zip.readUInt16LE(8);
    const crc0 = zip.readUInt32LE(14);
    const compSize0 = zip.readUInt32LE(18);
    const nameLen0 = zip.readUInt16LE(26);
    expect(method0).toBe(8);
    expect(crc0).toBe(crc32(logBytes));
    const dataStart0 = 30 + nameLen0;
    const inflated = inflateRawSync(zip.subarray(dataStart0, dataStart0 + compSize0));
    expect(inflated.equals(logBytes)).toBe(true);

    // Parse second entry (stored PNG).
    const off1 = dataStart0 + compSize0;
    expect(zip.readUInt32LE(off1)).toBe(0x04034b50);
    const method1 = zip.readUInt16LE(off1 + 8);
    const compSize1 = zip.readUInt32LE(off1 + 18);
    const nameLen1 = zip.readUInt16LE(off1 + 26);
    expect(method1).toBe(0);
    const dataStart1 = off1 + 30 + nameLen1;
    expect(zip.subarray(dataStart1, dataStart1 + compSize1).equals(pngBytes)).toBe(true);
  });

  test('strips profile paths, usernames, and playerName from report data', () => {
    const raw = {
      settings: { quality: 'high', fpsCap: 0, playerName: 'RealPerson' },
      console: [
        { level: 'error', text: 'Failed at C:\\Users\\alice\\AppData\\Roaming\\Voidstrike\\x' },
        { level: 'info', text: 'Read /Users/alice/Library/Application Support/Voidstrike/voidstrike.log' },
        { level: 'info', text: 'Linux /home/bob/.config/Voidstrike/voidstrike.log' },
      ],
    };
    const clean = sanitizeValue(raw, ['/Users/alice/Library/Application Support/Voidstrike', 'C:\\Users\\alice']);
    expect(clean.settings.playerName).toBeUndefined();
    expect(clean.settings.quality).toBe('high');
    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('bob');
    expect(serialized).not.toContain('RealPerson');
    expect(stripPaths('/Users/someone/Desktop/test', ['/Users/someone'])).toBe('<app-path>/Desktop/test');
  });

  test('trims GPU info and formats filename timestamps cleanly', () => {
    const trimmed = trimGpuInfo({
      gpuDevice: [{ active: true, vendorId: 0x10de, deviceId: 0x1f95, driverVersion: '551.23', secretField: 'drop' }],
      auxAttributes: { glRenderer: 'ANGLE (NVIDIA, GTX 1650 Ti Direct3D11)', extraPath: 'C:\\Users\\x' },
      machineId: 'drop-me',
    });
    expect(trimmed.gpuDevice[0].driverVersion).toBe('551.23');
    expect(trimmed.gpuDevice[0].secretField).toBeUndefined();
    expect(trimmed.auxAttributes.glRenderer).toContain('GTX 1650 Ti');
    expect(trimmed.auxAttributes.extraPath).toBeUndefined();
    expect(trimmed.machineId).toBeUndefined();
    expect(formatReportStamp(new Date(2026, 11, 28, 1, 5, 9))).toBe('20261228-010509');
  });
});
