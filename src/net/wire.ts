import type { InputCmd, Quat, ShipClassId, Vec3 } from '../shared/types';

// Byte-level building blocks. A Codec turns one value into bytes and back; the
// snapshot and event tables are lists of them.

export class Writer {
  private buf = new Uint8Array(2048);
  private view = new DataView(this.buf.buffer);
  private at = 0;

  private room(n: number): number {
    const at = this.at;
    this.at += n;
    if (this.at > this.buf.length) {
      const next = new Uint8Array(Math.max(this.at, this.buf.length * 2));
      next.set(this.buf);
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    return at;
  }

  u8(v: number): void {
    const at = this.room(1);
    this.buf[at] = v;
  }
  /** Little-endian unsigned integer of 1 to 4 bytes. */
  uint(v: number, bytes: number): void {
    const at = this.room(bytes);
    for (let i = 0; i < bytes; i++) this.buf[at + i] = Math.floor(v / 2 ** (8 * i)) & 255;
  }
  f32(v: number): void {
    const at = this.room(4);
    this.view.setFloat32(at, v, true);
  }
  /** Unsigned integer, 7 bits per byte: small numbers stay small. */
  varint(v: number): void {
    while (v >= 128) {
      this.u8((v % 128) | 128);
      v = Math.floor(v / 128);
    }
    this.u8(v);
  }
  text(s: string): void {
    const bytes = new TextEncoder().encode(s);
    this.varint(bytes.length);
    const at = this.room(bytes.length);
    this.buf.set(bytes, at);
  }
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.at);
  }
}

/** Throws RangeError past the end, so a cut or hostile packet fails cleanly. */
export class Reader {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  private take(n: number): number {
    const at = this.at;
    if (at + n > this.buf.length) throw new RangeError('packet too short');
    this.at += n;
    return at;
  }
  u8(): number {
    return this.buf[this.take(1)]!;
  }
  uint(bytes: number): number {
    const at = this.take(bytes);
    let v = 0;
    for (let i = 0; i < bytes; i++) v += this.buf[at + i]! * 2 ** (8 * i);
    return v;
  }
  f32(): number {
    return this.view.getFloat32(this.take(4), true);
  }
  varint(): number {
    let v = 0;
    for (let shift = 0; shift < 49; shift += 7) {
      const b = this.u8();
      v += (b & 127) * 2 ** shift;
      if (b < 128) return v;
    }
    throw new RangeError('bad varint');
  }
  text(): string {
    const n = this.varint();
    const at = this.take(n);
    return new TextDecoder().decode(this.buf.subarray(at, at + n));
  }
}

export interface Codec<T> {
  write(o: Writer, v: T): void;
  read(i: Reader): T;
}

const clamp = (v: number, lo: number, hi: number): number => (v > lo ? (v < hi ? v : hi) : lo);

/** Unsigned fixed point: `steps` per unit. */
export const ufixed = (bytes: number, steps: number): Codec<number> => {
  const max = 2 ** (8 * bytes) - 1;
  return {
    write: (o, v) => o.uint(clamp(Math.round(v * steps), 0, max), bytes),
    read: (i) => i.uint(bytes) / steps,
  };
};

/** Signed fixed point: `steps` per unit. */
export const sfixed = (bytes: number, steps: number): Codec<number> => {
  const max = 2 ** (8 * bytes - 1) - 1;
  return {
    write: (o, v) => o.uint(clamp(Math.round(v * steps), -max, max) + max, bytes),
    read: (i) => (i.uint(bytes) - max) / steps,
  };
};

export const vec = (c: Codec<number>): Codec<Vec3> => ({
  write(o, v) {
    c.write(o, v[0]);
    c.write(o, v[1]);
    c.write(o, v[2]);
  },
  read: (i) => [c.read(i), c.read(i), c.read(i)],
});

export const COUNT: Codec<number> = {
  write: (o, v) => o.varint(Math.max(0, Math.round(v))),
  read: (i) => i.varint(),
};
/** Ship, hardpoint or projectile id, with -1 for none. */
export const ID: Codec<number> = {
  write: (o, v) => o.varint(Math.max(0, v + 1)),
  read: (i) => i.varint() - 1,
};
/** 0..1. */
export const UNIT = ufixed(2, 65535);
export const UNIT8 = ufixed(1, 255);
/** Countdowns up to 21 s in thirds of a millisecond. */
export const SECONDS = ufixed(2, 3000);
/** Hull, shield and damage points in hundredths. Anything alive never rounds down to 0. */
export const POINTS: Codec<number> = {
  write: (o, v) => o.uint(clamp(v > 0 ? Math.max(1, Math.round(v * 100)) : 0, 0, 0xffffff), 3),
  read: (i) => i.uint(3) / 100,
};
/** World position: 1 mm steps out to 8.3 km. */
export const POS = vec(sfixed(3, 1000));
/** Ship and missile speed, up to 819 m/s per axis. */
export const VEL = vec(sfixed(2, 40));
/** Shots are faster than ships: up to 1638 m/s per axis. */
export const SHOT_VEL = vec(sfixed(2, 20));
export const SPIN = vec(sfixed(2, 4096));
export const DIR = vec(sfixed(1, 127));

/** Unit quaternion in 48 bits: which part is largest, then the other three. */
export const ROT: Codec<Quat> = {
  write(o, q) {
    let big = 0;
    for (let k = 1; k < 4; k++) if (Math.abs(q[k]!) > Math.abs(q[big]!)) big = k;
    const sign = q[big]! < 0 ? -1 : 1;
    let bits = big;
    for (let k = 0; k < 4; k++) {
      if (k === big) continue;
      bits = bits * 32768 + clamp(Math.round((q[k]! * sign * Math.SQRT2 * 0.5 + 0.5) * 32767), 0, 32767);
    }
    o.uint(bits % 2 ** 24, 3);
    o.uint(Math.floor(bits / 2 ** 24), 3);
  },
  read(i) {
    let bits = i.uint(3);
    bits += i.uint(3) * 2 ** 24;
    const part: number[] = [];
    for (let k = 0; k < 3; k++) {
      part.unshift(((bits % 32768) / 32767 - 0.5) * Math.SQRT2);
      bits = Math.floor(bits / 32768);
    }
    const [a, b, c] = part as Vec3;
    part.splice(bits & 3, 0, Math.sqrt(Math.max(0, 1 - a * a - b * b - c * c)));
    return part as Quat;
  },
};

export const CLASSES: readonly ShipClassId[] = ['interceptor', 'fighter', 'bomber'];
export const CLASS: Codec<ShipClassId> = {
  write: (o, v) => o.u8(CLASSES.indexOf(v)),
  read: (i) => CLASSES[i.u8()] ?? 'fighter',
};

const AXIS = sfixed(2, 32767);

export const INPUT: Codec<InputCmd> = {
  write(o, c) {
    o.varint(Math.max(0, c.seq));
    AXIS.write(o, c.pitch);
    AXIS.write(o, c.yaw);
    AXIS.write(o, c.roll);
    UNIT.write(o, c.throttle);
    o.u8(
      (c.boost ? 1 : 0) | (c.brake ? 2 : 0) | (c.firePrimary ? 4 : 0) | (c.fireSecondary ? 8 : 0) | (c.cycleTarget ? 16 : 0) | (c.evade === 1 ? 32 : 0) | (c.evade === -1 ? 64 : 0),
    );
  },
  read(i) {
    const seq = i.varint();
    const pitch = AXIS.read(i);
    const yaw = AXIS.read(i);
    const roll = AXIS.read(i);
    const throttle = UNIT.read(i);
    const b = i.u8();
    return {
      seq,
      pitch,
      yaw,
      roll,
      throttle,
      boost: (b & 1) !== 0,
      brake: (b & 2) !== 0,
      firePrimary: (b & 4) !== 0,
      fireSecondary: (b & 8) !== 0,
      cycleTarget: (b & 16) !== 0,
      evade: b & 32 ? 1 : b & 64 ? -1 : 0,
    };
  },
};

/** The input exactly as the host will read it, so prediction flies on the same numbers. */
export function asSent(cmd: InputCmd): InputCmd {
  const o = new Writer();
  INPUT.write(o, cmd);
  return INPUT.read(new Reader(o.done()));
}
