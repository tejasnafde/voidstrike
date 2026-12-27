import * as THREE from 'three';

/** Live instances to step over before taking a new place at the end. */
const LOOK = 32;
/** Written places this close go to the GPU as one piece. */
const NEAR = 64;

/**
 * Instances the CPU writes once, at birth. Shaders animate each one from its birth time, so
 * a live effect costs no per-frame CPU work. Places of dead ones are used again from the
 * front, and only the stretch up to the last live one is drawn.
 */
export class InstancePool {
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  /** When each place becomes free. */
  private readonly ends: Float64Array;
  private head = 0;
  /** Places from here on hold nothing alive. */
  private limit = 0;
  /** Stretches written since the last flush, as [first, end). */
  private written: [number, number][] = [];

  constructor(base: THREE.BufferGeometry, readonly capacity: number, private readonly stride: number, attributes: Record<string, number>) {
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    for (const name of Object.keys(base.attributes)) this.geometry.setAttribute(name, base.attributes[name]!);
    this.data = new Float32Array(capacity * stride);
    this.ends = new Float64Array(capacity);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, stride, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    let offset = 0;
    for (const [name, size] of Object.entries(attributes)) {
      this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, offset));
      offset += size;
    }
    this.clear();
  }

  /** Reserve one instance that lives until then, and return its offset into data. */
  next(now: number, until: number): number {
    const { ends, capacity } = this;
    let i = this.head;
    for (let k = 0; k < LOOK && i < this.limit && ends[i]! > now; k++) i++;
    if (i >= this.limit || ends[i]! > now) {
      if (this.limit > 0 && ends[0]! <= now) i = 0;
      else if (this.limit < capacity) i = this.limit++;
      // Full: the place after the last one goes, which is about the oldest.
      else i = this.head % capacity;
    }
    this.head = i + 1;
    // Slack, because the shader's clock is less exact than this one.
    ends[i] = until + 0.05;
    const last = this.written[this.written.length - 1];
    if (last && i >= last[0] && i < last[1] + NEAR) last[1] = Math.max(last[1], i + 1);
    else this.written.push([i, i + 1]);
    return i * this.stride;
  }

  /** Send what was written since the last call to the GPU, and draw no further than the last live one. */
  flush(now: number): void {
    while (this.limit > 0 && this.ends[this.limit - 1]! <= now) this.limit--;
    this.head = Math.min(this.head, this.limit);
    // Never none: the warm-up has to draw something, and a dead one covers no pixels.
    this.geometry.instanceCount = Math.max(1, this.limit);
    if (this.written.length === 0) return;
    this.buffer.clearUpdateRanges();
    for (const [first, end] of this.written) this.buffer.addUpdateRange(first * this.stride, (end - first) * this.stride);
    this.buffer.needsUpdate = true;
    this.written = [];
  }

  /** Forget every live instance. Birth times live in slot 3 of each record. */
  clear(): void {
    this.data.fill(0);
    for (let i = 0; i < this.capacity; i++) this.data[i * this.stride + 3] = -1e6;
    this.ends.fill(-Infinity);
    this.head = this.limit = 0;
    this.geometry.instanceCount = 1;
    this.written = [[0, 1]];
  }
}

/** Premultiplied output: alpha 0 adds light, alpha 1 covers. Fire and smoke share one draw. */
export const PREMULTIPLIED = {
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

export const QUAD = new THREE.BufferGeometry();
QUAD.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
QUAD.setIndex([0, 1, 2, 0, 2, 3]);
