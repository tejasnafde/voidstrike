// Sunforge: a foundry held up over a star by the light on its own heat shields.
import * as K from './kit.js';
import { SUNFORGE as MAP } from './layout.js';

const { THREE, V, hdr, PAINT } = K;

const SKY = /* glsl */ `
${K.STARS}
uniform float uFlare;
const float R = 260., H = 4.2; // km
vec3 ramp(float t){
  vec3 c = mix(vec3(.05, .004, .001), vec3(.55, .05, .008), smoothstep(.0, .35, t));
  c = mix(c, vec3(1.7, .36, .045), smoothstep(.3, .68, t));
  return mix(c, vec3(5.5, 2.3, .62), smoothstep(.66, 1.05, t));
}
vec3 sky(vec3 d){
  vec3 o = uEye * .001 + vec3(0., R + H, 0.);
  float b = dot(o, d), c = dot(o, o) - R * R, disc = b * b - c;
  if (b < 0. && disc > 0.) {
    float t = -b - sqrt(disc);
    vec3 p = o + d * t;
    float far = smoothstep(10., 60., t);
    vec3 w = vec3(fbm(p * .05, 3), fbm(p * .05 + 9., 3), fbm(p * .05 + 21., 3));
    float big = fbm(p * .035 + w * 1.2, 4);
    float fil = ridged(p * vec3(.11, .11, .19) + w * 1.6, 5);
    float fine = ridged(p * .55 + w * 4., 4) * (1. - far);
    float gran = gnoise(p * 2.2) * (1. - smoothstep(6., 22., t));
    float heat = .02 + .62 * fil * (.55 + 1.5 * big) + .20 * fine * (.4 + fil) + .07 * gran + .30 * big;
    float rim = exp(-max(0., dot(normalize(p), -d)) * 16.);
    return ramp(heat + uFlare * .14) * .8 + vec3(1.25, .22, .03) * rim * .75;
  }
  // Height over the edge of the star, in units of a third of a degree.
  float h = max(0., asin(clamp(d.y, -1., 1.)) + acos(R / length(o))) * 172.;
  vec3 round = vec3(d.x, 0., d.z) / max(1e-3, length(d.xz));
  float ray = .45 + 1.1 * max(0., fbm(round * 7. + vec3(0., h * .02, 0.), 4) + .35);
  vec3 col = vec3(1.25, .24, .03) * exp(-h / 2.6) * 1.1 + vec3(.42, .045, .010) * exp(-h / 11.) * ray + vec3(.085, .009, .006) * exp(-h / 40.) * ray;
  // Prominences standing on the edge.
  float arch = ridged(round * 6. + vec3(0., h * .085, 0.), 4);
  col += vec3(2.1, .36, .05) * pow(arch, 3.) * exp(-h / 9.) * smoothstep(.05, .4, gnoise(round * 3.4 + 7.));
  float neb = fbm(d * 2.2 + 4., 5);
  col += vec3(.035, .0075, .008) * smoothstep(-.1, .5, neb) + vec3(.004, .006, .011);
  return col + vec3(.8, .78, .75) * stars(d, .012) * smoothstep(4., 30., h);
}`;

const HOT = hdr(1, 0.2, 0.028, 2.6);
const MOLTEN = hdr(1, 0.34, 0.06, 7);
const DUCT = hdr(1, 0.34, 0.08, 1.1);

/** One heat shield: a six-sided plate. Its top is a works deck, its rim glows from the fire below. */
function shield(w, radius, r, crowd) {
  const H = 70;
  const cos30 = Math.cos(Math.PI / 6);
  const at = (k, rad, y) => V(Math.sin((k * Math.PI) / 3) * rad, y, Math.cos((k * Math.PI) / 3) * rad);
  const inside = (x, z, rad) => {
    for (let k = 0; k < 6; k++) { const a = ((k + 0.5) * Math.PI) / 3; if (x * Math.sin(a) + z * Math.cos(a) > rad * cos30) return false; }
    return true;
  };
  w.paint(PAINT.soot, 0.8);
  for (let k = 0; k < 6; k++) {
    w.hull.quad(V(0, -H, 0), at(k + 1, radius, -H), at(k, radius, -H), at(k, radius, -H));
    w.hull.quad(V(0, -14, 0), at(k, radius, -14), at(k + 1, radius, -14), at(k + 1, radius, -14));
    // Rim: dark lip, then a band that glows.
    w.hull.quad(at(k, radius, -26), at(k + 1, radius, -26), at(k + 1, radius, 0), at(k, radius, 0));
    w.lamps.color = HOT.clone().multiplyScalar(1.1);
    w.lamps.far = HOT.clone().multiplyScalar(0.12);
    w.lamps.quad(at(k, radius, -H), at(k + 1, radius, -H), at(k + 1, radius, -26), at(k, radius, -26));
    w.lamps.far = null;
  }
  // Deck tiles; a missing one shows the heat coming through.
  const s = 128;
  for (let x = -radius; x < radius; x += s) for (let z = -radius; z < radius; z += s) {
    if (!inside(x + s / 2, z + s / 2, radius - 75)) continue;
    const k = r();
    if (k < 0.035) { w.lamps.color = HOT.clone().multiplyScalar(0.1 + 0.3 * r()); w.lamps.box(x + s / 2, -13, z + s / 2, s, 2, s); continue; }
    w.paint([PAINT.dark, PAINT.grey, PAINT.soot, PAINT.rust][Math.floor(r() * 3.25)], 0.7 + r() * 0.5);
    const y = 4 + Math.floor(r() * 3) * 5;
    w.hull.box(x + s / 2, y / 2 - 8, z + s / 2, s - 5, y + 12, s - 5);
  }
  for (let k = 0; k < 6; k++) {
    w.truss(at(k, 90, 22), at(k, radius * 0.97, 22), 46, 4, Math.round(radius / 90), PAINT.grey);
    w.truss(at(k, radius * 0.62, 20), at(k + 1, radius * 0.62, 20), 34, 3, Math.round(radius / 110), PAINT.rust);
    w.paint(PAINT.bone, 0.75);
    const c = at(k, radius * 0.98, 20);
    w.drum(c.clone().setY(-60), c.clone().setY(120), 34, 8);
    w.light(c.clone().setY(126), 12, K.RED);
    // Radiator fins along each side, still warm.
    const a = at(k, radius * 0.86, 0); const b = at(k + 1, radius * 0.86, 0);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    for (let i = 1; i < 8; i++) {
      const p = a.clone().lerp(b, i / 8);
      w.paint(PAINT.dark, 1);
      w.hull.box(p.x, 46, p.z, 7, 92, 84, new THREE.Euler(0, yaw + Math.PI / 2, 0));
      w.lamps.color = hdr(1, 0.10, 0.015, 0.10 + 0.34 * r() ** 2);
      w.lamps.box(p.x, 46, p.z, 7.6, 62, 60, new THREE.Euler(0, yaw + Math.PI / 2, 0));
    }
  }
  const keep = w.hull.frame.clone();
  for (let i = 0; i < crowd; i++) {
    const a = r() * Math.PI * 2; const d = radius * (0.22 + 0.5 * r());
    w.frame(keep.clone().multiply(new THREE.Matrix4().makeRotationY(Math.floor(r() * 6) * Math.PI / 3).setPosition(Math.sin(a) * d, 2, Math.cos(a) * d)));
    w.town(r, 16, V(130, 0, 150), { top: 130 });
  }
  w.frame(keep);
}

/** The Crucible: a tilted vessel of molten metal in a gantry over the middle shield. */
function crucible(w, r) {
  const keep = w.hull.frame.clone();
  const lip = V(0, 1180, 0);
  for (const s of [-1, 1]) {
    for (const z of [-260, 260]) w.truss(V(s * 640, 0, z * 1.5), V(s * 560, 1080, z * 0.35), 90, 8, 12, PAINT.grey);
    w.truss(V(s * 640, 420, -380), V(s * 640, 420, 380), 60, 6, 8, PAINT.rust);
    w.paint(PAINT.bone);
    w.drum(V(s * 380, 1010, 0), V(s * 640, 1010, 0), 110, 14);
    w.drum(V(s * 640, 1010, 0), V(s * 655, 1010, 0), 70, 14);
    w.light(V(s * 560, 1150, 0), 14, K.RED);
  }
  const tilt = new THREE.Matrix4().makeRotationX(0.42).setPosition(0, 1010, 0);
  w.frame(keep.clone().multiply(tilt));
  const N = 28;
  const ring = (rad, y) => Array.from({ length: N + 1 }, (_, k) => V(Math.sin((k / N) * Math.PI * 2) * rad, y, Math.cos((k / N) * Math.PI * 2) * rad));
  const shape = [[60, -360], [250, -320], [355, -190], [395, 0], [405, 190], [440, 205], [440, 262], [372, 262], [366, 150]];
  for (let i = 1; i < shape.length; i++) {
    const a = ring(...shape[i - 1]); const b = ring(...shape[i]);
    for (let k = 0; k < N; k++) { w.paint(i === 5 || i === 6 ? PAINT.rust : PAINT.grey, 0.55 + 0.4 * r()); w.hull.quad(a[k], a[k + 1], b[k + 1], b[k]); }
  }
  for (const y of [-120, 40, 120]) for (let k = 0; k < N; k++) { const a = (k / N) * Math.PI * 2; w.paint(PAINT.dark); w.hull.box(Math.sin(a) * 402, y, Math.cos(a) * 402, 34, 46, 30, new THREE.Euler(0, a, 0)); }
  const top = ring(366, 176);
  w.lamps.color = MOLTEN;
  for (let k = 0; k < N; k++) w.lamps.quad(V(0, 176, 0), top[k], top[k + 1], top[k + 1]);
  w.lamps.color = MOLTEN.clone().multiplyScalar(0.28);
  for (let k = 0; k < N; k++) w.lamps.quad(ring(369, 176)[k + 1], ring(369, 176)[k], ring(371, 262)[k], ring(371, 262)[k + 1]);
  w.frame(keep);
  return lip;
}

export function build(kit, shot) {
  const r = K.rng(41);
  const scene = new THREE.Scene();
  const wow = shot === 'wow';
  const camera = new THREE.PerspectiveCamera(wow ? 52 : 62, kit.width / kit.height, 2, 400000);
  if (wow) { camera.position.set(1230, 930, 5350); camera.lookAt(-60, 260, 0); } else { camera.position.set(2270, 250, 1560); camera.lookAt(980, 330, 560); camera.rotateZ(0.12); }
  camera.updateMatrixWorld(true);
  K.createSky(kit, scene, camera, SKY, { uFlare: { value: wow ? 0 : 1 } }, wow ? 0.34 : 0.26);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.12, 0.016, 0.005), wow ? 0.000045 : 0.00006);

  // Light comes straight up from the star, so the shields throw columns of shade.
  K.keyLight(scene, V(0.10, -1, 0.16), new THREE.Color(1, 0.42, 0.13), wow ? 9 : 20, V(0, 300, wow ? 1200 : 900), wow ? 5200 : 3200);
  K.fillLight(scene, V(0.5, 1, 0.8), new THREE.Color(0.30, 0.42, 0.62), wow ? 0.5 : 0.34);

  for (const p of MAP.plates) {
    const w = new K.Works(kit);
    w.frame(new THREE.Matrix4().makeRotationY(p.turn ?? 0).setPosition(p.x, 0, p.z));
    shield(w, p.r, r, Math.round(p.r / 190));
    if (p.id === 'centre') crucible(w, r);
    w.addTo(scene);
  }
  const ducts = new K.Works(kit);
  for (const d of MAP.ducts) ducts.pipe(V(...d.a), V(...d.b), d.outer, d.inner, 16, 14, PAINT.grey, DUCT);
  ducts.addTo(scene);

  K.addCapital(scene, 0, V(0, MAP.berthHeight, MAP.berth), -Math.PI / 2);
  K.addCapital(scene, 1, V(0, MAP.berthHeight, -MAP.berth), -Math.PI / 2);

  const ribbons = new K.Ribbons(camera.position);
  const air = new K.Billboards(camera);
  // The pour: metal falls from the lip of the vessel to the moulds.
  const pour = Array.from({ length: 24 }, (_, i) => { const t = i / 23; return V(Math.sin(t * 5) * 5, 1120 - 1080 * t * t, 455 + 150 * t); });
  ribbons.add(pour, (t) => 46 - 20 * t, MOLTEN, { core: 2.4, flow: 0.012 });
  ribbons.add(pour, 150, hdr(1, 0.2, 0.03, 0.3));
  air.add(V(0, 30, 605), 420, hdr(1, 0.3, 0.05, 2.0));
  air.add(V(0, 1180, 60), 900, hdr(1, 0.26, 0.04, 0.55));
  K.lamp(scene, V(0, 600, 700), new THREE.Color(1, 0.36, 0.09), 16, 700);
  for (let i = 0; i < 150; i++) {
    const a = r() * 6.28; const k = r() ** 0.6;
    const p = V(Math.cos(a) * 260 * k, 40 + r() * 330 * (1 - k), 605 + Math.sin(a) * 260 * k);
    ribbons.add([p, p.clone().add(V(Math.cos(a) * 14, 22 - 50 * k, Math.sin(a) * 14))], 1.8, hdr(1, 0.42, 0.1, 8));
  }

  const fighters = [];
  const fly = (cls, team, pos, look, o = {}) => { const s = K.addShip(scene, cls, team, pos, look, o); fighters.push(s); K.trail(ribbons, s, team, o.tail ?? 130, { gain: 0.9 }); return s; };
  const at = (f, s, u) => camera.localToWorld(V(s, u, -f));
  if (wow) {
    fly('fighter', 0, at(66, 6, -15), V(-0.3, -0.05, -1), { roll: 0.32 });
    fly('interceptor', 0, at(112, 50, 6), V(-0.3, -0.06, -1), { roll: 0.2, boost: true });
    fly('bomber', 0, at(150, 58, -46), V(-0.3, -0.05, -1), { roll: 0.28 });
    for (let i = 0; i < 5; i++) fly(['fighter', 'interceptor'][i % 2], 1, V(300 + i * 90, 640 + i * 30, -1400 + i * 70), V(0.1, 0, 1), { tail: 600 });
  } else playFlare(scene, camera, fly, ribbons, air, r);
  ribbons.addTo(scene);
  air.addTo(scene, V(0, -1, 0));

  const light = wow ? null : flareLight(kit, scene, camera);
  const overlay = wow ? null : {
    warn: 'FLARE  -  next shade 410 m', speed: 318, shield: 41,
    marks: [mark(camera, fighters[2], 1, 'Gristle  390 m'), mark(camera, fighters[1], 0, 'Pascal')],
  };
  return { scene, camera, sun: null, overlay, before: light, look: wow ? { exposure: 0.95 } : { exposure: 0.95, speed: 0.12 } };
}

export function mark(camera, ship, team, label) {
  const p = ship.object.position.clone().project(camera);
  return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, team, label };
}

/** The sweep: fire stands in every gap, and each shield carries a column of shade. */
function playFlare(scene, camera, fly, ribbons, air, r) {
  const ahead = V(-1290, 40, -1000).normalize();
  const side = V(0, 0, 0).crossVectors(ahead, V(0, 1, 0)).normalize();
  const at = (f, s, u) => camera.position.clone().addScaledVector(ahead, f).addScaledVector(side, s).add(V(0, u, 0));
  fly('fighter', 0, at(27, 0, -6.2), ahead.clone().add(V(0, 0.02, 0)), { roll: 0.34, boost: true, tail: 60 });
  fly('interceptor', 0, at(170, -46, 16), ahead, { roll: -0.3, boost: true });
  fly('fighter', 1, at(390, 52, 26), ahead.clone().add(V(0.15, 0.04, 0)), { roll: -0.9, hull: 0.3, tail: 220 });
  // Loops of plasma climbing through the gaps.
  for (const [x, z, span, tall, a] of [[1150, 1250, 330, 820, 0.9], [2350, 60, 420, 980, 1.35], [60, 1750, 480, 1250, 0.35]]) {
    const c = V(x, -350, z);
    const arch = Array.from({ length: 30 }, (_, k) => { const t = (k / 29) * Math.PI; return c.clone().add(V(Math.cos(t) * span * Math.cos(a), Math.sin(t) * tall, Math.cos(t) * span * Math.sin(a))); });
    for (let s = 0; s < 5; s++) { const k = 0.82 + 0.09 * s; const o = V((r() - 0.5) * 70, 0, (r() - 0.5) * 70); ribbons.add(arch.map((p) => p.clone().sub(c).multiplyScalar(k).add(c).add(o)), 7 + 20 * r(), hdr(1, 0.22, 0.03, 0.8), { core: 1.4, flow: 0.006 }); }
  }
  for (let i = 0; i < 120; i++) {
    const p = at(120 + r() * 900, (r() - 0.5) * 700, -160 + r() * 420);
    ribbons.add([p, p.clone().add(V(4, 16 + r() * 26, 3))], 0.16 + r() * 0.3, hdr(1, 0.4, 0.1, 5));
  }
  const burn = at(390, 52, 26);
  air.add(burn, 46, hdr(1, 0.3, 0.06, 2.5));
  for (let i = 0; i < 7; i++) air.add(burn.clone().addScaledVector(ahead, -i * 13).add(V(0, i * 1.5, 0)), 7 + i * 2.4, hdr(1, 0.34, 0.07, 2.4), K.FIRE, { seed: i * 3, alpha: 0.8 - i * 0.08 });
  for (const s of [-3.4, 3.4]) ribbons.bolt(at(60, s, -3), ahead.clone().addScaledVector(side, 0.13).normalize(), 34, 0, 0.5);
}

/**
 * The air between the shields, lit by the flare. Worked out for each pixel without steps: the whole way
 * from the eye to what it sees, less the parts inside the six-sided columns of shade over the shields.
 * It needs the depth of the finished scene, which the game's post passes already have.
 */
function flareLight(kit, scene, camera) {
  const target = new THREE.WebGLRenderTarget(kit.width, kit.height, { depthTexture: new THREE.DepthTexture(kit.width, kit.height, THREE.FloatType) });
  const material = K.shader(
    'void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., .5, 1.); }',
    `uniform sampler2D uDepth; uniform mat4 uBack; uniform vec3 uEye; uniform vec2 uSize; uniform float uReversed; uniform vec3 uShield[${MAP.plates.length}];
     const float TALL = 720.;
     float upto(float y, float dy, float t){ return abs(dy) < 1e-3 ? t * exp(-y / TALL) : TALL / dy * (exp(-y / TALL) - exp(-(y + dy * t) / TALL)); }
     void main(){
       vec2 uv = gl_FragCoord.xy / uSize; float z = texture(uDepth, uv).r;
       vec4 h = uBack * vec4(uv * 2. - 1., uReversed > .5 ? max(z, 1e-7) : z * 2. - 1., 1.);
       vec3 d = h.xyz / h.w - uEye; float far = min(length(d), 9000.); d = normalize(d);
       if (d.y < -1e-4) far = min(far, -(uEye.y + 60.) / d.y);
       far = max(far, 0.);
       float lit = upto(uEye.y, d.y, far), edge = 0.;
       for (int i = 0; i < ${MAP.plates.length}; i++) {
         vec2 o = uEye.xz - uShield[i].xy; float a = 0., b = far; float w = uShield[i].z * .8660254;
         for (int k = 0; k < 3; k++) {
           float g = (float(k) + .5) * 1.0471976; vec2 n = vec2(sin(g), cos(g));
           float s = dot(d.xz, n), c = dot(o, n);
           if (abs(s) < 1e-5) { if (abs(c) > w) b = -1.; continue; }
           float t0 = (-w - c) / s, t1 = (w - c) / s; a = max(a, min(t0, t1)); b = min(b, max(t0, t1));
         }
         if (b <= a) continue;
         lit -= upto(uEye.y, d.y, b) - upto(uEye.y, d.y, a);
         for (int e = 0; e < 2; e++) {
           float t = e == 0 ? a : b; if (t <= 1. || t >= far - 1.) continue;
           vec3 p = uEye + d * t;
           float streak = smoothstep(-.1, .55, gnoise(vec3(p.x / 46., p.y / 1500., p.z / 46.)) + .5 * gnoise(vec3(p.x / 17., p.y / 900., p.z / 17.)));
           float tongue = smoothstep(.35, .95, ridged(vec3(p.x / 300., p.y / 620., p.z / 300.), 4));
           edge += streak * exp(-max(p.y, 0.) / 560.) * .10 + tongue * exp(-max(p.y, 0.) / 190.) * .55;
         }
       }
       float l = max(lit, 0.) / 2300. + edge;
       outColor = vec4(vec3(1., .17, .022) * l * .50 + vec3(1., .50, .16) * l * l * .20, 0.);
     }`,
    { uDepth: { value: target.depthTexture }, uBack: { value: new THREE.Matrix4() }, uEye: { value: camera.position.clone() }, uSize: { value: new THREE.Vector2(kit.width, kit.height) }, uReversed: { value: 0 }, uShield: { value: MAP.plates.map((p) => V(p.x, p.z, p.r)) } },
    { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
  );
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  scene.add(mesh);
  return ({ gl }) => {
    gl.setRenderTarget(target);
    gl.clear();
    gl.render(scene, camera);
    gl.setRenderTarget(null);
    gl.info.reset();
    material.uniforms.uReversed.value = gl.capabilities.reversedDepthBuffer ? 1 : 0;
    material.uniforms.uBack.value.copy(camera.projectionMatrix).invert().premultiply(camera.matrixWorld);
    mesh.visible = true;
  };
}
