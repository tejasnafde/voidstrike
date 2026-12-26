import * as THREE from 'three';
import type { HardpointState, ShipClassId, Team } from '../../shared/types';

// STUB. The ship-model module replaces these bodies and keeps the signatures.
// Models are built in code (no asset files), face -Z, sit at the origin, and
// are in metres. Each call returns a fresh object the caller may add to a scene.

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

export function buildShipModel(_cls: ShipClassId, _team: Team): ShipModel {
  const root = new THREE.Mesh(new THREE.ConeGeometry(4, 16, 6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
  return { root, engines: [new THREE.Vector3(0, 0, 8)], muzzles: [new THREE.Vector3(0, 0, -8)], update() {}, dispose() {} };
}

export function buildCapitalModel(_team: Team, _hardpoints: readonly HardpointState[]): CapitalModel {
  const root = new THREE.Mesh(new THREE.BoxGeometry(160, 90, 800), new THREE.MeshStandardMaterial());
  return { root, hardpoints: new Map(), update() {}, dispose() {} };
}
