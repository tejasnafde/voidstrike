import { expect, test } from 'vitest';
import { Box3, InstancedMesh, LOD, Mesh, PerspectiveCamera, Raycaster, Vector3, type Object3D } from 'three';
import { buildCapitalModel, buildShipModel, previewMounts } from './index';

function cost(root: Object3D) {
  let triangles = 0;
  let calls = 0;
  root.traverseVisible((o) => {
    if (!(o instanceof Mesh)) return;
    calls++;
    const vertices = o.geometry.index?.count ?? o.geometry.getAttribute('position').count;
    triangles += (vertices / 3) * (o instanceof InstancedMesh ? o.count : 1);
  });
  return { triangles, calls };
}

// Values from the sim's class definitions. Check both meshes since cameras
// can switch LOD mid-flight without changing the collider or weapon anchors.
for (const team of [0, 1] as const) {
  for (const [cls, radius, x, y, z] of [
    ['interceptor', 8, 3.2, -0.4, -6],
    ['fighter', 9.5, 4.5, 0, -6],
    ['bomber', 13, 5.5, -1, -9],
  ] as const) {
    test(`team ${team} ${cls} fits at both detail levels`, () => {
      const model = buildShipModel(cls, team);
      const camera = new PerspectiveCamera();
      const root = model.root as LOD;
      const near = cost(root);
      expect(near.triangles).toBeLessThan(15000);
      expect(near.calls).toBeLessThan(6);
      expect(model.muzzles.map((p) => p.toArray())).toEqual([
        [-x, y, z],
        [x, y, z],
      ]);
      expect(model.engines.every((port) => port.z > 0)).toBe(true);
      const point = new Vector3();
      let extent = 0;
      root.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const positions = o.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++)
          extent = Math.max(extent, point.fromBufferAttribute(positions, i).length());
      });
      expect(extent).toBeLessThanOrEqual(radius);
      camera.position.z = 500;
      camera.updateMatrixWorld();
      root.update(camera);
      expect(cost(root).triangles).toBeLessThan(near.triangles / 3);
      model.dispose();
    });
  }
  test(`team ${team} carrier has a clear hangar and individually removable targets`, () => {
    const mounts = previewMounts.map((p, i) => ({ ...p, id: 310 + i, alive: i !== 0 }));
    const model = buildCapitalModel(team, mounts);
    const root = model.root;
    root.updateMatrixWorld();
    expect(model.hardpoints.size).toBe(mounts.length);
    for (const hp of mounts) {
      const object = model.hardpoints.get(hp.id)!;
      expect(object.position.toArray()).toEqual(hp.localPos);
      expect(object.visible).toBe(hp.alive);
      object.visible = true;
    }
    expect(cost(root).triangles).toBeLessThan(150000);
    const span = new Box3().setFromObject(root, true).getSize(new Vector3());
    expect(span.x).toBeCloseTo(416, 0);
    expect(span.y).toBeCloseTo(284, 0);
    expect(span.z).toBeCloseTo(822, 0);
    const ray = new Raycaster(new Vector3(), new Vector3(1, 0, 0), 0, 220);
    for (const y of [-35.9, 0, 35.9])
      for (const z of [-129.9, -114, -40, 34, 49.9]) {
        ray.ray.origin.set(-110, y, z);
        expect(ray.intersectObject(root).length, `at height ${y}, station ${z}`).toBe(0);
      }
    model.dispose();
  });
}
