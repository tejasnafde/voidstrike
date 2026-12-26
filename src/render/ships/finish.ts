import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute,
  Mesh, MeshStandardMaterial, ShaderMaterial,
} from 'three';
import type { Team } from '../../shared/types';
import { P, type Port } from './parts';

const common = /* glsl */ `
  uniform float powerLevel, burn, clockSec, damage, shields, unitSize;
  uniform vec3 ion;
  varying vec3 local, face;
  varying float coat;
`;

// Stable local projections keep the cut lines running across adjoining plates.
// Fade subpixel grooves before they turn into noise at combat distances.
const skin = /* glsl */ `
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
  float joint(float dist, float width, float pixel) {
    return 1.-smoothstep(width-pixel*.5,width+pixel*.5,dist);
  }
`;
const surface = /* glsl */ `
  int id = int(coat+.5);
  vec3 axis = abs(face);
  vec2 uv = axis.y > max(axis.x,axis.z) ? local.xz :
            (axis.x > axis.z ? local.yz : local.xy);
  uv /= unitSize;
  vec2 tile = uv * vec2(1.23,.62);
  float pixel = max(.00001,length(fwidth(tile)));
  tile.y += hash21(vec2(floor(tile.x),1.));
  vec2 cell = floor(tile);
  float seed = hash21(cell);
  vec2 edge = .5 - abs(fract(tile)-.5);
  float dist = min(edge.x,edge.y*2.);
  float seam = joint(dist,.009,pixel);
  float glint = joint(abs(dist-.017),.004,pixel);
  float rivet = joint(length(edge*vec2(1.,2.)-.055),.014,pixel);
  float chip = noise2(uv*58.);
  float stain = noise2(uv*3.);
  float fine = 1.-smoothstep(.015,.115,pixel);
  float panel = step(float(id),2.) + float(id == ${P.Ceramic});
  float scratches = smoothstep(.72,.96,noise2(uv*vec2(98.,6.)));
  float patina = (chip-.5)*.11 + (stain-.5)*.14;
  float facing = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
  vec3 base = enamel[id];
  float metal = id == ${P.Trim} ? .72 : (id == ${P.Steel} ? .68 : .32);
  float gloss = id == ${P.Glass} ? .09 : (id == ${P.Trim} ? .27 : .42);
  base *= 1. + fine*patina + panel*(seed-.5)*.19;
  base *= 1.-panel*fine*(seam*.74+rivet*.55);
  base += panel*fine*(vec3(.13)*glint + .09*scratches);
  float soot = smoothstep(1.05,1.36,noise2(uv*.55)+stain*.35+damage*.65)*damage;
  if (id == ${P.Glass}) {
    base += ion * .15 * pow(facing,2.);
    totalEmissiveRadiance += vec3(.055,.095,.15)*pow(facing,1.5);
  }
  if (id == ${P.Drive}) totalEmissiveRadiance += ion*(1.1+powerLevel*3.+burn*5.);
  if (id == ${P.Shield}) totalEmissiveRadiance += ion*shields*(1.6+.4*sin(clockSec*3.));
  if (id == ${P.Lamp}) totalEmissiveRadiance += ion*1.9;
  if (id == ${P.Beacon}) totalEmissiveRadiance += vec3(3.,1.3,.45)*(.12+step(.88,fract(clockSec*.85)));
  if (unitSize > 2. && id == ${P.Well} && axis.y < .3) {
    vec2 deck = local.yz * vec2(.22,.33);
    if (axis.z > axis.x) deck.y = local.x*.33;
    float windows = step(.66,fract(deck.x))*step(.48,fract(deck.y))*step(.47,hash21(floor(deck)));
    totalEmissiveRadiance += windows*vec3(1.4,1.65,1.8);
  }
  totalEmissiveRadiance *= 1.-damage*step(.82,hash21(vec2(floor(clockSec*13.),seed)));
  totalEmissiveRadiance += vec3(.9,.12,.01)*soot*soot*scratches;
  diffuseColor.rgb = mix(base,vec3(.009,.006,.005),soot);
  roughnessFactor = clamp(gloss + fine*patina + soot*.45,.06,1.);
  metalnessFactor = metal*(1.-soot);
`;

export function finish(team: Team, large: boolean) {
  const palette = team
    ? [0x494c58,0xd42937,0x82838a,0x34353b,0x10111a,0x210d18,0x85031a,0x680c18,0x4a1b09,0x511323,0x211e2a,0x272933]
    : [0xe5e7df,0xffb843,0xa4b2bf,0x434e5a,0x101922,0x08213a,0x1180bc,0x178bb4,0x522f11,0x163849,0x273441,0xfbf9ed];
  const uniforms = {
    enamel: { value: palette.map(c => new Color(c)) },
    ion: { value: new Color(team ? 0xff153a : 0x19cdff) },
    unitSize: { value: large ? 14 : 1 },
    clockSec: { value: 0 }, damage: { value: 0 }, shields: { value: 0 },
    powerLevel: { value: 0 }, burn: { value: 0 },
  };
  const material = new MeshStandardMaterial();
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader = common + 'attribute vec2 surface;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      coat = surface.x;
      face = normal;
      local = position;
      transformed.y += surface.y*burn;
    `);
    shader.fragmentShader = common + 'uniform vec3 enamel[12];\n' + skin +
      shader.fragmentShader.replace('#include <emissivemap_fragment>',surface);
  };
  function animate(dt: number, hull: number, throttle: number, boost: number, shield: boolean) {
    uniforms.clockSec.value += dt;
    uniforms.damage.value = 1-hull;
    uniforms.powerLevel.value = throttle;
    uniforms.burn.value += (boost-uniforms.burn.value)*(1-Math.exp(-dt*8));
    uniforms.shields.value = Number(shield);
  }
  return { material, uniforms, animate };
}

export type Finish = ReturnType<typeof finish>;

// A view-facing hot spot and an axial ribbon per nozzle, in one additive pass.
// The same pass carries intermittent jets from ruptured coolant lines.
export function plumes(ports: Port[], skin: Finish) {
  const positions: number[] = [], corners: number[] = [];
  for (const [x,y,z,r,vent] of ports) {
    for (const layer of [0,1]) for (const i of [0,1,2,0,2,3]) {
      positions.push(x,y,z);
      corners.push(i===0 || i===3 ? -1 : 1, i<2 ? -1 : 1, r, layer+(vent ? 2 : 0));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  g.setAttribute('corner',new Float32BufferAttribute(corners,4));
  const mat = new ShaderMaterial({
    uniforms: skin.uniforms, transparent: true, blending: AdditiveBlending,
    depthWrite: false, side: DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 corner;
      uniform float powerLevel, burn, damage, clockSec;
      varying vec4 ray;
      void main(){
        vec4 p = modelViewMatrix*vec4(position,1.);
        float vent = step(1.5,corner.w);
        vec3 dir = mat3(modelViewMatrix)*mix(vec3(0.,0.,1.),vec3(.18,1.,.24),vent);
        float pulse = .86+.14*sin(clockSec*42.+position.x*8.);
        float power = mix(.14+powerLevel*.72+burn*.9,
          smoothstep(.25,.9,damage)*(.55+.45*sin(clockSec*7.+position.z)),vent)*pulse;
        float r = corner.z;
        vec2 uv = corner.xy;
        float layer = mod(corner.w,2.);
        if(layer < .5) {
          p.xy += uv*r*3.;
        } else {
          uv.y = uv.y*.5+.5;
          vec3 side = cross(dir,p.xyz);
          p.xyz += side/max(length(side),.001)*uv.x*r*1.22;
          p.xyz += dir*r*uv.y*(1.+power*5.);
        }
        ray = vec4(uv,layer+vent*2.,power);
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
        float fall = mod(ray.z,2.) < .5 ? exp(-dot(ray.xy,ray.xy)*5.) :
          exp(-ray.x*ray.x*(4.+16.*ray.y))*pow(1.-ray.y,2.);
        vec3 c = mix(ion,vec3(1.,.22,.042),step(1.5,ray.z));
        gl_FragColor = vec4((c + pow(fall,4.)*.48)*ray.w,fall);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(g,mat);
  mesh.frustumCulled = false;
  return mesh;
}
