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
    const turn = new THREE.Matrix3();
    let at = 0;
    for (const { part, mesh, matrix } of pieces) {
      const g = mesh.geometry as THREE.BufferGeometry;
      const [p, n, t, c] = ['position', 'normal', 'uv', 'color'].map((k) => g.getAttribute(k));
      turn.getNormalMatrix(matrix);
      // Written out: this runs for some 60,000 corners between two frames of the menu.
      const e = matrix.elements;
      const r = turn.elements;
      const { role } = parts[part]!;
      for (let i = 0; i < p!.count; i++) {
        const k3 = (at + i) * 3;
        const k4 = (at + i) * 4;
        const x = p!.getX(i), y = p!.getY(i), z = p!.getZ(i);
        local[k4] = x; local[k4 + 1] = y; local[k4 + 2] = z; local[k4 + 3] = role;
        position[k3] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
        position[k3 + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
        position[k3 + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
        const a = n!.getX(i), b = n!.getY(i), d = n!.getZ(i);
        const nx = r[0]! * a + r[3]! * b + r[6]! * d;
        const ny = r[1]! * a + r[4]! * b + r[7]! * d;
        const nz = r[2]! * a + r[5]! * b + r[8]! * d;
        const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
        normal[k3] = nx * l; normal[k3 + 1] = ny * l; normal[k3 + 2] = nz * l;
        uv[(at + i) * 2] = t!.getX(i);
        uv[(at + i) * 2 + 1] = t!.getY(i);
        color[k3] = c ? c.getX(i) : 1; color[k3 + 1] = c ? c.getY(i) : 1; color[k3 + 2] = c ? c.getZ(i) : 1;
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
