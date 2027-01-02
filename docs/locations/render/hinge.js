// The Hinge: a broken jump gate. Its opening shows, and leads to, a second place under another sky.
// The engine draws the far side first, into a picture, with the same camera moved by the jump.
import * as K from './kit.js';
import { HINGE as MAP } from './layout.js';
import { mark } from './sunforge.js';

const { THREE, V, hdr, PAINT } = K;

const CINDER = /* glsl */ `
${K.STARS}
uniform vec3 uSun;
vec3 sky(vec3 d){
  float a = acos(clamp(dot(d, uSun), -1., 1.));
  float R = .40;
  vec3 x = normalize(cross(uSun, vec3(0., 1., 0.))), y = cross(x, uSun);
  vec2 q = vec2(dot(d, x), dot(d, y)) / R;
  float ang = atan(q.y, q.x);
  if (a < R) {
    float z = sqrt(max(0., 1. - dot(q, q)));
    vec3 n = vec3(q, z);
    vec3 w = vec3(fbm(n * 3., 4), fbm(n * 3. + 9., 4), fbm(n * 3. + 20., 4));
    float crust = ridged(n * 2.6 + w * 1.5, 5);
    float fine = ridged(n * 11. + w * 4., 4);
    float heat = .10 + .55 * crust * (.5 + .9 * smoothstep(-.3, .4, fbm(n * 1.7 + 4., 3))) + .17 * fine;
    vec3 c = mix(vec3(.035, .003, .002), vec3(.62, .045, .008), smoothstep(.1, .42, heat));
    c = mix(c, vec3(1.9, .34, .045), smoothstep(.42, .8, heat));
    return c * .72 * (.25 + .85 * pow(z, .6)) + vec3(.9, .10, .015) * pow(1. - z, 4.);
  }
  float e = (a - R) / R;
  float ray = .5 + .9 * smoothstep(-.3, .5, fbm(vec3(cos(ang) * 3., sin(ang) * 3., e * 1.3), 4));
  vec3 c = vec3(1., .12, .018) * exp(-e * 9.) * .8 * ray + vec3(.25, .026, .010) * exp(-e * 2.1) * ray;
  float neb = fbm(d * vec3(2.2, 3.4, 2.2) + fbm(d * 3., 3), 6);
  float lane = ridged(d * 2.4 + 5., 5);
  c += vec3(.060, .009, .007) * smoothstep(-.15, .5, neb) * (1.2 - lane);
  return c + vec3(.9, .66, .5) * stars(d, .014) * smoothstep(.0, .5, e);
}`;

const VERDIGRIS = /* glsl */ `
${K.STARS}
uniform vec3 uMoon; uniform vec3 uKey;
vec3 sky(vec3 d){
  float neb = fbm(d * vec3(1.8, 3.1, 1.8) + .8 * fbm(d * 2.7 + 3., 4), 6);
  float band = exp(-pow((d.y + .16 * d.x + .06) * 3.4, 2.));
  vec3 c = mix(vec3(.004, .013, .015), vec3(.018, .115, .098), smoothstep(-.25, .5, neb) * (.35 + .9 * band));
  c += vec3(.11, .32, .24) * pow(max(0., neb), 2.) * band * 1.4;
  float a = acos(clamp(dot(d, uMoon), -1., 1.)); float R = .30;
  if (a < R) {
    vec3 x = normalize(cross(uMoon, vec3(0., 1., 0.))), y = cross(x, uMoon);
    vec2 q = vec2(dot(d, x), dot(d, y)) / sin(R); float z = sqrt(max(0., 1. - dot(q, q)));
    vec3 n = normalize(x * q.x + y * q.y - uMoon * z);
    float lit = max(0., dot(n, uKey));
    float crack = ridged(n * 3.4 + fbm(n * 5., 3), 5); float patchy = fbm(n * 2.2 + 8., 4);
    vec3 m = mix(vec3(.10, .21, .18), vec3(.42, .55, .44), smoothstep(-.2, .4, patchy)) * (.45 + .8 * crack);
    return m * lit * 1.7 + vec3(.05, .20, .16) * pow(1. - z, 3.) * .5;
  }
  return c + vec3(.08, .30, .24) * exp(-(a - R) * 16.) * .28 + vec3(.75, .95, .9) * stars(d, .014);
}`;

/** One leaf of the gate: a run of a torus in the plane of the gate, turned about the pin at the bottom. */
function leaf(w, from, to, turn, r, spill) {
  const R = MAP.ring; const T = MAP.tube; const N = Math.round((to - from) / 3);
  const keep = w.hull.frame.clone();
  w.frame(keep.clone().multiply(new THREE.Matrix4().makeTranslation(0, -R, 0)).multiply(new THREE.Matrix4().makeRotationZ(turn)).multiply(new THREE.Matrix4().makeTranslation(0, R, 0)));
  const at = (k, rad, z) => { const a = ((from + ((to - from) * k) / N) * Math.PI) / 180; return V(Math.cos(a) * rad, Math.sin(a) * rad, z); };
  const P = [[R - T, -46], [R - T * 0.5, -T], [R + T * 0.6, -T], [R + T, -40], [R + T, 40], [R + T * 0.6, T], [R - T * 0.5, T], [R - T, 46]];
  for (let k = 0; k < N; k++) {
    const a = ((from + ((to - from) * (k + 0.5)) / N) * Math.PI) / 180;
    for (let i = 0; i < 8; i++) {
      if (i === 7) { w.lamps.color = spill.clone().multiplyScalar(k % 4 === 0 ? 0.05 : 0.55 + 0.45 * r()); w.lamps.quad(at(k, ...P[7]), at(k + 1, ...P[7]), at(k + 1, ...P[0]), at(k, ...P[0])); continue; }
      const p = P[i]; const q = P[i + 1];
      w.paint([PAINT.grey, PAINT.dark, PAINT.bone, PAINT.rust][Math.floor(r() * 3.25)], 0.55 + 0.45 * r());
      w.hull.quad(at(k, ...p), at(k + 1, ...p), at(k + 1, ...q), at(k, ...q));
    }
    if (k % 2 === 0) for (const s of [-1, 1]) { w.paint(PAINT.dark, 1.2); w.hull.box(Math.cos(a) * (R + 8), Math.sin(a) * (R + 8), s * (T + 8), 120, 34 + 26 * r(), 26, new THREE.Euler(0, 0, a)); }
    if (k % 5 === 2) {
      // Coils stand on the back of the ring.
      const o = V(Math.cos(a), Math.sin(a), 0);
      w.paint(PAINT.rust, 0.8); w.drum(o.clone().multiplyScalar(R + T - 4), o.clone().multiplyScalar(R + T + 92), 46, 12);
      w.paint(PAINT.bone, 0.9); w.drum(o.clone().multiplyScalar(R + T + 30), o.clone().multiplyScalar(R + T + 50), 64, 12);
      w.light(o.clone().multiplyScalar(R + T + 98), 10, k % 2 ? K.RED : K.LAMP);
    }
    if (k % 4 === 1) { w.cabins.color = K.WARM.clone().multiplyScalar(0.3 + 0.7 * r()); for (const s of [-1, 1]) w.cabins.box(Math.cos(a) * (R + 30), Math.sin(a) * (R + 30), s * (T + 1), 60, 40, 4, new THREE.Euler(0, 0, a)); }
  }
  // Torn ends: bare frames that stick out past the plating.
  for (const k of [0, N]) for (const p of P) { const s = k ? 1 : -1; w.paint(PAINT.rust); w.hull.rod(at(k, ...p), at(k + s * (0.6 + 2.4 * r()), p[0] + (r() - 0.5) * 30, p[1] * (0.7 + 0.5 * r())), 6, 5); }
  w.frame(keep);
}

function gate(w, r, spill) {
  leaf(w, 96, 264, 0.13, r, spill);
  leaf(w, -84, 22, -0.13, r, spill);
  leaf(w, 40, 71, -0.16, r, spill);
  w.paint(PAINT.bone, 0.8); w.drum(V(0, -MAP.ring, -190), V(0, -MAP.ring, 190), 170, 20);
  w.paint(PAINT.rust); w.drum(V(0, -MAP.ring, -230), V(0, -MAP.ring, 230), 95, 16);
  for (const s of [-1, 1]) w.truss(V(s * 120, -MAP.ring - 60, 0), V(s * 720, -MAP.ring - 720, 0), 110, 9, 8, PAINT.grey);
  w.paint(PAINT.dark); w.hull.box(0, -MAP.ring - 720, 0, 1700, 110, 260);
  const keep = w.hull.frame.clone();
  w.frame(keep.clone().multiply(new THREE.Matrix4().makeTranslation(0, -MAP.ring - 665, 0))); w.town(r, 40, V(780, 0, 100), { top: 160 });
  w.frame(keep);
}

/** The opening, drawn from the picture of the other side. Ragged at the edge, where the light tears. */
function opening(target, radius, seed, colour, surge) {
  return new THREE.Mesh(new THREE.CircleGeometry(radius * 1.06, 96), K.shader(
    'out vec2 vQ; void main(){ vQ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    `in vec2 vQ; uniform sampler2D uFar; uniform vec2 uSize; uniform float uR, uSeed, uSurge; uniform vec3 uTint;
     void main(){
       float r = length(vQ) / uR, a = atan(vQ.y, vQ.x);
       vec3 ring = vec3(cos(a) * 2.6, sin(a) * 2.6, uSeed);
       float rag = .985 - .06 * abs(gnoise(ring * 1.6)) - .035 * ridged(ring * 4., 3);
       if (r > rag) discard;
       float e = rag - r;
       vec2 push = vQ / uR * exp(-e * 15.) * .05 + .0035 * vec2(gnoise(vec3(vQ / 120., 1.)), gnoise(vec3(vQ / 120., 7.))) * exp(-e * 4.);
       vec3 c = texture(uFar, gl_FragCoord.xy / uSize - push).rgb;
       float fil = pow(ridged(vec3(vQ / uR * 3.4, uSeed + 2.), 5), 4.);
       c += uTint * (exp(-e * 85.) * 4.5 + exp(-e * 17.) * .22 + fil * exp(-e * 13.) * (.5 + 1.1 * uSurge));
       float wave = exp(-pow((r - .55) * 26., 2.)) * uSurge; c += uTint * wave * .13 * (.3 + fil * 3.);
       outColor = vec4(c, 1.);
     }`,
    { uFar: { value: target.texture }, uSize: { value: new THREE.Vector2(target.width, target.height) }, uR: { value: radius }, uSeed: { value: seed }, uTint: { value: colour }, uSurge: { value: surge } },
    { side: THREE.DoubleSide },
  ));
}

function rocks(r, count, tint, keepOut, far) {
  const list = [];
  for (let t = 0; list.length < count && t < count * 60; t++) {
    const radius = 24 + 230 * r() ** 3.2;
    const p = V((r() * 2 - 1) * 4600, (r() * 2 - 1) * 2300, far * (500 + r() * 6200));
    if (keepOut.some(([c, d]) => p.distanceTo(c) < d + radius) || list.some((o) => o.pos.distanceTo(p) < o.radius + radius + 90)) continue;
    list.push({ pos: p, radius, spin: r(), flat: 0.55 + r() * 0.45, tint });
  }
  return list;
}

export function build(kit, shot) {
  const r = K.rng(1907);
  const wow = shot === 'wow';
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(wow ? 50 : 64, kit.width / kit.height, 2, 200000);
  if (wow) { camera.position.set(330, 395, 4330); camera.lookAt(-30, 60, 0); } else { camera.position.set(-470, 150, 470); camera.lookAt(-330, 128, 0); camera.rotateZ(0.16); }
  camera.updateMatrixWorld(true);
  const teal = hdr(0.16, 1, 0.74, 1.15);

  // ------------------------------------------------ Cinder, where the camera is
  const sun = V(wow ? -0.50 : -0.80, wow ? 0.20 : 0.16, -0.82).normalize();
  K.createSky(kit, scene, camera, CINDER, { uSun: { value: sun } }, 0.8);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.030, 0.006, 0.004), 0.00005);
  K.keyLight(scene, wow ? V(-0.9, 0.55, 0.10) : V(-0.7, 0.5, 0.35), new THREE.Color(1, 0.38, 0.17), 7.5, V(0, 0, wow ? 2000 : 0), wow ? 3600 : 1700);
  K.fillLight(scene, V(0.3, -0.5, 1), new THREE.Color(0.42, 0.18, 0.16), 0.5);
  const near = new K.Works(kit);
  gate(near, r, teal);
  for (const s of MAP.shards) { const keep = new THREE.Matrix4(); near.frame(new THREE.Matrix4().makeScale(0.34, 0.34, 0.34).setPosition(s.x, s.y, 0)); leaf(near, 20, 210, 0.1, r, teal); leaf(near, 240, 330, 0, r, teal); near.frame(keep); }
  near.addTo(scene);
  K.addCapital(scene, 0, V(0, 0, MAP.berth), -Math.PI / 2);
  K.addRocks(kit, scene, rocks(r, 70, new THREE.Color(1.5, 0.75, 0.6), [[V(0, 0, MAP.berth), 1500], [V(0, 0, 0), 1500], [camera.position, 900], [V(0, 0, 1900), 900]], 1), 12);
  K.lamp(scene, V(0, 0, 260), new THREE.Color(0.25, 1, 0.80), 2.4, 900);

  // ------------------------------------------------ Verdigris, behind the opening
  const far = new THREE.Scene();
  const moon = V(0.36, 0.20, -0.9).normalize(); const key = V(0.85, 0.5, 0.35).normalize();
  K.createSky(kit, far, camera, VERDIGRIS, { uMoon: { value: moon }, uKey: { value: key } }, 1.0);
  far.fog = new THREE.FogExp2(new THREE.Color(0.018, 0.075, 0.064), 0.000085);
  K.keyLight(far, key, new THREE.Color(0.82, 1, 0.88), 9, V(0, 0, -2600), 3600);
  K.fillLight(far, V(-0.3, 0.3, 1), new THREE.Color(0.45, 1, 0.82), 1.1);
  const wr = new K.Works(kit);
  // Dead gates in a row, and the slabs of the yard that made them.
  for (const [x, y, z, k, a, b, t] of [[-1500, 380, -5200, 1.15, 30, 250, 0.4], [1900, -700, -6400, 1.5, 100, 320, 0.9], [-2600, -900, -7800, 1.7, -40, 140, 1.4], [300, 900, -9800, 1.9, 60, 300, 0.2]]) {
    const keep = new THREE.Matrix4();
    wr.frame(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.2, t, 0)).scale(V(k, k, k)).setPosition(x, y, z));
    leaf(wr, a, b, 0, r, hdr(0.1, 0.4, 0.3, 0.05));
    wr.frame(keep);
  }
  for (let i = 0; i < 46; i++) {
    const p = V((r() * 2 - 1) * 3600, (r() * 2 - 1) * 1700, -900 - r() * 6500);
    if (p.distanceTo(V(0, 0, -MAP.berth)) < 1300 || Math.hypot(p.x, p.y) < 420) continue;
    const l = 160 + 620 * r() ** 2;
    wr.paint(r() < 0.6 ? PAINT.copper : PAINT.grey, 0.9 + 0.7 * r());
    const e = new THREE.Euler(0.2 * r(), r() * 3, 0.25 + 0.3 * r());
    wr.hull.box(p.x, p.y, p.z, 60 + 90 * r(), l, 50 + 60 * r(), e);
    wr.paint(PAINT.rust); wr.hull.box(p.x, p.y, p.z, 40 + 30 * r(), l * 1.12, 30, e);
  }
  wr.addTo(far);
  K.addCapital(far, 1, V(0, 0, -MAP.berth), -Math.PI / 2);
  K.addRocks(kit, far, rocks(r, 46, new THREE.Color(0.7, 1.25, 1.05), [[V(0, 0, -MAP.berth), 1400], [V(0, 0, 0), 900], [V(0, 0, -1900), 700]], -1), 9);

  const ribbons = new K.Ribbons(camera.position); const air = new K.Billboards(camera);
  const ribbons2 = new K.Ribbons(camera.position); const air2 = new K.Billboards(camera);
  const ships = {};
  const fly = (id, other, cls, team, pos, look, o = {}) => { const s = K.addShip(other ? far : scene, cls, team, pos, look, o); K.trail(other ? ribbons2 : ribbons, s, team, o.tail ?? 130, { gain: 0.9 }); return (ships[id] = s); };
  const at = (f, s, u) => camera.localToWorld(V(s, u, -f));
  // Arcs that crawl over the inner face of the ring.
  const rim = (a, k) => V(Math.cos(a) * k, Math.sin(a) * k, (r() - 0.5) * 60);
  for (let i = 0; i < (wow ? 5 : 12); i++) { const a = r() * 6.28; ribbons.lightning(rim(a, 830), rim(a + 0.25 + r() * 0.35, 810), hdr(0.3, 1, 0.8, 6), wow ? 2.4 : 2.2, r, { depth: 1, jag: 0.14, steps: 5 }); }
  const target = new THREE.WebGLRenderTarget(kit.width, kit.height, { type: THREE.HalfFloatType, samples: 4 });
  const door = opening(target, MAP.aperture, 3.7, teal, wow ? 0.15 : 1);
  scene.add(door);
  for (const s of MAP.shards) { const o = opening(target, s.r, s.x, teal, 0); o.position.set(s.x, s.y, 0); scene.add(o); }

  let overlay = null;
  if (wow) {
    fly('a', 0, 'fighter', 0, at(66, -14, -5), V(-0.08, -0.06, -1), { roll: 0.25 });
    fly('b', 0, 'interceptor', 0, at(125, 42, 20), V(-0.08, -0.07, -1), { roll: 0.1, boost: true });
    fly('c', 0, 'bomber', 0, at(160, 74, -20), V(-0.1, -0.06, -1), { roll: 0.15 });
    for (let i = 0; i < 4; i++) fly(`u${i}`, 1, 'fighter', 1, V(-160 + i * 120, 90 - 40 * i, -900 - 140 * i), V(0.05, 0, 1), { tail: 700 });
    const hit = V(260, -120, -1500); air2.blast(hit, 60, r);
  } else {
    const f = V(0, 0, 0); camera.getWorldDirection(f);
    fly('me', 0, 'fighter', 0, at(25, 0, -5.8), f.clone().add(V(0.05, 0.02, 0)), { roll: 0.42, boost: true, tail: 50 });
    fly('foe', 1, 'fighter', 1, V(-250, 236, -420), V(0.5, 0.05, -1), { roll: -0.8, tail: 240 });
    fly('mate', 1, 'interceptor', 0, V(-60, 40, -260), V(0.1, 0.1, -1), { roll: 0.5, tail: 200 });
    for (const s of [-3.2, 3.2]) { const from = at(70, s, -3); ribbons.bolt(from, ships.foe.object.position.clone().sub(from).normalize(), 34, 0, 0.5); const q = at(700, s + 30, 20); ribbons2.bolt(q, ships.foe.object.position.clone().sub(q).normalize(), 40, 0, 0.8); }
    for (let i = 0; i < 150; i++) { const p = at(30 + r() * 420, (r() - 0.5) * 360, (r() - 0.5) * 240); if (p.z > 20) ribbons.add([p, p.clone().addScaledVector(p.clone().multiplyScalar(-1).setZ(-300).normalize(), 8 + r() * 18)], 0.07 + r() * 0.14, hdr(0.5, 1, 0.85, 1.1)); }
    overlay = { warn: 'SURGE IN 1.6 s', speed: 342, shield: 72, marks: [mark(camera, ships.foe, 1, 'Talon  910 m'), mark(camera, ships.mate, 0, 'Pascal')] };
  }
  for (const [g, a, s] of [[ribbons, air, scene], [ribbons2, air2, far]]) { g.addTo(s); if (a.list.length) a.addTo(s, V(0, 1, 0)); }

  return {
    scene, camera, overlay, look: { exposure: 1.05, speed: wow ? 0 : 0.12 },
    before(k, cam) { k.gl.setRenderTarget(target); k.gl.clear(); k.gl.render(far, cam); k.gl.setRenderTarget(null); },
  };
}
