// One picture: index.html?shot=sunforge-wow. Sets data-done on the body when it is drawn.
import { createKit, THREE } from './kit.js';
import { hud } from './hud.js';
import { plan } from './plan.js';

const LOADERS = {
  sunforge: () => import('./sunforge.js'),
  stormwell: () => import('./stormwell.js'),
  longfall: () => import('./longfall.js'),
  hinge: () => import('./hinge.js'),
};
const [name, shot] = new URLSearchParams(location.search).get('shot').split('-');
const width = innerWidth;
const height = innerHeight;
const canvas = document.getElementById('view');

if (shot === 'plan') {
  canvas.remove();
  document.body.append(plan(name, width, height));
} else {
  const kit = await createKit(canvas, width, height);
  const { scene, camera, look = {}, sun = null, overlay = null, before = null } = (await LOADERS[name]()).build(kit, shot);
  camera.updateMatrixWorld(true);
  kit.gl.info.reset();
  before?.(kit, camera);
  if (sun) {
    const p = camera.position.clone().addScaledVector(sun, 1e6).project(camera);
    kit.post.sunScreen.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, look.glare ?? 1);
  }
  // Counted before the post passes, which add about 13 more draws; shadow passes are included.
  const draw = kit.gl.render.bind(kit.gl);
  let counted = null;
  kit.gl.render = (s, c) => { draw(s, c); if (s === scene) counted = { calls: kit.gl.info.render.calls, triangles: kit.gl.info.render.triangles }; };
  kit.post.render(scene, camera, { time: 3.1, speed: 0, hurt: 0, fade: 0, exposure: 1, ...look });
  console.info(`STATS ${name}-${shot} draws=${counted.calls} triangles=${counted.triangles} revision=${THREE.REVISION}`);
  if (overlay) document.body.append(hud(overlay, width, height));
}
document.body.dataset.done = '1';
