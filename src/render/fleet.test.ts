import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import type { WorldState } from '../shared/types';
import { SimMatch } from './dev/simMatch';
import { Fleet, type ModelBuilders } from './fleet';
import { settle, Still } from './still';

function builders(): ModelBuilders & { capital: ReturnType<typeof vi.fn> } {
  const box = (): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  return {
    ship: vi.fn(() => ({ root: box(), engines: [new THREE.Vector3()], muzzles: [], update() {}, dispose() {} })),
    capital: vi.fn((_team, specs: { id: number }[]) => {
      const root = new THREE.Group();
      root.add(box());
      const hardpoints = new Map(specs.map((h) => { const o = box(); root.add(o); return [h.id, o as THREE.Object3D]; }));
      return { root, hardpoints, update() {}, dispose() {} };
    }),
  } as never;
}

const withCapital = (s: WorldState, alive: boolean, lost: number | null): WorldState => ({
  ...s,
  capitals: s.capitals.map((c, i) => (i ? c : { ...c, alive, hardpoints: c.hardpoints.map((h) => ({ ...h, alive: h.id !== lost })) })),
});

test('a match uses the ships and carriers that were built ahead of it', () => {
  const build = builders();
  const fleet = new Fleet(build);
  for (const _ of fleet.stock());
  const { state } = new SimMatch(3);
  const made = (build.ship as ReturnType<typeof vi.fn>).mock.calls.length;
  fleet.sync(state, 1 / 60);
  expect(build.ship).toHaveBeenCalledTimes(made);
  expect(build.capital).toHaveBeenCalledTimes(2);
  for (const c of state.capitals) {
    const v = fleet.capitals.get(c.id)!;
    expect(v.root.visible).toBe(true);
    const at = new THREE.Vector3().setFromMatrixPosition(v.model.root.matrixWorld);
    expect(at.distanceTo(new THREE.Vector3(...c.pos))).toBeLessThan(1e-3);
  }
});

test('a broken carrier is whole again in the next match, without being rebuilt', () => {
  const build = builders();
  const fleet = new Fleet(build);
  const { state } = new SimMatch(3);
  const lost = state.capitals[0]!.hardpoints[2]!.id;
  fleet.sync(withCapital(state, true, lost), 1 / 60);
  const v = fleet.capitals.get(state.capitals[0]!.id)!;
  fleet.breakCapital(v);
  fleet.sync(withCapital(state, false, lost), 1 / 60);
  const shown = (): number => { let n = 0; v.halves[0]!.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) n++; }); return n; };
  expect([v.root.visible, v.halves[0]!.root.visible]).toEqual([false, true]);
  const damaged = shown();
  fleet.sync(withCapital(state, true, null), 1 / 60);
  expect(fleet.capitals.get(state.capitals[0]!.id)).toBe(v);
  expect([v.root.visible, v.halves[0]!.root.visible]).toEqual([true, false]);
  expect(v.model.hardpoints.get(lost)!.visible).toBe(true);
  expect(shown()).toBe(damaged + 1);
});

test('still and settled objects keep their place and skip the matrix pass', () => {
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false;
  const group = new Still();
  const child = new THREE.Object3D();
  group.add(child);
  scene.add(group);
  child.position.x = 5;
  scene.updateMatrixWorld();
  expect(child.matrixWorld.elements[12]).toBe(0);
  group.still = false;
  scene.updateMatrixWorld();
  expect(child.matrixWorld.elements[12]).toBe(5);
  settle(child);
  child.position.x = 9;
  scene.updateMatrixWorld();
  expect(child.matrixWorld.elements[12]).toBe(5);
});
