import * as THREE from 'three';

/**
 * A ring buffer of instances the CPU writes once, at birth. Shaders animate each
 * one from its birth time, so a live effect costs no per-frame CPU work.
 */
export class InstancePool {
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private head = 0;
  private firstDirty = 0;
  private dirty = 0;

  constructor(base: THREE.BufferGeometry, readonly capacity: number, private readonly stride: number, attributes: Record<string, number>) {
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    for (const name of Object.keys(base.attributes)) this.geometry.setAttribute(name, base.attributes[name]!);
    this.data = new Float32Array(capacity * stride);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, stride, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    let offset = 0;
    for (const [name, size] of Object.entries(attributes)) {
      this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, offset));
      offset += size;
    }
    this.geometry.instanceCount = capacity;
    this.clear();
  }

  /** Reserve one instance and return its offset into data. */
  next(): number {
    const i = this.head;
    this.head = (this.head + 1) % this.capacity;
    if (this.dirty < this.capacity) this.dirty++;
    return i * this.stride;
  }

  /** Send what was written since the last call to the GPU. */
  flush(): void {
    if (this.dirty === 0) return;
    this.buffer.clearUpdateRanges();
    if (this.dirty >= this.capacity) this.buffer.addUpdateRange(0, this.data.length);
    else {
      const end = this.firstDirty + this.dirty;
      this.buffer.addUpdateRange(this.firstDirty * this.stride, (Math.min(end, this.capacity) - this.firstDirty) * this.stride);
      if (end > this.capacity) this.buffer.addUpdateRange(0, (end - this.capacity) * this.stride);
    }
    this.buffer.needsUpdate = true;
    this.firstDirty = this.head;
    this.dirty = 0;
  }

  /** Forget every live instance. Birth times live in slot 3 of each record. */
  clear(): void {
    this.data.fill(0);
    for (let i = 0; i < this.capacity; i++) this.data[i * this.stride + 3] = -1e6;
    this.head = this.firstDirty = 0;
    this.dirty = this.capacity;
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
