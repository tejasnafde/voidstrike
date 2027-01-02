import * as THREE from 'three';
import type { Showcase } from '../shared/types';
import { fitBeside } from './camera';
import type { ModelBuilders } from './fleet';
import { SHIP_SIZE } from './fleet';
import { blit, compileFullscreen, fullscreenMaterial } from './fullscreen';
import type { ShipModel } from './ships';

// The menu when its bay is late or cannot be drawn: the chosen ship, plainly lit, on a dark
// ground. Two small shaders and an 8-bit target, so it works where the real picture does not.

const COPY = /* glsl */ `
uniform sampler2D uTex;
void main(){
  vec4 c = texture(uTex, vUv);
  vec3 lit = mix(vec3(.012, .018, .03), vec3(.05, .07, .10), vUv.y) * (1. - c.a) + c.rgb;
  // Light adds up in linear numbers; the canvas wants them the way a screen does.
  outColor = vec4(pow(lit, vec3(1. / 2.2)), 1.);
}`;

export interface PlainMenu {
  render(showcase: Showcase, width: number, height: number, dt: number): void;
  dispose(): void;
}

export function createPlainMenu(gl: THREE.WebGLRenderer, build: ModelBuilders): PlainMenu {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.3, 400);
  const paint = new THREE.MeshLambertMaterial({ color: 0x8b95a5 });
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
  // On the camera's side, or the ship would be a silhouette.
  sun.position.set(3, 5, 4);
  scene.add(sun, new THREE.HemisphereLight(0x9fb4d8, 0x20242c, 0.9));
  const target = new THREE.WebGLRenderTarget(16, 16, { samples: 4 });
  const copy = fullscreenMaterial(COPY, { uTex: { value: target.texture } });

  const sample = new THREE.Mesh(new THREE.BoxGeometry(), paint);
  scene.add(sample);
  gl.setRenderTarget(target);
  gl.compile(scene, camera);
  gl.setRenderTarget(null);
  scene.remove(sample);
  sample.geometry.dispose();
  void compileFullscreen(gl, [copy], null);

  let ship: ShipModel | null = null;
  let key = '';
  let time = 0;
  return {
    render(showcase, width, height, dt) {
      const next = `${showcase.cls}/${showcase.team}`;
      if (next !== key) {
        key = next;
        if (ship) { scene.remove(ship.root); ship.dispose(); }
        ship = build.ship(showcase.cls, showcase.team);
        scene.add(ship.root);
      }
      // Every frame: a ship made early gets its real meshes later.
      ship!.root.traverse((o) => {
        const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        if (!m.isMesh || m.material === paint) return;
        if (m.material.transparent) m.layers.disableAll();
        else m.material = paint;
      });
      time += dt;
      const { length } = SHIP_SIZE[showcase.cls];
      const a = 0.62 + time * 0.055;
      const far = length * 1.55 + 7;
      camera.position.set(Math.sin(a) * far, length * 0.13 + 2, Math.cos(a) * far);
      camera.lookAt(0, 0, 0);
      camera.aspect = width / height;
      fitBeside(camera, showcase.cls, [36, 72], showcase.clearLeft ?? 0, showcase.clearRight ?? 0, showcase.clearTop ?? 0);
      target.setSize(width, height);
      gl.setRenderTarget(target);
      // See-through where no ship is, so the ground shows.
      gl.setClearAlpha(0);
      gl.clear();
      gl.setClearAlpha(1);
      gl.render(scene, camera);
      blit(gl, copy, null);
    },
    dispose() {
      ship?.dispose();
      paint.dispose(); copy.dispose(); target.dispose();
    },
  };
}
