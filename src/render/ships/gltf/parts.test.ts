import { expect, test } from 'vitest';
import { BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { mergeParts } from './parts';

test('parts of a capital ship merge in place, keep their own coordinates and can go one by one', () => {
  const material = new MeshBasicMaterial();
  const parts = [0, 1].map((i) => {
    const node = new Group();
    node.position.set(100 * i, 5, 0);
    node.rotation.z = Math.PI * i;
    const g = new BoxGeometry(2, 4, 6);
    g.setAttribute('color', new Float32BufferAttribute(new Array(72).fill(0.5), 3));
    node.add(new Mesh(g, material));
    return { node, role: i };
  });
  // Placed inside something that has moved: only the node's own place counts.
  const ship = new Group();
  ship.position.set(7, 7, 7);
  ship.add(...parts.map((p) => p.node));
  ship.updateMatrixWorld(true);
  const merged = mergeParts(parts, (m) => m);
  expect(merged.meshes).toHaveLength(1);
  const g = merged.meshes[0]!.geometry;
  const local = g.getAttribute('aPart');
  const v = new Vector3();
  for (let i = 0; i < 48; i++) {
    const { node, role } = parts[i < 24 ? 0 : 1]!;
    expect(local.getW(i)).toBe(role);
    v.fromBufferAttribute(local, i).applyMatrix4(node.matrix);
    expect(v.distanceTo(new Vector3().fromBufferAttribute(g.getAttribute('position'), i))).toBeLessThan(1e-4);
  }
  expect(g.drawRange.count).toBe(72);
  parts[0]!.node.visible = false;
  merged.sync();
  expect(g.drawRange.count).toBe(36);
  expect(Math.min(...Array.from(g.index!.array).slice(0, 36))).toBe(24);
  parts[0]!.node.visible = true;
  merged.sync();
  expect(g.drawRange.count).toBe(72);
});
