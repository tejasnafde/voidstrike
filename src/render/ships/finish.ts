import {
  Vector2,
  Vector4,
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
} from 'three';
import { panelMap, stencil, decks } from './maps';
import type { Team, ShipClassId } from '../../shared/types';
import { P, type Port } from './parts';

const common = /* glsl */ `
  uniform float powerLevel, burn, clockSec, damage, shields, unitSize;
  uniform vec3 ion;
  varying vec3 local, face;
  varying mat3 vHullRotation;
  uniform vec3 stencilColor;
  varying float coat;
`;

// Stable local projections keep the cut lines running across adjoining plates.
// Fade subpixel grooves before they turn into noise at combat distances.
const skin = /* glsl */ `
  uniform sampler2D panelMap, stencilMap, deckMap;
  uniform vec4 marking;
  uniform vec2 muzzle;
  float hash21(vec2 p) {
    vec3 t = fract(p.xyx * vec3(.1031,.11369,.13787));
    t += dot(t,t.yzx + 19.19);
    return fract((t.x+t.y)*t.z);
  }
  float noise2(vec2 p) {
    vec2 f = fract(p), i = floor(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),
               mix(hash21(i+vec2(0,1)),hash21(i+1.),f.x),f.y);
  }

`;
const surface = /* glsl */ `
  int id = int(coat+.5);
  vec3 axis = abs(face);
  vec2 uv = axis.y > max(axis.x,axis.z) ? local.xz :
            (axis.x > axis.z ? local.yz : local.xy);
  uv /= unitSize;
  vec4 sampleP = texture2D(panelMap,uv/6.2);
  vec2 slope=(sampleP.rg-.5)*1.4;
  float panel = float(id<=3 || id==${P.Ceramic} || id==${P.Stripe});
  vec3 tangent = axis.y > max(axis.x,axis.z) ? vec3(1,0,0) :
    (axis.x > axis.z ? vec3(0,1,0):vec3(1,0,0));
  vec3 bitangent = axis.z>max(axis.x,axis.y)?vec3(0,1,0):vec3(0,0,1);
  vec3 bump=tangent*slope.x + bitangent*slope.y;
  normal=normalize(normal + mat3(viewMatrix)*vHullRotation*bump*panel);
  float cavity=smoothstep(.15,.555,sampleP.b);
  float bare=smoothstep(.62,1.,sampleP.a);
  float seed = hash21(floor(uv));
  float stain = noise2(uv*2.);
  float scratches = smoothstep(.79,.97,noise2(uv*vec2(78.,4.)));
  float facing = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
  vec3 base = enamel[id];
  float metal = id == ${P.Trim} ? .72 : (id == ${P.Steel} ? .68 : .32);
  float gloss = id == ${P.Glass} ? .09 : (id == ${P.Trim} ? .27 : .42);
  float patina=(sampleP.b-.55)*.83 + (stain-.5)*.16;
  base *= (1.+patina*panel) * mix(1.,.19+.81*cavity,panel);
  base=mix(base,vec3(.24,.255,.26),bare*panel);
  vec2 decal=vec2(abs(local.x),local.z)-marking.xy;
  decal=mat2(cos(marking.z),-sin(marking.z),sin(marking.z),cos(marking.z))*decal;
  decal=decal*vec2(sign(local.x),-4.)/marking.w+.5;
  float ink=texture2D(stencilMap,decal).a;
  if(all(lessThan(abs(decal-.5),vec2(.5))) && face.y>.52 && panel>.5) {
    base=mix(base,stencilColor,ink*.89*cavity);
  }
  if(unitSize<2.){
    float contact=(1.-smoothstep(.3,1.3,abs(local.y)))*(1.-smoothstep(1.,3.1,abs(local.x)));
    base*=1.-.28*contact;
    float spill=smoothstep(2.75,6.35,local.z)*max(0.,face.z+.17);
    totalEmissiveRadiance+=ion*spill*(.07+.28*powerLevel+.44*burn);
  }
  float heat=smoothstep(.4,1.,face.z)*step(.5,float(id==${P.Steel} || id==${P.Edge}));
  base=mix(base,base*vec3(1.25,.65,.49),heat*stain);
  if(unitSize<2.){
    float sootTrail=length((vec2(abs(local.x),local.z)-muzzle)*vec2(3.,.54));
    base*=.54+.46*smoothstep(.1,1.4,sootTrail);
  }
  float soot = smoothstep(1.05,1.36,noise2(uv*.55)+stain*.35+damage*.65)*damage;
  if (id == ${P.Glass}) {
    base += ion * .15 * pow(facing,2.);
    totalEmissiveRadiance += vec3(.055,.095,.15)*pow(facing,1.5);
  }
  if (id == ${P.Core}) totalEmissiveRadiance += vec3(3.+powerLevel*7.);
  if (id == ${P.Dial}) totalEmissiveRadiance += ion*.85;
  if (id == ${P.Drive}) totalEmissiveRadiance += ion*(1.1+powerLevel*3.+burn*5.);
  if (id == ${P.Shield}) totalEmissiveRadiance += ion*shields*(1.6+.4*sin(clockSec*3.));
  if (id == ${P.Lamp}) totalEmissiveRadiance += ion*1.9;
  if (id == ${P.Beacon}) totalEmissiveRadiance += vec3(3.,1.3,.45)*(.12+step(.88,fract(clockSec*.85)));
  if (unitSize > 2.) {
    vec2 deck = vec2(axis.z > axis.x ? local.x : local.z,local.y);
    vec3 glass = texture2D(deckMap,deck/vec2(72.,32.)).rgb;
    if(id == ${P.Well} && axis.y < .35)totalEmissiveRadiance += glass*.64;
    if(local.z > -136. && local.z < 56. && abs(local.y) < 38.){
      float band=1.-smoothstep(22.,40.,abs(local.z+40.));
      totalEmissiveRadiance+=ion*(.055+band*.11)*(.3+base);
    }
  }
  totalEmissiveRadiance *= 1.-damage*step(.82,hash21(vec2(floor(clockSec*13.),seed)));
  totalEmissiveRadiance += vec3(.9,.12,.01)*soot*soot*scratches;
  diffuseColor.rgb = mix(base,vec3(.009,.006,.005),soot);
  roughnessFactor = clamp(gloss + panel*(.24*(1.-cavity) - .31*sampleP.a + patina*.28) + soot*.45,.06,1.);
  metalnessFactor = mix(metal,.94,bare)*(1.-soot);
`;

export function finish(team: Team, large: boolean, cls?: ShipClassId) {
  const palette = team
    ? [
        0x373b45, 0xaf2329, 0x68686d, 0x34353b, 0x10111a, 0x210d18, 0x85031a, 0x680c18, 0x4a1b09, 0x511323, 0x211e2a,
        0x272933,
      ]
    : [
        0xbfc5c8, 0xd38b32, 0x778594, 0x434e5a, 0x101922, 0x08213a, 0x1180bc, 0x178bb4, 0x522f11, 0x163849, 0x273441,
        0xe3e3dc,
      ];
  const index = large ? 3 : cls === 'bomber' ? 2 : cls === 'fighter' ? 1 : 0;
  const labels = team
    ? [
        [1.94, 2.9, -0.55, 1.25],
        [6.6, 2.96, 0.69, 1.66],
        [7.8, -4, -1.5, 3.5],
        [63, 106, 1.57, 68],
      ]
    : [
        [3.54, 3.35, 0.94, 1.7],
        [6.22, -0.35, -0.98, 2.05],
        [8.64, 2.4, 0.38, 3.1],
        [63, 106, 1.57, 68],
      ];
  palette.push(0xffffff, 0x061111, 0x100f16, 0xa57247);
  const uniforms = {
    deckMap: { value: large ? decks() : null },
    panelMap: { value: panelMap() },
    stencilMap: { value: stencil(team, [31, 72, 58, 90][index]! + team) },
    stencilColor: { value: new Color(team ? 0xe0e5db : 0x152435) },
    marking: { value: new Vector4().fromArray(labels[index]!) },
    muzzle: { value: new Vector2(index === 0 ? 3.2 : index === 1 ? 4.5 : 5.5, index === 2 ? -9 : -6) },
    enamel: { value: palette.map((c) => new Color(c)) },
    ion: { value: new Color(team ? 0xff153a : 0x19cdff) },
    unitSize: { value: large ? 8 : 1 },
    clockSec: { value: 0 },
    damage: { value: 0 },
    shields: { value: 0 },
    powerLevel: { value: 0 },
    burn: { value: 0 },
    uShade: { value: 1 },
  };
  const material = new MeshStandardMaterial();
  // A boss darkens its hull here.
  material.userData.shade = uniforms.uShade;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      common +
      'attribute vec2 surface;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
      #include <begin_vertex>
      coat = surface.x;
      face = normal;
      vHullRotation = mat3(modelMatrix);
      local = position;
      transformed.y += surface.y*burn;
    `,
      );
    shader.fragmentShader =
      common +
      'uniform vec3 enamel[16];\nuniform float uShade;\n' +
      skin +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `${surface}\ndiffuseColor.rgb *= uShade;`);
  };
  function animate(dt: number, hull: number, throttle: number, boost: number, shield: boolean) {
    uniforms.clockSec.value += dt;
    uniforms.damage.value = 1 - hull;
    uniforms.powerLevel.value = throttle;
    uniforms.burn.value += (boost - uniforms.burn.value) * (1 - Math.exp(-dt * 8));
    uniforms.shields.value = Number(shield);
  }
  return {
    material,
    uniforms,
    animate,
    dispose() {
      uniforms.stencilMap.value.dispose();
      uniforms.deckMap.value?.dispose();
      material.dispose();
    },
  };
}

export type Finish = ReturnType<typeof finish>;

// One axial ribbon per nozzle in a single additive pass.
// The same pass carries intermittent jets from ruptured coolant lines.
export function plumes(ports: Port[], skin: Finish) {
  const positions: number[] = [],
    corners: number[] = [];
  for (const [x, y, z, r, vent] of ports) {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      positions.push(x, y, z);
      corners.push(i === 0 || i === 3 ? -1 : 1, i < 2 ? -1 : 1, r, vent ? 1 : 0);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('corner', new Float32BufferAttribute(corners, 4));
  const mat = new ShaderMaterial({
    uniforms: skin.uniforms,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 corner;
      uniform float powerLevel, burn, damage, clockSec;
      varying vec4 ray;
      void main(){
        vec4 p = modelViewMatrix*vec4(position,1.);
        float vent = corner.w;
        vec3 dir = mat3(modelViewMatrix)*mix(vec3(0.,0.,1.),vec3(.18,1.,.24),vent);
        float pulse = .86+.14*sin(clockSec*42.+position.x*8.);
        float power = mix(.14+powerLevel*.72+burn*.9,
          smoothstep(.25,.9,damage)*(.55+.45*sin(clockSec*7.+position.z)),vent)*pulse;
        float r = corner.z;
        vec2 uv = corner.xy;
        uv.y = uv.y*.5+.5;
        vec3 side = cross(dir,p.xyz);
        p.xyz += side/max(length(side),.001)*uv.x*r*1.22;
        p.xyz += dir*r*uv.y*(1.+power*5.);
        ray = vec4(uv,vent,power);
        gl_Position = projectionMatrix*p;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      varying vec4 ray;
      uniform vec3 ion;
      void main(){
        #include <logdepthbuf_fragment>
        float shock=pow(.5+.5*cos(38.*ray.y),3.);
        float radius=1.-.49*ray.y-.26*shock;
        float fall=exp(-ray.x*ray.x*3.5/(radius*radius))*pow(1.-ray.y,1.32);
        vec3 c = mix(ion,vec3(1.,.22,.042),ray.z);
        gl_FragColor = vec4((c*(1.12+shock*1.56) + pow(fall,3.)*(.54+shock*.52))*ray.w,fall);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}
