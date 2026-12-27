import * as THREE from 'three';

// The turrets, engines and generators of a capital ship as one mesh per material: each would
// otherwise cost four draws a frame, two for the picture and two for the shadow.

export interface Part {
  /** Its meshes go into the merged one; its `visible` still says whether it is drawn. */
  node: THREE.Object3D;
  role: number;
}

export interface Parts {
  meshes: THREE.Mesh[];
  /** Call after a node's `visible` may have changed. */
  sync(): void;
  dispose(): void;
}

/**
 * Takes the meshes out of the nodes, which must be placed relative to where the result will
 * hang. aPart holds each corner's place in its own node, and the node's role.
 */
export function mergeParts(parts: readonly Part[], materialFor: (source: THREE.Material) => THREE.Material): Parts {
  const byMaterial = new Map<THREE.Material, { part: number; mesh: THREE.Mesh; matrix: THREE.Matrix4 }[]>();
  parts.forEach(({ node }, part) => {
    node.updateMatrixWorld(true);
    const out = node.matrixWorld.clone().invert().premultiply(node.matrix);
    const found: THREE.Mesh[] = [];
    node.traverse((o) => { if (o instanceof THREE.Mesh) found.push(o); });
    for (const mesh of found) {
      const source = mesh.material as THREE.Material;
      if (!byMaterial.has(source)) byMaterial.set(source, []);
      byMaterial.get(source)!.push({ part, mesh, matrix: out.clone().multiply(mesh.matrixWorld) });
    }
  });

  const built = [...byMaterial].map(([source, pieces]) => {
    const total = pieces.reduce((n, p) => n + p.mesh.geometry.getAttribute('position').count, 0);
    const geometry = new THREE.BufferGeometry();
    const make = (name: string, size: number): Float32Array => {
      const a = new Float32Array(total * size);
      geometry.setAttribute(name, new THREE.BufferAttribute(a, size));
      return a;
    };
    const [position, normal, uv, color, local] = [make('position', 3), make('normal', 3), make('uv', 2), make('color', 3), make('aPart', 4)];
    const corners: number[][] = parts.map(() => []);
    const v = new THREE.Vector3();
    const turn = new THREE.Matrix3();
    let at = 0;
    for (const { part, mesh, matrix } of pieces) {
      const g = mesh.geometry as THREE.BufferGeometry;
      const [p, n, t, c] = ['position', 'normal', 'uv', 'color'].map((k) => g.getAttribute(k));
      turn.getNormalMatrix(matrix);
      for (let i = 0; i < p!.count; i++) {
        const k = at + i;
        v.fromBufferAttribute(p!, i).toArray(local, k * 4);
        local[k * 4 + 3] = parts[part]!.role;
        v.applyMatrix4(matrix).toArray(position, k * 3);
        v.fromBufferAttribute(n!, i).applyNormalMatrix(turn).toArray(normal, k * 3);
        uv[k * 2] = t!.getX(i);
        uv[k * 2 + 1] = t!.getY(i);
        if (c) v.fromBufferAttribute(c, i).toArray(color, k * 3);
        else color.fill(1, k * 3, k * 3 + 3);
      }
      const { index } = g;
      const count = index ? index.count : p!.count;
      for (let i = 0; i < count; i++) corners[part]!.push(at + (index ? index.getX(i) : i));
      at += p!.count;
      mesh.removeFromParent();
    }
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(corners.reduce((n, c) => n + c.length, 0)), 1));
    geometry.computeBoundingSphere();
    return { mesh: new THREE.Mesh(geometry, materialFor(source)), corners };
  });

  let shown = '';
  const sync = (): void => {
    let now = '';
    for (const p of parts) now += p.node.visible ? '1' : '0';
    if (now === shown) return;
    shown = now;
    for (const { mesh: { geometry }, corners } of built) {
      const index = geometry.index!;
      let n = 0;
      corners.forEach((c, i) => {
        if (now[i] === '0') return;
        (index.array as Uint32Array).set(c, n);
        n += c.length;
      });
      geometry.setDrawRange(0, n);
      index.needsUpdate = true;
    }
  };
  sync();
  return { meshes: built.map((b) => b.mesh), sync, dispose() { for (const b of built) b.mesh.geometry.dispose(); } };
}
