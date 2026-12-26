import * as THREE from 'three';
import type { GameRenderer } from '../shared/types';

// STUB. The render module replaces this file's body and keeps the signature.
export function createRenderer(canvas: HTMLCanvasElement): GameRenderer {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 1, 50000);
  return {
    renderMatch: () => gl.render(scene, camera),
    renderMenu: () => gl.render(scene, camera),
    project: () => ({ x: 0, y: 0, behind: true }),
    resize(w, h, pr) {
      gl.setPixelRatio(pr);
      gl.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    dispose: () => gl.dispose(),
  };
}
