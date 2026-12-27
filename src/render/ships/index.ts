import * as THREE from 'three';
import type { HardpointState, ShipClassId, Team } from '../../shared/types';

import { fighter } from './fighters';
import { capital, equipment, mount } from './capitals';
import { finish, plumes } from './finish';
import { buildCapitalModelGltf, buildShipModelGltf, hasCapitalModel, hasShipModel, whenShipModelsLoad } from './gltf';
export { preloadShipModels, shipModelsSettled, shipModelTextures } from './gltf';
export { previewMounts } from './capitals';

// Models face -Z, sit at the origin, and are in metres. Each call returns a fresh
// object the caller may add to a scene. The Blender models (./gltf) are used once
// preloadShipModels() has them; until then, or if a file is missing, code-built ones.

export interface ShipModel {
  root: THREE.Object3D;
  /** Local-space engine nozzle positions, for exhaust and trails. */
  engines: THREE.Vector3[];
  /** Local-space gun muzzle positions, for muzzle flashes. */
  muzzles: THREE.Vector3[];
  /** Call each frame: animates engine glow, lights, moving parts. */
  update(dtSec: number, s: { throttle: number; boosting: boolean; hullFrac: number }): void;
  dispose(): void;
}

export interface CapitalModel {
  root: THREE.Object3D;
  /** Hardpoint id to the object that shows it; hide or swap it when destroyed. */
  hardpoints: Map<number, THREE.Object3D>;
  update(dtSec: number, s: { hullFrac: number; shielded: boolean }): void;
  dispose(): void;
}

export function buildShipModel(cls: ShipClassId, team: Team): ShipModel {
  if (hasShipModel(cls, team)) return buildShipModelGltf(cls, team);
  const early = codeShip(cls, team);
  const { root, engines, muzzles } = early;
  let shown: ShipModel = early;
  // A ship made too early changes in place, so whoever holds it need not know.
  const cancel = whenShipModelsLoad(() => {
    if (!hasShipModel(cls, team)) return;
    const next = buildShipModelGltf(cls, team);
    root.clear();
    root.levels.length = 0;
    root.add(next.root);
    // Callers may have counted the engines already: the list may grow but not shrink.
    const count = Math.max(engines.length, next.engines.length);
    for (let i = 0; i < count; i++) engines[i] = next.engines[Math.min(i, next.engines.length - 1)]!.clone();
    shown.dispose();
    shown = next;
  });
  return {
    root,
    engines,
    muzzles,
    update: (dt, s) => shown.update(dt, s),
    dispose() {
      cancel();
      shown.dispose();
    },
  };
}

function codeShip(cls: ShipClassId, team: Team): ShipModel & { root: THREE.LOD } {
  const skin = finish(team, false, cls);
  const root = new THREE.LOD();
  const near = fighter(cls, team, false);
  const detailed = new THREE.Mesh(near.geometry, skin.material);
  const far = new THREE.Mesh(fighter(cls, team, true).geometry, skin.material);
  const canopy = new THREE.Mesh(
    near.glass!,
    new THREE.MeshStandardMaterial({
      color: team ? 0x361320 : 0x062842,
      roughness: 0.095,
      metalness: 0.56,
      transparent: true,
      opacity: 0.52,
      envMapIntensity: 2.1,
    }),
  );
  detailed.add(canopy);
  root.addLevel(detailed, 0);
  root.addLevel(far, 220, 0.12);
  far.visible = false;
  const jets = plumes(near.ports, skin);
  root.add(jets);
  return {
    root,
    muzzles: near.muzzles,
    engines: near.ports.filter((port) => !port[4]).map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    update(dt, { throttle, boosting, hullFrac }) {
      skin.animate(dt, hullFrac, throttle, Number(boosting), false);
    },
    dispose() {
      canopy.geometry.dispose();
      canopy.material.dispose();
      detailed.geometry.dispose();
      far.geometry.dispose();
      jets.geometry.dispose();
      jets.material.dispose();
      skin.dispose();
    },
  };
}

export function buildCapitalModel(team: Team, hardpoints: readonly HardpointState[]): CapitalModel {
  // Chosen once: the fleet copies a capital ship as soon as it has it, so no change in place.
  if (hasCapitalModel(team)) return buildCapitalModelGltf(team, hardpoints);
  const skin = finish(team, true);
  const root = new THREE.Mesh(capital(team).geometry(), skin.material);
  const gear = equipment(skin.material);
  const vents = plumes(
    [
      [-30, 62, 257, 15, true],
      [30, 62, 77, 14, true],
      [0, 48, -187, 13, true],
    ],
    skin,
  );
  root.add(gear, vents);
  const objects = new Map<number, THREE.Object3D>();
  const shapes = new Map<HardpointState['kind'], THREE.BufferGeometry>();
  const exhaust = plumes([[0, 0, 30, 20]], skin);
  for (const { kind, localPos, id, alive } of hardpoints) {
    if (!shapes.has(kind)) shapes.set(kind, mount(kind, team).geometry());
    const obj = new THREE.Mesh(shapes.get(kind), skin.material);
    obj.position.fromArray(localPos);
    obj.name = kind;
    obj.visible = alive;
    if (localPos[1] < 0) obj.rotation.z = Math.PI;
    if (kind === 'engine') obj.add(exhaust.clone());
    objects.set(id, obj);
    root.add(obj);
  }
  return {
    root,
    hardpoints: objects,
    update(dt, state) {
      // A stationary capital has no pilot controls in a match. The turntable
      // can still exercise the full engine range with the fighter controls.
      const throttle = 'throttle' in state ? Number(state.throttle) : 0.54;
      const boost = 'boosting' in state ? Number(state.boosting) : 0;
      skin.animate(dt, state.hullFrac, throttle, boost, state.shielded);
    },
    dispose() {
      root.geometry.dispose();
      gear.geometry.dispose();
      gear.dispose();
      vents.geometry.dispose();
      vents.material.dispose();
      exhaust.geometry.dispose();
      exhaust.material.dispose();
      for (const shape of shapes.values()) shape.dispose();
      skin.dispose();
    },
  };
}
