import * as THREE from 'three';

/** A group whose whole subtree sits out the per-frame matrix pass while `still` is set. */
export class Still extends THREE.Group {
  still = true;

  override updateMatrixWorld(force?: boolean): void {
    if (!this.still || force) super.updateMatrixWorld(force);
  }
}

/** Fixes an object and all below it where they are now: their matrices are never rebuilt. */
export function settle(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((o) => { o.matrixAutoUpdate = false; });
}
