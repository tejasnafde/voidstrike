// The Long Fall: a space elevator that has just been cut. The place falls with it, so the tether
// stands still in the game's own space and the planet comes up instead.
import * as K from './kit.js';
import { LONGFALL as MAP } from './layout.js';
import { mark } from './sunforge.js';

const { THREE, V, hdr, PAINT } = K;

const SKY = /* glsl */ `
${K.STARS}
uniform vec3 uSun;
const float R = 3000., H = 130.; // km
float land(vec3 n){ return fbm(n * 5. + 3., 6) + .03; }
vec3 air(vec3 d, float h, float warm){
  float s = max(0., dot(d, uSun));
  float az = dot(normalize(vec2(d.x, d.z)), normalize(uSun.xz));
  float lit = smoothstep(-.25, 1., az);
  vec3 low = mix(vec3(.10, .010, .012), vec3(1.9, .24, .035), lit * lit);
  vec3 mid = mix(vec3(.018, .006, .016), vec3(.55, .07, .035), lit);
  vec3 high = mix(vec3(.004, .007, .018), vec3(.05, .05, .11), lit);
  return low * exp(-h / 9.) + mid * exp(-h / 24.) + high * exp(-h / 62.) + vec3(2.4, .8, .22) * pow(s, 340.) * exp(-h / 20.) + vec3(.7, .12, .03) * pow(s, 24.) * exp(-h / 30.);
}
vec3 sky(vec3 d){
  vec3 o = uEye * .001 + vec3(0., R + H, 0.);
  float b = dot(o, d), c = dot(o, o) - R * R, disc = b * b - c;
  if (b < 0. && disc > 0.) {
    float t = -b - sqrt(disc);
    vec3 p = o + d * t, n = p / R;
    float mu = max(0., -dot(n, d));
    float day = dot(n, uSun);
    float l = land(n * 3.1);
    float coast = smoothstep(.0, .02, l);
    vec3 w = vec3(gnoise(n * 40.), gnoise(n * 40. + 9.), gnoise(n * 40. + 31.));
    float cl = smoothstep(-.02, .42, fbm(n * vec3(46., 46., 30.) + w * 1.4, 6) + .22 * fbm(n * 9. + 7., 3));
    float cb = fbm(n * vec3(46., 46., 30.) + w * 1.4 + uSun * .09, 6);
    vec3 glow = mix(vec3(.16, .018, .010), vec3(1.5, .42, .13), smoothstep(-.03, .10, day));
    float sunlit = smoothstep(-.075, .05, day);
    vec3 ground = mix(vec3(.006, .009, .013), vec3(.030, .021, .016), coast);
    vec3 col = ground * (.25 + 2.2 * glow * sunlit);
    col += coast * 0. + vec3(.55, .13, .04) * (1. - coast) * sunlit * pow(max(0., dot(reflect(d, n), uSun)), 30.);
    // Towns on the dark side: knots of light along coasts and valleys.
    float seat = smoothstep(.10, .48, fbm(n * 95. + 4., 4)) * coast * smoothstep(.30, .02, l);
    vec3 cellp = n * 2100.; float spark = pow(hash13(floor(cellp)), 5.) * smoothstep(.62, .1, length(fract(cellp) - .5));
    col += vec3(1., .44, .12) * seat * (spark * 3.4 + .07) * (1. - cl * .8) * smoothstep(.06, -.04, day);
    vec3 cloud = vec3(.011, .010, .016) + glow * sunlit * (.13 + 1.5 * clamp(.35 + (fbm(n * vec3(46., 46., 30.) + w * 1.4, 6) - cb) * 5., 0., 1.));
    col = mix(col, cloud, cl * .86);
    float haze = exp(-mu * 7.5);
    return mix(col, air(normalize(vec3(d.x, 0., d.z)), 0., 1.) * .8, clamp(haze, 0., 1.)) ;
  }
  float h = (b < 0. ? sqrt(max(0., dot(o, o) - b * b)) : length(o)) - R;
  return air(d, h, 1.) + vec3(.75, .78, .85) * stars(d, .016) * smoothstep(18., 90., h) + vec3(.010, .004, .007) * smoothstep(.0, .6, fbm(d * 2., 4));
}`;

/** Centre line of the trunk with the whip passing through it at height `at`. */
const bend = (at, size) => (y) => {
  const k = (y - at) / 900;
  const s = Math.exp(-k * k);
  return V(Math.sin(k * 2.2) * s * size + 60 * Math.sin(y / 5200), y, Math.cos(k * 1.7) * s * size * 0.5);
};

function trunk(w, line, r, from, to, { broken = [] } = {}) {
  const S = MAP.strand; const C = MAP.collar;
  const strand = (y, k, rad = S.spread) => { const a = (k / 3) * 6.2832 + 0.5; return line(y).add(V(Math.cos(a) * rad, 0, Math.sin(a) * rad)); };
  const step = 125;
  for (let y = from; y > to; y -= step) {
    const near = y > -9000;
    for (let k = 0; k < 3; k++) {
      w.paint([PAINT.grey, PAINT.bone, PAINT.grey, PAINT.rust][Math.floor(r() * 3.4)], 0.55 + 0.35 * r());
      w.hull.rod(strand(y, k), strand(y - step, k), S.r, near ? 12 : 6);
      if (!near) continue;
      w.paint(PAINT.dark);
      w.hull.rod(strand(y, k, S.spread + S.r + 7), strand(y - step, k, S.spread + S.r + 7), 5, 5);
      w.hull.rod(strand(y, k), strand(y - step, (k + 1) % 3), 5, 5);
      w.hull.rod(strand(y, (k + 1) % 3), strand(y - step, k), 5, 5);
      w.hull.rod(strand(y, k), strand(y, (k + 1) % 3), 8, 5);
    }
  }
  for (let y = Math.floor(from / C.every) * C.every; y > to; y -= C.every) {
    if (broken.includes(y)) continue;
    collar(w, line(y), r, y > -9000, Math.round(y / C.every));
  }
}

/** A ring round the strands, with clamps, a walkway and lamps. The orange clamps are what a shot can break. */
function collar(w, c, r, near, n) {
  const C = MAP.collar; const N = near ? 24 : 12;
  const at = (k, rad, y) => { const a = (k / N) * 6.2832; return c.clone().add(V(Math.cos(a) * rad, y, Math.sin(a) * rad)); };
  for (let k = 0; k < N; k++) {
    w.paint(k % 8 === 0 ? PAINT.rust : PAINT.grey, 0.6 + 0.4 * r());
    const q = [[C.r - C.tube, -34], [C.r + C.tube, -24], [C.r + C.tube, 24], [C.r - C.tube, 34]];
    for (let i = 0; i < 4; i++) { const a = q[i]; const b = q[(i + 1) % 4]; w.hull.quad(at(k, ...a), at(k, ...b), at(k + 1, ...b), at(k + 1, ...a)); }
  }
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * 6.2832 + 0.5; const dir = V(Math.cos(a), 0, Math.sin(a));
    const p = c.clone().addScaledVector(dir, 182);
    w.paint(PAINT.bone, 0.9);
    w.hull.box(p.x, p.y, p.z, 84, 96, 74, new THREE.Euler(0, -a, 0));
    w.lamps.color = hdr(1, 0.30, 0.05, 5);
    const l = c.clone().addScaledVector(dir, 246);
    w.lamps.box(l.x, l.y, l.z, 7, 62, 34, new THREE.Euler(0, -a, 0));
    if (near) { w.truss(at(k * 8 + 4, C.r + 24, 0), at(k * 8 + 4, C.r + 150, 30), 18, 2, 5, PAINT.grey); w.light(at(k * 8 + 4, C.r + 156, 30), 7, n % 2 ? K.RED : K.LAMP); }
  }
}

/** A climber: a cargo car of four decks that runs on one strand. */
function climber(w, pos, rot, r, lit = 1) {
  const keep = w.hull.frame.clone();
  w.frame(keep.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(rot).setPosition(pos)));
  for (let i = 0; i < 4; i++) {
    w.paint([PAINT.bone, PAINT.rust, PAINT.grey][i % 3], 0.85); w.hull.box(0, i * 52 - 78, 0, 74, 46, 64);
    w.paint(PAINT.dark); w.hull.box(0, i * 52 - 52, 0, 60, 7, 52);
    w.cabins.color = K.WARM.clone().multiplyScalar(lit); w.cabins.box(0, i * 52 - 78, 0, 75, 20, 65);
  }
  w.paint(PAINT.dark); w.hull.box(0, 118, 0, 50, 24, 44); w.hull.box(0, -118, 0, 50, 24, 44);
  for (const s of [-1, 1]) w.light(V(s * 30, 134, 0), 6, lit ? K.RED : hdr(0.1, 0, 0));
  w.frame(keep);
}

function highgate(w, r) {
  const G = MAP.gate; const N = 48;
  const at = (k, rad, y) => { const a = (k / N) * 6.2832; return V(Math.cos(a) * rad, y, Math.sin(a) * rad); };
  for (let k = 0; k < N; k++) {
    if (k > 29 && k < 34) continue; // the bite the cut took out of it
    const q = [[G.ring - G.tube, -40], [G.ring, -72], [G.ring + G.tube, -40], [G.ring + G.tube, 40], [G.ring, 72], [G.ring - G.tube, 40]];
    for (let i = 0; i < 6; i++) { const a = q[i]; const b = q[(i + 1) % 6]; w.paint([PAINT.grey, PAINT.bone, PAINT.dark, PAINT.rust][Math.floor(r() * 3.3)], 0.6 + 0.4 * r()); w.hull.quad(at(k, ...a), at(k, ...b), at(k + 1, ...b), at(k + 1, ...a)); }
    w.cabins.color = K.WARM.clone().multiplyScalar(r() < 0.75 ? 0.9 * r() + 0.2 : 0);
    w.cabins.quad(at(k + 1, G.ring + G.tube + 1, -26), at(k, G.ring + G.tube + 1, -26), at(k, G.ring + G.tube + 1, 26), at(k + 1, G.ring + G.tube + 1, 26));
    if (k % 3 === 0) w.light(at(k, G.ring + G.tube + 4, 46), 8, k % 2 ? K.RED : K.LAMP);
    if (k % 6 === 2) { const a = (k / N) * 6.2832; const keep = w.hull.frame.clone(); w.frame(keep.clone().multiply(new THREE.Matrix4().makeRotationY(-a).setPosition(Math.cos(a) * G.ring, 62, Math.sin(a) * G.ring))); w.town(r, 9, V(40, 0, 60), { top: 170 }); w.frame(keep); }
  }
  for (const d of [20, 95, 140, 200, 290]) { const a = (d * Math.PI) / 180; w.truss(V(Math.cos(a) * 230, 0, Math.sin(a) * 230), V(Math.cos(a) * 760, 0, Math.sin(a) * 760), 60, 6, 9, PAINT.grey); }
  for (let k = 0; k < 7; k++) { const a = k * 0.9; w.paint(PAINT.bone, 0.7); w.drum(V(Math.cos(a) * 330, -120, Math.sin(a) * 330), V(Math.cos(a) * 330, 130 + 30 * (k % 3), Math.sin(a) * 330), 62, 14); }
}

export function build(kit, shot) {
  const r = K.rng(5);
  const scene = new THREE.Scene();
  const wow = shot === 'wow';
  const camera = new THREE.PerspectiveCamera(wow ? 56 : 68, kit.width / kit.height, 2, 600000);
  const sun = (wow ? V(-0.03, -0.262, -0.96) : V(-0.97, -0.085, -0.30)).normalize();
  if (wow) { camera.position.set(-1480, 560, 5150); camera.lookAt(-120, -120, 0); camera.rotateZ(0.14); } else { camera.position.set(350, -2330, 340); camera.up.set(0.3, 0, -1); camera.lookAt(205, -3500, 400); }
  camera.updateMatrixWorld(true);
  K.createSky(kit, scene, camera, SKY, { uSun: { value: sun } }, wow ? 0.55 : 0.5);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.030, 0.008, 0.008), 0.000022);
  const key = wow ? V(-0.75, 0.10, -0.5) : V(-0.9, 0.34, -0.5);
  K.keyLight(scene, key, new THREE.Color(1, 0.40, 0.16), wow ? 9 : 8.5, V(0, wow ? 0 : -3700, wow ? 1400 : 0), wow ? 4600 : 1900);
  K.fillLight(scene, V(0.7, 0.5, 0.9), new THREE.Color(0.24, 0.34, 0.60), 0.75);

  const line = wow ? bend(-1700, 190) : bend(-4700, 330);
  const w = new K.Works(kit);
  const lost = wow ? [-2000] : [-3500];
  trunk(w, line, r, MAP.top, wow ? -22000 : -26000, { broken: lost });
  highgate(w, r);
  for (const c of wow ? [[-700, 0], [1500, 1], [2900, 2], [-3100, 1]] : [[-2950, 0], [-4150, 1], [-5400, 2], [-6900, 0]]) {
    const a = (c[1] / 3) * 6.2832 + 0.5;
    climber(w, line(c[0]).add(V(Math.cos(a) * 215, 0, Math.sin(a) * 215)), new THREE.Euler(0, -a, 0), r);
  }
  for (const k of MAP.wrecks) for (const s of [-1, 1]) {
    const keep = new THREE.Matrix4();
    w.frame(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(k.tilt * s, k.tilt * 3, k.tilt)).setPosition(k.x, k.y, k.z * s));
    trunk(w, (y) => V(0, y, 0), r, k.len / 2, -k.len / 2);
    w.frame(keep);
  }
  w.addTo(scene);
  // Frayed ends and plates drifting off the cut.
  const bits = new K.Works(kit);
  for (let i = 0; i < 260; i++) {
    const y = wow ? -2600 + r() * 7600 : -2600 - r() * 4200; const a = r() * 6.28; const d = 260 + 1100 * r() ** 2;
    const p = line(y).add(V(Math.cos(a) * d, 0, Math.sin(a) * d));
    if (p.distanceTo(camera.position) < 90) continue;
    bits.paint([PAINT.grey, PAINT.bone, PAINT.rust][i % 3]);
    bits.hull.box(p.x, p.y, p.z, 3 + 22 * r() ** 3, 2, 3 + 40 * r() ** 3, new THREE.Euler(r() * 6, r() * 6, r() * 6));
  }
  bits.addTo(scene);
  K.addCapital(scene, 0, V(0, 0, MAP.berth), -Math.PI / 2);
  K.addCapital(scene, 1, V(0, 0, -MAP.berth), -Math.PI / 2);

  const ribbons = new K.Ribbons(camera.position);
  const air = new K.Billboards(camera);
  // The rest of the tether, far below: it meets the air and burns.
  const tail = Array.from({ length: 50 }, (_, i) => { const t = i / 49; return V(60 * Math.sin(-26000 / 5200) + 15000 * t * t, -24000 - 92000 * t, -9000 * t * t); });
  ribbons.add(tail, (t) => 90 + 420 * t, hdr(1, 0.24, 0.05, 1), { gain: (t) => 0.25 + 9 * t ** 1.5, core: 3 });
  ribbons.add(tail.slice(18), (t) => 1100 + 2600 * t, hdr(1, 0.14, 0.03, 1), { gain: (t) => 0.7 * t ** 1.3 });
  air.add(tail[49], 16000, hdr(1, 0.34, 0.09, 4));
  for (let i = 0; i < 26; i++) {
    const p = tail[28 + Math.floor(r() * 21)].clone().add(V((r() - 0.5) * 16000, r() * 9000, (r() - 0.5) * 16000));
    ribbons.add([p, p.clone().add(V(-900, 3200 + r() * 5200, 500))], 170, hdr(1, 0.3, 0.07, 3.4), { gain: (t) => 1 - t });
  }

  const fighters = [];
  const fly = (cls, team, pos, look, o = {}) => { const s = K.addShip(scene, cls, team, pos, look, o); fighters.push(s); K.trail(ribbons, s, team, o.tail ?? 130, { gain: 0.9 }); return s; };
  let overlay = null;
  if (wow) {
    const top = line(MAP.top);
    for (let i = 0; i < 26; i++) { const a = r() * 6.28; const p = top.clone().add(V(Math.cos(a) * 150, -20, Math.sin(a) * 150)); ribbons.add([p, p.clone().add(V(Math.cos(a) * 60, 160, Math.sin(a) * 60)), p.clone().add(V(Math.cos(a) * 240 * r(), 420 * r() + 160, Math.sin(a) * 240 * r()))], 7, hdr(1, 0.35, 0.08, 7), { gain: (t) => 1 - t * 0.8 }); }
    air.add(top, 900, hdr(1, 0.3, 0.06, 2.6));
    const at = (f, s, u) => camera.localToWorld(V(s, u, -f));
    fly('fighter', 0, at(62, -17, -14), V(0.28, -0.18, -1), { roll: -0.4 });
    fly('interceptor', 0, at(120, -66, 10), V(0.26, -0.16, -1), { roll: -0.3, boost: true });
    fly('fighter', 0, at(175, -84, -52), V(0.28, -0.2, -1), { roll: -0.5 });
    const hit = line(-1250).add(V(170, 0, 190));
    air.blast(hit, 150, r);
    K.lamp(scene, hit.clone().add(V(40, 0, 160)), new THREE.Color(1, 0.42, 0.12), 16, 260);
    for (let i = 0; i < 4; i++) fly('interceptor', 1, V(500 + i * 120, 240 - 80 * i, -900 + 150 * i), V(0.1, -0.5, 1), { tail: 600 });
  } else {
    const f = V(0, 0, 0); camera.getWorldDirection(f);
    const at = (a, b, c) => camera.localToWorld(V(b, c, -a));
    fly('fighter', 0, at(26, 0, -6.4), f.clone().add(V(-0.05, 0, 0)), { roll: 0.5, boost: true, tail: 50 });
    fly('fighter', 1, at(330, 26, 52), f.clone().add(V(-0.12, 0, -0.05)), { roll: -0.7, tail: 260 });
    fly('fighter', 0, at(210, 74, -40), f.clone().add(V(-0.16, 0, 0)), { roll: 0.9, tail: 160 });
    const hit = line(-3500).add(V(150, 30, 120));
    air.blast(hit, 105, r);
    K.lamp(scene, hit.clone().add(V(90, 120, 90)), new THREE.Color(1, 0.42, 0.12), 24, 200);
    const hot = line(-4700);
    for (let k = 0; k < 40; k++) { const a = r() * 6.28; const p = hot.clone().add(V(Math.cos(a) * 180, (r() - 0.5) * 900, Math.sin(a) * 180)); ribbons.add([p, p.clone().add(V(Math.cos(a) * 60, 50 + r() * 90, Math.sin(a) * 60))], 3, hdr(1, 0.4, 0.1, 8), { gain: (t) => 1 - t }); }
    for (const s of [-2.1, 2.1]) for (const d of [60, 150]) { const from = at(d, s, -3.4); ribbons.bolt(from, hit.clone().sub(from).normalize(), 30, 0, 0.5); }
    for (let i = 0; i < 190; i++) { const p = at(30 + r() * 600, (r() - 0.5) * 420, (r() - 0.5) * 300); ribbons.add([p, p.clone().addScaledVector(f, -8 - r() * 22)], 0.14 + r() * 0.34, hdr(0.9, 0.6, 0.5, 0.9)); }
    const t = hit.clone().project(camera);
    overlay = { warn: 'WHIP IN 2.1 s', speed: 356, shield: 85, marks: [{ x: t.x * 0.5 + 0.5, y: 0.5 - t.y * 0.5, team: 1, label: 'Coupling 7  destroyed', size: 40 }, mark(camera, fighters[1], 1, 'Vesper  330 m'), mark(camera, fighters[2], 0, 'Quill')] };
  }
  ribbons.addTo(scene);
  air.addTo(scene, key);
  return { scene, camera, sun: wow ? sun : null, overlay, look: { exposure: wow ? 1.05 : 1.1, speed: wow ? 0 : 0.16, glare: 0.35 } };
}
