// Stormwell: a refinery that hangs from lift cells in the eye of a storm, deep in a gas giant.
import * as K from './kit.js';
import { STORMWELL as MAP } from './layout.js';

const { THREE, V, hdr, PAINT } = K;
const BOLT = hdr(0.72, 0.70, 1, 13);

/** Light inside cloud, shared by the walls, the floor and the puffs. */
const CLOUD = /* glsl */ `
uniform vec3 uFlashAt[3]; uniform vec3 uFlash[3]; uniform vec3 uEye; uniform float uFloor;
vec3 murk(vec3 d){ return mix(vec3(.060, .012, .008), vec3(.012, .008, .014), smoothstep(-.35, .30, d.y)); }
vec3 cloudLight(vec3 p, vec3 n, float cavity){
  float depth = exp(-max(0., p.y - uFloor) / 2300.);
  vec3 c = vec3(.022, .013, .021) * (.35 + .65 * max(0., n.y)) * cavity;
  c += vec3(1.25, .20, .045) * depth * (.16 + .95 * max(0., -n.y * .75 + .25)) * cavity;
  for (int i = 0; i < 3; i++) {
    vec3 to = uFlashAt[i] - p; float q = dot(to, to) / 1e6;
    c += uFlash[i] * (.25 + .75 * max(0., dot(n, normalize(to)) * .7 + .3)) * cavity / (.35 + q);
  }
  return c;
}
vec3 haze(vec3 c, vec3 p){ vec3 d = p - uEye; float l = length(d); return mix(murk(d / l), c, exp(-l / 15000.)); }`;

const WALL_VERT = `${K.NOISE}
uniform float uFloor; uniform float uKind; out vec3 vP; out vec3 vN;
vec3 place(vec2 u){
  float a = u.x * 6.2831853;
  if (uKind < .5) {
    float y = mix(-5200., 15000., u.y);
    float tw = a + y / 5200.; vec3 q = vec3(cos(tw) * 3.1, y / 2600., sin(tw) * 3.1);
    float r = 8600. + 1200. * smoothstep(500., 4500., y) - 5600. * smoothstep(5000., 15000., y) - 900. * smoothstep(-1500., -5000., y);
    r -= 2300. * (fbm(q, 4) + .25 * ridged(q * 1.7, 3));
    return vec3(cos(a) * r, y, sin(a) * r);
  }
  float r = mix(150., 11500., u.y * u.y * .6 + u.y * .4);
  float s = a + 2.6 * log(r / 900. + .35);
  vec3 q = vec3(cos(s) * 1.9, r / 3600., sin(s) * 1.9);
  return vec3(cos(a) * r, uFloor + 1000. * fbm(q * 1.3, 4) + 450. * ridged(q * vec3(2.2, .9, 2.2), 3) - 1500. * exp(-r / 900.) + 900. * smoothstep(6000., 11000., r), sin(a) * r);
}
void main(){
  float e = .0022; vec3 p = place(uv), pu = place(uv + vec2(e, 0.)), pv = place(uv + vec2(0., e));
  vec3 n = normalize(cross(pv - p, pu - p)); vN = uKind < .5 ? -n * sign(dot(n, vec3(p.x, 0., p.z))) : n * sign(n.y);
  vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;
const WALL_FRAG = `${CLOUD}
uniform float uKind; in vec3 vP; in vec3 vN;
float puff(vec3 p){ float b = 1. - abs(gnoise(p)) * 1.5; float s = b * .55; p = p * 2.1 + 5.; b = 1. - abs(gnoise(p)) * 1.5; s += b * .27; p = p * 2.2 + 9.; b = 1. - abs(gnoise(p)) * 1.5; s += b * .14; p = p * 2.1; return s + .07 * gnoise(p * 1.9); }
void main(){
  vec3 p = vP; vec3 w = p + 420. * vec3(gnoise(p / 1500.), gnoise(p / 1500. + 7.), gnoise(p / 1500. + 13.));
  float s = 1250., e = .05; vec3 q = w / s; float h = puff(q);
  vec3 g = vec3(puff(q + vec3(e, 0., 0.)), puff(q + vec3(0., e, 0.)), puff(q + vec3(0., 0., e))) - h;
  vec3 n = normalize(normalize(vN) - g / e * .42);
  float cavity = .16 + 1.15 * smoothstep(.22, .85, h);
  vec3 c = cloudLight(p, n, cavity);
  if (uKind > .5) {
    // The deep layer burns through the gaps in the floor.
    float r = length(p.xz);
    float gap = smoothstep(.62, .25, h) * smoothstep(300., -700., p.y - uFloor - 250.);
    c += mix(vec3(1.0, .11, .02), vec3(2.6, .72, .15), gap * smoothstep(3800., 200., r)) * gap * (.5 + 1.6 * exp(-r / 2600.));
  }
  outColor = vec4(haze(c, p), 1.);
}`;

/** A lift cell: a ribbed gas bag with a net, a collar of lamps and tackle down to the decks. */
function cell(w, c, r) {
  const N = 24; const M = 14;
  const at = (i, k) => { const t = (i / M) * Math.PI; const a = (k / N) * Math.PI * 2; const b = 1 + 0.018 * Math.cos(k * Math.PI); return V(c.x + Math.sin(t) * Math.cos(a) * c.r * b, c.y + Math.cos(t) * c.r * 1.28, c.z + Math.sin(t) * Math.sin(a) * c.r * b); };
  for (let i = 0; i < M; i++) for (let k = 0; k < N; k++) {
    w.paint(k % 6 === 0 ? PAINT.rust : PAINT.bone, 0.55 + 0.25 * r());
    w.hull.quad(at(i, k + 1), at(i, k), at(i + 1, k), at(i + 1, k + 1));
  }
  w.paint(PAINT.dark);
  for (let k = 0; k < N; k += 3) for (let i = 0; i < M; i++) w.hull.rod(at(i, k).sub(c).multiplyScalar(1.012).add(c), at(i + 1, k).sub(c).multiplyScalar(1.012).add(c), 5, 4);
  const y = c.y - c.r * 1.16;
  w.drum(V(c.x, y - 90, c.z), V(c.x, y, c.z), 130, 14);
  for (let k = 0; k < 8; k++) { const a = (k / 8) * 6.283; w.light(V(c.x + Math.cos(a) * 134, y - 40, c.z + Math.sin(a) * 134), 10, k % 4 ? K.LAMP : K.RED); }
  return V(c.x, y - 90, c.z);
}

function refinery(kit, r) {
  const w = new K.Works(kit);
  const R = MAP.riser;
  for (let y = R.bottom; y < R.top; y += 300) {
    w.paint((y / 300) & 1 ? PAINT.grey : PAINT.bone, 0.75);
    w.hull.rod(V(0, y, 0), V(0, y + 300, 0), R.r, 16);
    w.paint(PAINT.rust, 0.8);
    w.drum(V(0, y, 0), V(0, y + 46, 0), R.r * 1.28, 16);
    for (let k = 0; k < 4; k++) { const a = k * 1.571 + 0.78; w.paint(PAINT.dark); w.hull.rod(V(Math.cos(a) * 160, y, Math.sin(a) * 160), V(Math.cos(a) * 160, y + 300, Math.sin(a) * 160), 15, 6); }
    w.light(V(R.r * 1.3, y + 24, 0), 9, K.RED); w.light(V(-R.r * 1.3, y + 24, 0), 9, K.LAMP); w.light(V(0, y + 24, R.r * 1.3), 9, K.LAMP);
  }
  for (const d of MAP.decks) {
    w.paint(PAINT.dark, 1.1);
    w.drum(V(0, d.y - 44, 0), V(0, d.y, 0), d.r, 8);
    w.paint(PAINT.rust, 0.8);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * 6.283; const b = ((k + 1) / 8) * 6.283; w.hull.rod(V(Math.cos(a) * d.r, d.y + 14, Math.sin(a) * d.r), V(Math.cos(b) * d.r, d.y + 14, Math.sin(b) * d.r), 9, 5); w.truss(V(Math.cos(a) * d.r * 0.94, d.y - 44, Math.sin(a) * d.r * 0.94), V(Math.cos(a) * 130, d.y - 420, Math.sin(a) * 130), 30, 4, 6, PAINT.grey); }
    const keep = w.hull.frame.clone();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283; const k = d.r * 0.62;
      const spot = new THREE.Matrix4().makeRotationY(-a).setPosition(Math.cos(a) * k, d.y, Math.sin(a) * k);
      w.frame(spot); w.town(r, 9, V(d.r * 0.2, 0, d.r * 0.2), { top: 190 });
      w.frame(spot.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI).setPosition(0, -44, 0))); w.town(r, 6, V(d.r * 0.18, 0, d.r * 0.18), { top: 150 });
    }
    w.frame(keep);
  }
  for (const m of MAP.masts) {
    const a = Math.atan2(m.z, m.x); const dir = V(Math.cos(a), 0, Math.sin(a));
    w.truss(dir.clone().multiplyScalar(MAP.decks[0].r * 0.9).setY(-60), V(m.x, -60, m.z), 92, 8, 20, PAINT.grey);
    w.paint(PAINT.bone, 0.7);
    w.hull.rod(dir.clone().multiplyScalar(500).setY(-60), V(m.x, -60, m.z), 26, 8);
    w.truss(V(m.x, m.bottom, m.z), V(m.x, m.top - 200, m.z), 64, 6, 22, PAINT.rust);
    w.paint(PAINT.bone);
    w.hull.rod(V(m.x, m.top - 220, m.z), V(m.x, m.top, m.z), 9, 6);
    for (let k = 0; k < 4; k++) w.drum(V(m.x, m.top - 260 + k * 44, m.z), V(m.x, m.top - 246 + k * 44, m.z), 62 - k * 9, 12);
    w.drum(V(m.x, -130, m.z), V(m.x, 20, m.z), 120, 12);
    w.light(V(m.x, m.bottom, m.z), 14, K.RED); w.light(V(m.x + 125, -50, m.z), 12, K.LAMP);
  }
  for (const c of MAP.cells) {
    const low = cell(w, c, r);
    w.paint(PAINT.dark);
    w.hull.rod(low, V(c.x * 0.3, MAP.decks[1].y + 10, c.z * 0.3), 9, 5);
    w.hull.rod(low, V(c.x * 0.5, 10, c.z * 0.5), 9, 5);
    w.truss(low, V(0, 1500, 0), 34, 4, 9, PAINT.grey);
  }
  // Flare stacks on the main deck.
  for (const k of [0.4, 2.2, 3.7]) w.truss(V(Math.cos(k) * 520, 0, Math.sin(k) * 520), V(Math.cos(k) * 640, 420, Math.sin(k) * 640), 26, 3, 9, PAINT.rust);
  return w;
}

export function build(kit, shot) {
  const r = K.rng(77);
  const scene = new THREE.Scene();
  const wow = shot === 'wow';
  const camera = new THREE.PerspectiveCamera(wow ? 58 : 66, kit.width / kit.height, 2, 100000);
  if (wow) { camera.position.set(-1750, -820, 5150); camera.lookAt(150, 330, 0); } else { camera.position.set(2380, -760, 1420); camera.lookAt(-330, 860, 520); camera.rotateZ(-0.16); }
  camera.updateMatrixWorld(true);

  const hit = wow ? V(MAP.masts[1].x, MAP.masts[1].top, MAP.masts[1].z) : V(0, MAP.riser.top, 0);
  const flashes = wow
    ? [[V(3600, 2700, -4300), hdr(0.62, 0.52, 1, 2.6)], [V(-5200, 1400, -4800), hdr(0.5, 0.36, 0.9, 0.9)], [V(600, -2700, -6200), hdr(1, 0.25, 0.1, 0.8)]]
    : [[V(-3600, 3300, -2200), hdr(0.62, 0.55, 1, 3.4)], [V(-900, 4200, -5200), hdr(0.6, 0.5, 1, 1.6)], [V(-5200, 300, 1500), hdr(0.7, 0.3, 0.5, 0.8)]];
  const uniforms = { uFlashAt: { value: flashes.map((f) => f[0]) }, uFlash: { value: flashes.map((f) => f[1]) }, uFloor: { value: MAP.floor } };
  K.createSky(kit, scene, camera, `${CLOUD.replace('uniform vec3 uEye;', '')}
    vec3 sky(vec3 d){ return murk(d) * 1.6 + vec3(.9, .13, .03) * smoothstep(-.15, -.9, d.y) + uFlash[0] * .05 * pow(max(0., dot(d, normalize(uFlashAt[0]))), 4.) + vec3(.16, .15, .20) * smoothstep(.45, 1., d.y); }`, uniforms, 0.9);
  for (const [kind, seg] of [[0, [220, 80]], [1, [180, 90]]]) {
    const m = K.shader(WALL_VERT, WALL_FRAG, { ...uniforms, uEye: { value: camera.position.clone() }, uKind: { value: kind } }, { side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, ...seg), m);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  scene.fog = new THREE.FogExp2(new THREE.Color(0.036, 0.014, 0.014), 0.000085);

  const key = flashes[0][0].clone().add(V(0, 600, 0));
  K.keyLight(scene, key, new THREE.Color(0.66, 0.66, 1), wow ? 3.6 : 5.5, V(0, 500, wow ? 1500 : 0), wow ? 4200 : 2600);
  K.fillLight(scene, V(0.15, -1, 0.35), new THREE.Color(1, 0.22, 0.06), wow ? 4.4 : 3.2);
  K.fillLight(scene, V(-0.6, 0.5, 1), new THREE.Color(0.5, 0.45, 0.62), 0.5);

  refinery(kit, r).addTo(scene);
  K.addCapital(scene, 0, V(0, 0, MAP.berth), -Math.PI / 2);
  K.addCapital(scene, 1, V(0, 0, -MAP.berth), -Math.PI / 2);

  const ribbons = new K.Ribbons(camera.position);
  const air = new K.Billboards(camera);
  const dark = hdr(0.018, 0.010, 0.012);
  // Flares on the stacks, and the glow each throws.
  for (const k of [0.4, 2.2, 3.7]) {
    const p = V(Math.cos(k) * 640, 430, Math.sin(k) * 640);
    for (let i = 0; i < 5; i++) air.add(p.clone().add(V(i * 9, i * 30, -i * 6)), 34 + i * 10, hdr(1, 0.34, 0.06, 2.6), K.FIRE, { seed: k * 9 + i, alpha: 0.95 - i * 0.13 });
    air.add(p, 420, hdr(1, 0.3, 0.05, 0.9));
    K.lamp(scene, p.clone().add(V(0, 60, 0)), new THREE.Color(1, 0.42, 0.12), 9, 300);
  }
  // Rising columns: soft cloud towed up in a slow screw, with sparks of hot dust.
  for (const v of MAP.vents) {
    for (let i = 0; i < 9; i++) {
      const y = MAP.floor + 500 + i * 470; const a = i * 1.1 + v.x;
      const p = V(v.x + Math.cos(a) * 130, y, v.z + Math.sin(a) * 130);
      if (p.distanceTo(camera.position) < 900) continue;
      air.add(p, 300 + 20 * i, dark, K.SMOKE, { seed: i + v.z * 0.01, light: hdr(0.9, 0.17, 0.05, 0.9 * Math.exp(-i / 4) + 0.06), alpha: 0.5 * Math.exp(-i / 7) });
    }
    for (let i = 0; i < 50; i++) {
      const a = r() * 6.28; const d = v.r * Math.sqrt(r()); const y = MAP.floor + 600 + r() * 5200;
      const p = V(v.x + Math.cos(a) * d, y, v.z + Math.sin(a) * d);
      ribbons.add([p, p.clone().add(V(0, 70 + r() * 90, 0))], 2.2, hdr(1, 0.3, 0.08, 1.6));
    }
  }
  // Scud between the camera and the walls.
  for (let i = 0; i < 16; i++) {
    const a = r() * 6.28; const d = 4300 + r() * 1700; const y = -2900 + r() * 1500;
    const p = V(Math.cos(a) * d, y, Math.sin(a) * d);
    if (p.distanceTo(camera.position) > 1800) air.add(p, 700 + r() * 700, dark, K.SMOKE, { seed: r() * 90, light: hdr(0.7, 0.13, 0.04, 0.5), alpha: 0.7, stretch: 1.7 });
  }

  const fighters = [];
  const fly = (cls, team, pos, look, o = {}) => { const s = K.addShip(scene, cls, team, pos, look, o); fighters.push(s); K.trail(ribbons, s, team, o.tail ?? 130, { gain: 0.9 }); return s; };
  if (wow) {
    ribbons.lightning(V(3300, 4300, -3300), hit, BOLT, 15, r, { depth: 3 });
    ribbons.lightning(V(-5100, 3600, -4700), V(-4600, -900, -5300), BOLT.clone().multiplyScalar(0.35), 14, r, { depth: 2 });
    air.add(hit, 560, hdr(0.5, 0.5, 1, 0.9));
    K.lamp(scene, hit, new THREE.Color(0.66, 0.68, 1), 14, 420);
    const at = (f, s, u) => V(f, u, -s).applyQuaternion(new THREE.Quaternion()).applyMatrix4(new THREE.Matrix4().makeBasis(V(0.33, 0.2, -0.93).normalize(), V(0, 1, 0), V(-0.93, 0, -0.33).normalize())).add(camera.position);
    fly('fighter', 0, at(62, -19, -9), V(0.3, 0.2, -1), { roll: -0.35 });
    fly('interceptor', 0, at(118, 14, -32), V(0.28, 0.22, -1), { roll: -0.2, boost: true });
    fly('bomber', 0, at(150, -84, 24), V(0.3, 0.2, -1), { roll: -0.15 });
    for (let i = 0; i < 4; i++) fly('fighter', 1, V(900 + i * 110, 120 + 60 * i, -900 + i * 90), V(-0.3, -0.1, 1), { tail: 600 });
  } else playUpdraft(scene, camera, fly, ribbons, air, r, hit, dark);
  ribbons.addTo(scene);
  air.addTo(scene, V(0, -1, 0), 3);

  const overlay = wow ? null : { dead: true, warn: 'INSTRUMENTS OUT', marks: [] };
  return { scene, camera, overlay, look: { exposure: wow ? 1.15 : 1.05, speed: wow ? 0 : 0.14 } };
}

/** Thrown upward in a rising column while the riser takes the strike. */
function playUpdraft(scene, camera, fly, ribbons, air, r, hit, dark) {
  const f = V(0, 0, 0); camera.getWorldDirection(f);
  const s = V(1, 0, 0).applyQuaternion(camera.quaternion); const u = V(0, 1, 0).applyQuaternion(camera.quaternion);
  const at = (a, b, c) => camera.position.clone().addScaledVector(f, a).addScaledVector(s, b).addScaledVector(u, c);
  fly('fighter', 0, at(26, 0, -6), f.clone().add(V(0.02, 0.24, 0)), { roll: 0.3, boost: true, tail: 50 });
  fly('fighter', 1, at(260, -44, 34), f.clone().add(V(0.2, 0.5, 0)), { roll: -0.9, tail: 180 });
  fly('interceptor', 0, at(330, 78, -22), f.clone().add(V(0, 0.3, 0)), { roll: 0.9, tail: 160 });
  ribbons.lightning(V(-2200, 6200, -1900), hit, BOLT, 17, r, { depth: 3 });
  const deck = V(330, 905, 200);
  ribbons.lightning(hit, deck, BOLT, 12, r, { depth: 1, jag: 0.09 });
  ribbons.lightning(deck, V(MAP.masts[5].x, MAP.masts[5].top, MAP.masts[5].z), BOLT, 9, r, { depth: 3, jag: 0.13 });
  ribbons.lightning(deck, V(560, 30, 260), BOLT, 8, r, { depth: 1 });
  for (const [p, k] of [[hit, 900], [deck, 420], [V(MAP.masts[5].x, MAP.masts[5].top, MAP.masts[5].z), 400]]) air.add(p, k, hdr(0.5, 0.5, 1, 0.8));
  K.lamp(scene, deck.clone().add(V(160, 80, 120)), new THREE.Color(0.68, 0.7, 1), 7, 420);
  // Air streaming up past the ship.
  for (let i = 0; i < 230; i++) {
    const p = at(30 + r() * 700, (r() - 0.5) * 420, (r() - 0.5) * 300);
    ribbons.add([p, p.clone().add(V(0, 12 + r() * 34, 0))], 0.10 + r() * 0.2, hdr(0.9, 0.5, 0.4, 0.9));
  }
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 6.28;
    air.add(at(420 + r() * 300, Math.cos(a) * 330, Math.sin(a) * 210), 110 + r() * 90, dark, K.SMOKE, { seed: r() * 90, light: hdr(0.55, 0.16, 0.10, 0.7), alpha: 0.42, stretch: 0.6, roll: 0.2 });
  }
}
