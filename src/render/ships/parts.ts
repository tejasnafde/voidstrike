import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { Vec3 } from '../../shared/types';

// Stations along the keel, or along the span for wings. Width and height are radii.
export type Row = [station: number, offset: number, rise: number, width: number, height: number];
type Axis = 'x' | 'z';
type Vec2 = [number, number];
export type Port = [x: number, y: number, z: number, radius: number, vent?: boolean];

export const enum P {
  Hull, Trim, Edge, Steel, Well, Glass, Drive, Lamp, Beacon, Shield, Stripe, Ceramic,
}

// One buffer per independently visible piece. Surface IDs stay constant across
// each triangle, including light strips and the moving leaves of the radiators.
export class Parts {
  private vertices: number[] = [];
  private surface: number[] = [];
  mirror = 1;
  flap = 0;

  private tri(a: Vec3, b: Vec3, c: Vec3, paint: P) {
    for (const [x, y, z] of this.mirror === 1 ? [a,b,c] : [a,c,b]) {
      this.vertices.push(this.mirror * x, y, z);
      this.surface.push(paint, this.flap);
    }
  }

  loft(rows: Row[], paint: P, axis: Axis = 'z', bevel = 0.36) {
    const k = 1 - bevel;
    const section = [[k,1],[-k,1],[-1,.46],[-1,-.46],[-k,-1],[k,-1],[1,-.46],[1,.46]] as const;
    let prev: Vec3[] | undefined;
    for (const [s,x,y,w,h] of rows) {
      const next = section.map(([u,v]): Vec3 => axis === 'z'
        ? [x+w*u,y+h*v,s] : [s,y+h*v,x-w*u]);
      if (prev) {
        for (let i=0; i<8; i++) {
          const j = (i+1)%8;
          this.tri(prev[i]!,prev[j]!,next[j]!,paint);
          this.tri(prev[i]!,next[j]!,next[i]!,paint);
        }
      } else {
        for (let i=1; i<7; i++) this.tri(next[0]!,next[i+1]!,next[i]!,paint);
      }
      prev = next;
    }
    if (prev) for (let i=1; i<7; i++) this.tri(prev[0]!,prev[i]!,prev[i+1]!,paint);
  }

  plate([x,y,z]: Vec3, [w,h,d]: Vec3, paint: P) {
    this.loft([[z-d/2,x,y,w/2,h/2],[z+d/2,x,y,w/2,h/2]],paint,'z',.12);
  }

  // Lathe an open profile in (axial offset, radius) order around a nozzle.
  ring([x,y,z]: Vec3, profile: Vec2[], paint: P, segments = 16) {
    let prev: Vec3[] = [];
    for (let i=0; i<=segments; i++) {
      const a = Math.PI*2*i/segments;
      const next = profile.map(([s,r]): Vec3 => [x+r*Math.cos(a),y+r*Math.sin(a),z+s]);
      if (i) for (let j=1; j<next.length; j++) {
        this.tri(prev[j-1]!,next[j-1]!,next[j]!,paint);
        this.tri(prev[j-1]!,next[j]!,prev[j]!,paint);
      }
      prev = next;
    }
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(this.vertices,3));
    g.setAttribute('surface',new Float32BufferAttribute(this.surface,2));
    g.computeVertexNormals();
    return g;
  }
}
