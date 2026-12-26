import { Vector3 } from 'three';
import type { ShipClassId, Team, Vec3 } from '../../shared/types';
import { P, Parts, type Port, type Row } from './parts';

// Wing stations are span, leading edge, trailing edge, rise, half thickness.
// The chord is split into an armoured leading edge, inlay and trailing spar.
type Wing = [number,number,number,number,number][];
interface Plan {
  keel: Row[];
  wings: Wing[];
  cockpit: number;
  pod: Port;
  gun: Vec3;
}

const vanguard: Record<ShipClassId,Plan> = {
  interceptor: {
    keel: [[-7.7,0,-.22,.16,.11],[-5,0,-.1,.63,.39],[-1,0,0,1.04,.69],
      [1.8,0,0,1.18,.83],[4,0,0,.86,.6],[5.3,0,0,.48,.37]],
    wings: [
      [[.6,-3.6,3.9,0,.39],[2,-1.7,4.7,.02,.32],[3.6,.9,5.6,.2,.18],
        [5,4.4,6.7,.67,.1],[5.7,6.6,7.3,1.12,.055]],
    ],
    cockpit:-1.25, pod:[1.62,0,5,.65], gun:[2.2,.02,-3.1],
  },
  fighter: {
    keel: [[-8,0,-.34,.32,.18],[-6.2,0,-.23,.87,.5],[-2,0,0,1.33,.82],
      [1,0,0,1.56,1.01],[4,0,0,1.26,.93],[6.1,0,0,.89,.74]],
    wings: [
      [[1,-.8,5.6,0,.55],[3.3,-1.5,4.9,0,.46],[5,-2.5,3.1,-.08,.29],
        [6.8,-4.2,.1,-.02,.19],[8,-5.9,-3.3,.28,.1],[8.35,-6.6,-5.8,.5,.05]],
      [[1.3,3.2,5.2,.13,.29],[4,3.6,6.2,.28,.17],[5.65,4.7,6.4,.58,.075]],
    ],
    cockpit:-1.8, pod:[2.57,.06,5.64,.85], gun:[5.18,-.04,-5.1],
  },
  bomber: {
    keel: [[-10,0,-.33,.85,.55],[-8.8,0,-.16,1.62,.91],[-5,0,0,2.06,1.31],
      [1,0,0,2.13,1.59],[6,0,0,1.73,1.25],[8.7,0,0,1.35,1]],
    wings: [
      [[1,-5,6,0,.83],[3,-4.8,6.6,.82,.59],[6,-3.3,6.7,.39,.55],
        [9,-.8,6.1,-.38,.36],[11.8,2.2,5.6,-1.35,.18],[12.4,3.6,5.4,-1.33,.11]],
    ],
    cockpit:-5.6, pod:[4.7,.52,7.9,1.32], gun:[7.5,.1,-4.25],
  },
};
const syndicate: Record<ShipClassId,Plan> = {
  interceptor: {
    keel: [[-3.8,0,-.1,.54,.31],[-1,0,.1,1.2,.86],[2,0,0,1.42,1.15],
      [4.3,0,0,1.14,1]],
    wings: [
      [[.8,-1.7,3.2,0,.44],[2.2,-3.2,3.7,-.24,.36],[3.8,-4.6,1.3,-.35,.33]],
      [[2.58,-5.9,-.6,-.25,.15],[3.05,-8.5,1.6,-.32,.27],[3.88,-7,2.3,-.4,.49],
        [4.5,-3.2,1.1,-.33,.16]],
    ],
    cockpit:-.45, pod:[3.46,-.27,2.2,.62], gun:[3.24,-.34,-9.1],
  },
  fighter: {
    keel: [[-7,0,-.6,.55,.25],[-3.6,0,-.22,1.18,.74],[-.8,0,.08,1.51,1.14],
      [1.5,0,0,1.89,1.28],[4.9,0,0,1.43,1]],
    wings: [
      [[1,-4.5,4.3,.15,.56],[3.5,-3,4.9,.35,.44],[4.4,-1.9,2,.52,.36],
        [8.5,2.9,6.8,1.38,.13],[8.75,3.5,4.6,1.42,.06]],
      [[1.8,-4.1,-.5,0,.22],[3,-5.4,.3,.06,.28],[6.9,-1.9,.38,.28,.09]],
    ],
    cockpit:-1.22, pod:[2.64,.16,5.1,.88], gun:[2.86,.04,-6.85],
  },
  bomber: {
    keel: [[-6.7,0,.36,1.69,.61],[-4.8,0,.41,2.24,1.22],[-.1,0,0,2.58,1.61],
      [5.3,0,-.13,2.2,1.52],[8.3,0,0,1.87,1.18]],
    wings: [
      [[1.4,-3.5,5,.12,.82],[5,-5.1,5.9,-.1,.76],[7.4,-6.2,4.2,-.87,.55]],
      [[6.1,-8.4,3.4,-.55,.49],[7.7,-10.3,4.1,-1,1.06],[9.1,-8.3,1.9,-.78,.76],
        [10.6,-5.5,-1.2,-.59,.26]],
    ],
    cockpit:-3.55, pod:[4.21,.02,7.25,1.61], gun:[7.87,-1,-10.95],
  },
};

export function fighter(cls: ShipClassId, team: Team, low: boolean) {
  const plan = (team ? syndicate : vanguard)[cls];
  const { keel, wings, cockpit, pod, gun } = plan;
  const heavy = cls === 'bomber';
  const light = cls === 'interceptor';
  const scale = heavy ? 1.37 : light ? .85 : 1;
  const p = new Parts();
  const ports: Port[] = [];
  const muzzles: Vector3[] = [];
  const bevel = team ? .54 : .29;

  p.loft(keel,P.Hull,'z',bevel);
  // Recessed sill, tinted pressure hood and aft spine.
  const canopy: Row[] = team
    ? [[-1.74,0,.79,.35,.08],[-.73,0,1.25,.76,.43],[.6,0,1.36,.71,.57],[1.27,0,1.13,.54,.22]]
    : [[-2.08,0,.67,.27,.07],[-1.08,0,1,.65,.43],[.18,0,1.1,.74,.62],
       [1.04,0,1.08,.68,.53],[1.65,0,.93,.44,.23]];
  const hood = canopy.map(([z,x,y,w,h]):Row => [cockpit+z*scale,x,y*scale,w*scale,h*scale]);
  p.loft(hood.map(([z,x,y,w,h])=>[z,x,y-.14,w+.13,h+.08]),P.Stripe);
  p.loft(hood,P.Glass,'z',.55);
  const [, , ,bodyWidth, bodyHeight] = keel[keel.length-2]!;
  const tail = keel[keel.length-1]![0];
  p.loft([[cockpit+.85*scale,0,1.22*scale,.54*scale,.37*scale],
    [cockpit+2.1*scale,0,1.1*scale,.58*scale,.37*scale],
    [tail-.13,0,bodyHeight*.7,.27*scale,.21*scale]],P.Ceramic);
  if (!low) {
    const [z,,y,w,h] = hood[hood.length-2]!;
    p.plate([0,y,z],[w*2+.044,h*2+.05,.095],P.Trim);
    for (let i=0;i<5;i++) {
      const t = .26+.085*i;
      p.plate([0,(1.47*scale)*(1-t)+(bodyHeight*.7+.21*scale)*t,
        (cockpit+2.1*scale)*(1-t)+(tail-.13)*t],[.63*scale,.083,.12],P.Well);
    }
  }
  for (const side of [-1,1]) {
    p.mirror = side;
    for (const wing of wings) {
      // Each strip follows the local camber. Leave channels between the skins.
      const strips = low ? [[0,1,P.Hull,1]] as const : [
        [0,.97,P.Steel,.8],[0,.115,P.Edge,.99],[.117,.203,P.Trim,1.02],
        [.209,.245,P.Stripe,1],[.25,.77,P.Hull,1.08],[.78,.97,P.Ceramic,1],
      ] as const;
      for (const [a,b,coat,thickness] of strips) {
        p.loft(wing.map(([x,front,back,y,h])=>[x,front+(back-front)*(a+b)/2,
          y,(back-front)*(b-a)/2,h*thickness]),coat,'x',.1);
      }
      const [x,front,back,y,h] = wing.at(-1)!;
      p.plate([x,y,(front+back)/2],[.09,2*h,.43],P.Lamp);
      if (!low) {
        // Pair of high-visibility span bands.
        const [a,b,c,d,e] = wing.at(-2)!;
        for (const t of [.22,.39]) {
          p.loft([t,t+.074].map(k=>[
            a+(x-a)*k,(b+c+(front+back-b-c)*k)*.5,d+(y-d)*k,
            (c-b+(back-front-c+b)*k)*.5,(e+(h-e)*k)*1.15,
          ]),t<.3 ? P.Trim : P.Stripe,'x',.12);
        }
      }
    }

    // Cheek armour runs beside a dark longitudinal seam on the fuselage.
    for (const [offset,width,coat] of [[.77,.27,P.Stripe],[.88,.24,P.Ceramic],[.66,.065,P.Trim]] as const) {
      if (low && coat !== P.Ceramic) continue;
      p.loft(keel.map(([z,,y,w,h])=>[z,w*offset,y,w*width,h*.94]),coat,'z',.23);
    }
    const [gx,gy,gz] = gun;
    muzzles.push(new Vector3(side*gx,gy,gz));
    p.loft([[gz+.52,gx,gy,.14,.14],[gz+1,gx,gy,.32,.26],
      [gz+2.95,gx,gy,.38,.32],[gz+4,gx,gy,.11,.12]],P.Steel);
    p.plate([gx,gy,gz+.36],[.23,.22,.72],P.Well);
    if (!low) {
      p.plate([gx,gy,gz+.21],[.26,.25,.09],P.Trim);
      p.plate([gx,gy+.24,gz+1.64],[.4,.12,1.32],P.Hull);
      p.plate([gx,gy+.29,gz+1.44],[.12,.055,.64],P.Lamp);
    }
    if (heavy) {
      // Paired ordnance cassettes below each inner wing.
      for (const x of [2.73,3.65]) {
        p.loft([[-5.5,x,-1,.34,.38],[-4.8,x,-1,.49,.67],[3,x,-1,.49,.74],[4,x,-1,.32,.48]],P.Steel);
        p.plate([x,-1,-5.55],[.62,.66,.18],P.Well);
        if (!low) for(let j=0;j<7;j++) p.plate([x,-1.68,j-4],[.79,.14,.8],P.Edge);
      }
    }

    const [x,y,z,r] = pod;
    const start = z-(heavy ? 9.8 : team && light ? 5.9 : 5.3);
    p.loft([[start,x,y,r*.68,r*.65],[start+r,x,y,r*1.04,r*1.09],
      [z-1.2*r,x,y,r*1.15,r*1.15],[z-.5*r,x,y,r*.94,r*.94]],P.Ceramic,'z',bevel);
    p.plate([x,y,start],[1.19*r,1.07*r,.07],P.Well);
    p.plate([x,y,start-.05],[.85*r,.1*r,.05],P.Lamp);
    if (!low) {
      for(let i=0;i<6;i++) p.plate([x,y+r*(1.09+.009*i),start+r*(1.2+.31*i)],
        [1.04*r,.091*r,.18*r],P.Steel);
      // Radiator leaves rise out of a dark bed under boost.
      p.plate([x,y+r,z-1.7*r],[1.15*r,.32*r,1.83*r],P.Stripe);
      for (let i=0;i<3;i++) {
        p.flap = (.24+i*.18)*r;
        p.plate([x,y+1.16*r,z-(2.31-.51*i)*r],[1.06*r,.115*r,.44*r],P.Trim);
      }
      p.flap=0;
      ports.push([side*x,y+1.27*r,z-1.72*r,r*.45,true]);
      // Canted vertical stabilisers, shorter on the fast courier.
      const height = light ? 1.3 : team ? 2.73 : 2;
      p.loft([[x+.48*r,z-2.74*r,y+.82*r,1.85*r,.19*r],
        [x+r,z-r,y+height*r,.91*r,.115*r],
        [x+1.16*r,z-.49*r,y+(height+.32)*r,.74*r,.064*r]],P.Hull,'x');
      p.plate([x+1.16*r,y+(height+.32)*r,z-.12*r],[.11*r,.15*r,.36*r],P.Beacon);
    }
    ports.push([side*x,y,z,r]);
  }
  p.mirror=1;
  if (!light || team) ports.push([0,0,tail+bodyWidth*.5,bodyHeight*.95]);
  for (const [x,y,z,r,vent] of ports) {
    if (vent) continue;
    const center: Vec3 = [x,y,z];
    const n = low ? 8 : team ? 10 : 20;
    p.ring(center,[[-r,r],[-.34*r,r],[0,.86*r],[0,.73*r],[-.36*r,.59*r]],P.Steel,n);
    p.ring(center,[[-.34*r,.64*r],[-.27*r,0]],P.Drive,n);
    if (!low) {
      p.ring(center,[[-.49*r,1.015*r],[-.36*r,1.015*r]],P.Trim,n);
      p.ring(center,[[-.25*r,.43*r],[-.03*r,.35*r],[-.03*r,.26*r]],P.Well,n);
      p.ring(center,[[-.08*r,.28*r],[-.04*r,0]],P.Drive,n);
      for(let i=0;i<n;i++) {
        const a = Math.PI*2*i/n;
        p.plate([x+.91*r*Math.cos(a),y+.91*r*Math.sin(a),z-.15*r],[.14*r,.14*r,.29*r],P.Edge);
      }
    }
  }
  return { parts:p, ports, muzzles };
}

export type Airframe = ReturnType<typeof fighter>;
