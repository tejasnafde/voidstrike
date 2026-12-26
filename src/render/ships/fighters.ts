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
  bounds: [number,number];
}

const vanguard: Record<ShipClassId,Plan> = {
  interceptor: {
    keel: [[-7.7,0,-.22,.16,.11],[-5,0,-.1,.63,.39],[-1,0,0,1.04,.69],
      [1.8,0,0,1.18,.83],[4,0,0,.86,.6],[5.3,0,0,.48,.37]],
    wings: [
      [[.6,-3.6,3.9,0,.39],[2,-1.7,4.7,.02,.32],[3.6,.9,5.6,.2,.18],
        [4.35,4.4,6.7,.67,.1],[4.46,6.6,7.3,1.12,.055]],
    ],
    cockpit:-1.25, pod:[1.62,0,5,.65], bounds:[-7.7,7.3],
  },
  fighter: {
    keel: [[-8,0,-.34,.32,.18],[-6.2,0,-.23,.87,.5],[-2,0,0,1.33,.82],
      [1,0,0,1.56,1.01],[4,0,0,1.26,.93],[6.1,0,0,.89,.74]],
    wings: [
      [[1,-.8,5.6,0,.55],[3.3,-1.5,4.9,0,.46],[5,-2.5,3.1,-.08,.29],
        [6.8,-4.2,.1,-.02,.19],[7.7,-5.14,-3.3,.28,.1],[7.95,-5.24,-4.68,.5,.05]],
      [[1.3,3.2,5.2,.13,.29],[4,3.6,6.2,.28,.17],[5.56,4.7,6.34,.58,.075]],
    ],
    cockpit:-1.8, pod:[2.57,.06,5.64,.85], bounds:[-8,6.73],
  },
  bomber: {
    keel: [[-10,0,-.33,.85,.55],[-8.8,0,-.16,1.62,.91],[-5,0,0,2.06,1.31],
      [1,0,0,2.13,1.59],[6,0,0,1.73,1.25],[8.7,0,0,1.35,1]],
    wings: [
      [[1,-5,6,0,.83],[3,-4.8,6.6,.82,.59],[6,-3.3,6.7,.39,.55],
        [9,-.8,6.1,-.38,.36],[11.2,2.2,5.11,-1.35,.18],[11.54,3.6,4.65,-1.33,.11]],
    ],
    cockpit:-5.6, pod:[4.7,.52,7.9,1.32], bounds:[-10,9.565],
  },
};
const syndicate: Record<ShipClassId,Plan> = {
  interceptor: {
    keel: [[-3.8,0,-.1,.54,.31],[-1,0,.1,1.2,.86],[2,0,0,1.42,1.15],
      [4.3,0,0,1.14,1]],
    wings: [
      [[.8,-1.7,3.2,0,.44],[2.2,-3.2,3.7,-.24,.36],[3.8,-4.6,1.3,-.35,.33]],
      [[2.58,-5.9,-.6,-.25,.15],[3.25,-7.22,1.6,-.32,.27],[3.88,-8.5,2.3,-.4,.49],
        [4.5,-3.2,1.1,-.33,.16]],
    ],
    cockpit:-.45, pod:[3.46,-.27,2.2,.62], bounds:[-8.5,5.01],
  },
  fighter: {
    keel: [[-8.25,0,-.6,.55,.25],[-3.6,0,-.22,1.18,.74],[-.8,0,.08,1.51,1.14],
      [1.5,0,0,1.89,1.28],[6.83,0,0,1.43,1]],
    wings: [
      [[1,-4.5,4.3,.15,.56],[3.5,-3,4.9,.35,.44],[4.4,-1.9,2,.52,.36],
        [7.61,2.1,4.64,1.38,.13],[8.07,2.84,3.95,1.42,.06]],
      [[1.8,-4.1,-.5,0,.22],[3,-5.4,.3,.06,.28],[6.9,-1.9,.38,.28,.09]],
    ],
    cockpit:-1.22, pod:[2.64,.16,5.67,.88], bounds:[-8.25,7.775],
  },
  bomber: {
    keel: [[-6.7,0,.36,1.69,.61],[-4.8,0,.41,2.24,1.22],[-.1,0,0,2.58,1.61],
      [5.3,0,-.13,2.2,1.52],[10.45,0,0,1.87,1.18]],
    wings: [
      [[1.4,-3.5,5,.12,.82],[5,-5.1,5.9,-.1,.76],[7.4,-6.2,4.2,-.87,.55]],
      [[5.95,-10.3,3.4,-.27,.31],[7.7,-9,4.1,-1,1.06],[9.1,-7.72,1.9,-.78,.76],
        [10.6,-5.13,-1.2,-.59,.26]],
    ],
    cockpit:-3.55, pod:[4.21,.02,7.25,1.61], bounds:[-10.3,11.55],
  },
};

export function fighter(cls: ShipClassId, team: Team, low: boolean) {
  const plan = (team ? syndicate : vanguard)[cls];
  const { keel, wings, cockpit, pod, bounds } = plan;
  const heavy = cls === 'bomber';
  const light = cls === 'interceptor';
  const scale = heavy ? 1.37 : light ? .85 : 1;
  // Match the class length and muzzle anchors in shared/ships when integrated.
  const length = light ? 13 : heavy ? 23 : 16;
  const gun: Vec3 = light ? [3.2,-.4,-6] : heavy ? [5.5,-1,-9] : [4.5,0,-6];
  const stretch = length/(bounds[1]-bounds[0]);
  const shift = -length/2 - bounds[0]*stretch;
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
  const glass = new Parts();
  p.loft(hood.map(([z,x,y,w])=>[z,x,y*.79,w+.1,.19*scale]),P.Stripe);
  (low ? p : glass).loft(hood,P.Glass,'z',.55);
  if(!low){
    const seat=cockpit+.16*scale;
    const base=(team?1.31:1.11)*scale;
    p.plate([0,base,seat+.19],[.71*scale,.64*scale,.29*scale],P.Well);
    p.plate([0,base+.29*scale,seat+.13],[.42*scale,.23*scale,.29*scale],P.Steel);
    p.plate([0,base-.1*scale,seat-.88*scale],[.83*scale,.26*scale,.32*scale],P.Well);
    p.plate([0,base+.04*scale,seat-.84*scale],[.37*scale,.025,.19*scale],P.Dial);
    for(const side of [-1,1]){
      p.mirror=side;
      p.pipe([.17*scale,base+.23*scale,seat+.006],[.26*scale,base-.14*scale,seat-.07],.035,P.Bronze);
      p.plate([.35*scale,base-.095*scale,seat-.35*scale],[.138*scale,.14,.65*scale],P.Steel);
      for(let i=0;i<5;i++) {
        p.plate([.35*scale,base-.017*scale,seat-(.12+i*.1)*scale],[.064,.024,.032],i===3?P.Dial:P.Edge);
      }
      p.pipe([.38*scale,base-.1,seat-.84*scale],[.24*scale,base+.16,seat-.98*scale],.023,P.Steel);
      p.plate([.276*scale,base+.04*scale,seat-.86*scale],[.10,.036,.147],P.Dial);
      for(let i=1;i<hood.length;i++){
        const [a,,y,w,h]=hood[i-1]!,[b,,j,u,v]=hood[i]!;
        p.pipe([w,y+.32*h,a],[u,j+.32*v,b],.066,P.Stripe);
        p.pipe([w,y+.39*h,a],[u,j+.39*v,b],.044,P.Steel);
        p.pipe([w*.45,y+h,a],[u*.45,j+v,b],.024,P.Stripe);
        p.pipe([u,j+.46*v,b],[u*.45,j+v,b],.035,P.Steel);
        if(side===1)p.pipe([-u*.45,j+v,b],[u*.45,j+v,b],.035,P.Steel);
      }
    }
    p.mirror=1;
  }
  const [, , ,bodyWidth, bodyHeight] = keel[keel.length-2]!;
  const tail = keel[keel.length-1]![0];
  p.loft([[cockpit+.85*scale,0,1.22*scale,.54*scale,.37*scale],
    [cockpit+2.1*scale,0,1.1*scale,.58*scale,.37*scale],
    [tail-.13,0,bodyHeight*.7,.27*scale,.21*scale]],P.Ceramic);
  if (!low) {
    const [z,,y,w,h] = hood[hood.length-2]!;
    p.pipe([-w*.45,y+h,z],[w*.45,y+h,z],.046,P.Trim);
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
        [.024,.942,P.Well,.77],[0,.169,P.Steel,.99],[.17,.205,P.Trim,1.02],
        [.209,.245,P.Stripe,1],[.25,.692,P.Hull,1.08],[.71,.768,P.Steel,.88],[.78,.97,P.Ceramic,1],
      ] as const;
      for (const [a,b,coat,thickness] of strips) {
        p.loft(wing.map(([x,front,back,y,h])=>[x,front+(back-front)*(a+b)/2,
          y,(back-front)*(b-a)/2,h*thickness]),coat,'x',.1);
      }
      const [x,front,back,y,h] = wing.at(-1)!;
      p.plate([x,y,(front+back)/2],[.09,2*h,.43],P.Lamp);
      if (!low) {
        // A removable radiator and a pair of inlaid spars near the root.
        if(wing===wings[0]){
          const section = wing.length>3 && !light ? 2 : 1;
          const inner=wing[section]!,outer=wing[section+1]!;
          const bay=(a:number,b:number,c:number,d:number,h:number,coat:P)=>{
            p.loft([a,b].map(t=>{
              const [x,front,rear,y,r]=inner.map((v,i)=>v+(outer[i]!-v)*t) as Wing[number];
              return [x,front+(rear-front)*(c+d)/2,y+r*1.04,
                (rear-front)*(d-c)*.5,r*h] as Row;
            }),coat,'x',.17);
          };
          bay(.05,.47,.334,.637,.19,P.Stripe);
          bay(.088,.43,.36,.608,.197,P.Well);
          for(let i=0;i<9;i++){
            const t=.105+i*.036;
            bay(t,t+.018,.369,.598,.263,i===7?P.Bronze:P.Steel);
          }
          for(const t of [.06,.138,.216,.294,.372,.45])bay(t,t+.045,.81,.91,.119,P.Edge);
          bay(.53,.56,.33,.666,.065,P.Edge);
          bay(.58,.6,.33,.49,.07,P.Trim);
        }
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
    for (const [offset,width,coat] of [[.77,.27,P.Stripe],[.91,.21,P.Ceramic],[.66,.033,P.Trim]] as const) {
      if (low && coat !== P.Ceramic) continue;
      p.loft(keel.map(([z,,y,w,h])=>[z,w*offset,y,w*width,h*(coat===P.Trim?.974:coat===P.Stripe?.96:.885)]),coat,'z',.23);
    }
    const [gx,gy,nose] = gun;
    const gz = (nose-shift)/stretch;
    // Long recoil rails bridge the leading edge to the forward gun pods.
    const anchor = heavy ? -.5 : light ? 2.1 : .6;
    const rise = heavy ? (team ? -.24 : .52) : light ? -.02 : team ? .44 : 0;
    p.loft([[gz+.9,gx,gy,.23,.19],[gz+2.8,gx,gy,.37,.31],
      [anchor,gx,rise,.4,.39],[anchor+1.6,gx,rise,.16,.11]],P.Ceramic);
    muzzles.push(new Vector3(side*gx,gy,nose));
    p.loft([[gz+.52,gx,gy,.14,.14],[gz+1,gx,gy,.32,.26],
      [gz+2.95,gx,gy,.38,.32],[gz+4,gx,gy,.11,.12]],P.Steel);
    p.ring([gx,gy,gz],[[.72,.125],[0,.108],[0,.07],[.23,.07],[.23,0]],P.Well,low?6:12);
    if (!low) {
      p.ring([gx,gy,gz],[[.1,.119],[.022,.119],[.015,.099]],P.Steel,12);
      for(const dz of [.28,.39,.5])p.ring([gx,gy,gz+dz],[[.05,.14],[0,.14],[0,.114]],P.Edge,8);
      for(const dz of [1.16,1.35,1.54,1.73,1.92]){
        p.plate([gx+.335,gy,gz+dz],[.05,.22,.105],P.Well);
      }
      p.plate([gx,gy-.21,gz+1.91],[.43,.21,1.18],P.Stripe);
      p.pipe([gx+.34,gy-.12,gz+1.97],[gx+.37,rise-.11,anchor],.054,P.Steel);
      p.pipe([gx+.34,gy-.04,gz+1.97],[gx+.37,rise-.04,anchor],.028,P.Bronze);
      p.plate([gx,gy+.24,gz+1.64],[.4,.12,1.32],P.Hull);
      p.plate([gx,gy+.29,gz+1.44],[.12,.055,.64],P.Lamp);
    }
    if(!low){
      // Targeting optics, thruster sockets and power trunk on the cheek.
      const [a,,ay,aw,ah]=keel[1]!, [b,,by,bw,bh]=keel[2]!;
      const z=a+(b-a)*.16;
      const x=(aw+(bw-aw)*.16)*1.036;
      const y=ay+(by-ay)*.16;
      const r=Math.min(.21,ah*.34);
      p.loft([[z-.52,x,y,r,r],[z-.28,x,y,r*1.35,r*1.24],
        [z+.58,x+.1,y+.06,r*1.4,r*1.35],[z+.92,x+.16,y+.08,r,r]],P.Steel);
      p.ring([x,y,z-.52],[[.07,r],[0,r],[-.05,.9*r],[-.05,.63*r],[0,.6*r]],P.Edge,10);
      p.ring([x,y,z-.52],[[0,.7*r],[-.05,0]],P.Dial,10);
      for(let j=0;j<3;j++){
        const t=.42+.079*j;
        const at=a+(b-a)*t, rise=ay+(by-ay)*t+(ah+(bh-ah)*t)*.84;
        const u=(aw+(bw-aw)*t)*.916;
        p.plate([u,rise,at],[r*1.4,.12,.169],P.Steel);
        p.plate([u,rise+.052,at],[r*.93,.05,.123],P.Well);
      }
      // Feed lines disappear under the forward lip of the canopy surround.
      for(const f of [.42,.49]){
        const u:Vec3=[aw*f,ay+ah+.005,a+.09];
        const v:Vec3=[bw*f,by+bh+.011,b-.17];
        p.pipe(u,v,.031*scale,P.Stripe);
      }
      p.pipe([x,y-.05,z-.46],[x,y-.05,z-.92],.022,P.Steel);
      p.pipe([x,y-.05,z-.92],[x,y-.05,z-1.06],.012,P.Edge);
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
    p.plate([x,y,start-.05],[.85*r,.055*r,.05],P.Lamp);
    if(!low){
      for(let j=0;j<5;j++) p.plate([x+(.22*j-.44)*r,y,start-.06],[.06*r,.95*r,.19*r],P.Steel);
      // Service trench, manifold and quench lines around each nacelle.
      p.plate([x+r*.69,y+r*.87,z-r*2.56],[r*.57,r*.21,r*2.45],P.Well);
      for(let j=0;j<3;j++){
        const a=x+r*(.48+.15*j);
        p.pipe([a,y+r,z-3.58*r],[a,y+r*1.07,z-1.64*r],.052*r,j===1?P.Bronze:P.Steel);
        p.pipe([a,y+r*1.07,z-1.64*r],[a,y+.72*r,z-r],.052*r,P.Edge);
      }
      for(let j=0;j<3;j++)p.plate([x+r*.69,y+r*1.06,z-r*(3.4-.66*j)],[r*.55,r*.09,r*.085],P.Steel);
      p.plate([x,y-r*1.04,z-r*2.45],[r*1.05,r*.21,r*2.79],P.Stripe);
      for(let j=0;j<2;j++)p.plate([x+(j-.5)*.51*r,y-r*1.13,z-r*2.43],[r*.474,r*.1,r*2.59],P.Hull);
    }
    if (!low) {
      for(let i=0;i<6;i++) p.plate([x,y+r*(1.09+.009*i),start+r*(1.2+.31*i)],
        [1.04*r,.091*r,.18*r],P.Steel);
      // Radiator leaves rise out of a dark bed under boost.
      p.plate([x,y+r,z-1.7*r],[1.15*r,.32*r,1.83*r],P.Stripe);
      for (let i=0;i<3;i++) {
        p.flap = (.24+i*.18)*r;
        p.plate([x,y+1.16*r,z-(2.31-.51*i)*r],[1.06*r,.115*r,.44*r],i===0?P.Trim:P.Steel);
      }
      p.flap=0;
      ports.push([side*x,y+1.27*r,z-1.72*r,r*.45,true]);
      for(const sign of [-1,1]){
        // Interlocking blast shutters wrap the drive bell.
        for(let j=0;j<5;j++){
          const t=(j+.5)*Math.PI/5;
          const u=sign*Math.sin(t),v=Math.cos(t);
          const xy:Vec3=[x+u*r*.94,y+v*r*.94,z-r*.79];
          p.pipe(xy,[x+u*r*1.06,y+v*r*1.06,z-r*.38],r*.105,P.Steel);
          p.pipe([x+u*r*1.06,y+v*r*1.06,z-r*.38],[x+u*r*.93,y+v*r*.93,z-r*.1],r*.092,P.Bronze);
        }
      }
      // Canted vertical stabilisers, shorter on the fast courier.
      const height = light ? 1.3 : team ? 2.73 : 2;
      p.loft([[x+.48*r,z-2.74*r,y+.82*r,1.85*r,.19*r],
        [x+r,z-r,y+height*r,.91*r,.115*r],
        [x+1.16*r,z-.49*r,y+(height+.32)*r,.74*r,.064*r]],P.Hull,'x');
      p.loft([[x+.93*r,z-1.16*r,y+(height-.17)*r,.976*r,.138*r],
        [x+.99*r,z-r,y+(height-.026)*r,.96*r,.13*r]],P.Trim,'x');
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
    p.ring(center,[[-r,r],[-.34*r,r],[0,.86*r],[0,.73*r],[-.55*r,.59*r]],P.Steel,n);
    p.ring(center,[[-.52*r,.64*r],[-.49*r,0]],P.Drive,n);
    if (!low) {
      p.ring(center,[[-.247*r,.614*r],[-.189*r,.627*r],[-.126*r,.616*r]],P.Drive,n);
      p.ring(center,[[-.49*r,1.015*r],[-.36*r,1.015*r]],P.Trim,n);
      p.ring(center,[[-.25*r,.43*r],[-.03*r,.35*r],[-.03*r,.26*r]],P.Well,n);
      p.ring(center,[[-.08*r,.28*r],[-.04*r,0]],P.Core,n);
      for(let i=0;i<n;i++) {
        const a = Math.PI*2*i/n;
        const dx=Math.cos(a),dy=Math.sin(a);
        p.pipe([x+.98*r*dx,y+.98*r*dy,z-.33*r],[x+.86*r*dx,y+.86*r*dy,z+.02*r],.061*r,P.Edge,5);
        p.pipe([x+.45*r*dx,y+.45*r*dy,z-.37*r],[x+.72*r*Math.cos(a+.16),y+.72*r*Math.sin(a+.16),z-.061*r],.044*r,P.Bronze,4);
      }
    }
  }
  const geometry = p.geometry().scale(1,1,stretch).translate(0,0,shift);
  for (const port of ports) port[2] = port[2]*stretch + shift;
  return { geometry, glass:low?null:glass.geometry().scale(1,1,stretch).translate(0,0,shift), ports, muzzles };
}

export type Airframe = ReturnType<typeof fighter>;
