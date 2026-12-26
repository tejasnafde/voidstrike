// Plan drawings of the six fighters and the flagship, in metres, nose up. The
// outlines use the same stations as the models in src/render/ships, so the
// drawing in the hangar list is the ship you see behind it.

import { CAPITAL_HARDPOINTS, CAPITAL_HULL } from '../shared/map';
import { SHIP_STATS } from '../shared/ships';
import type { HardpointKind, ShipClassId, Team } from '../shared/types';

interface Plan {
  /** Body stations: distance along the keel, half width. */
  body: [z: number, half: number][];
  /** Wing stations: distance from the keel, leading edge, trailing edge. */
  wings: [x: number, lead: number, trail: number][][];
  /** Engine pod: offset, rear end, radius. */
  pod: [x: number, z: number, r: number];
  /** First and last z of the whole ship. */
  span: [number, number];
}

const PLANS: readonly [Record<ShipClassId, Plan>, Record<ShipClassId, Plan>] = [
  {
    interceptor: {
      body: [[-7.7, 0.16], [-5, 0.63], [-1, 1.04], [1.8, 1.18], [4, 0.86], [5.3, 0.48]],
      wings: [[[0.6, -3.6, 3.9], [2, -1.7, 4.7], [3.6, 0.9, 5.6], [4.35, 4.4, 6.7], [4.46, 6.6, 7.3]]],
      pod: [1.62, 5, 0.65],
      span: [-7.7, 7.3],
    },
    fighter: {
      body: [[-8, 0.32], [-6.2, 0.87], [-2, 1.33], [1, 1.56], [4, 1.26], [6.1, 0.89]],
      wings: [
        [[1, -0.8, 5.6], [3.3, -1.5, 4.9], [5, -2.5, 3.1], [6.8, -4.2, 0.1], [7.7, -5.14, -3.3], [7.95, -5.24, -4.68]],
        [[1.3, 3.2, 5.2], [4, 3.6, 6.2], [5.56, 4.7, 6.34]],
      ],
      pod: [2.57, 5.64, 0.85],
      span: [-8, 6.73],
    },
    bomber: {
      body: [[-10, 0.85], [-8.8, 1.62], [-5, 2.06], [1, 2.13], [6, 1.73], [8.7, 1.35]],
      wings: [[[1, -5, 6], [3, -4.8, 6.6], [6, -3.3, 6.7], [9, -0.8, 6.1], [11.2, 2.2, 5.11], [11.54, 3.6, 4.65]]],
      pod: [4.7, 7.9, 1.32],
      span: [-10, 9.565],
    },
  },
  {
    interceptor: {
      body: [[-3.8, 0.54], [-1, 1.2], [2, 1.42], [4.3, 1.14]],
      wings: [
        [[0.8, -1.7, 3.2], [2.2, -3.2, 3.7], [3.8, -4.6, 1.3]],
        [[2.58, -5.9, -0.6], [3.25, -7.22, 1.6], [3.88, -8.5, 2.3], [4.5, -3.2, 1.1]],
      ],
      pod: [3.46, 2.9, 0.62],
      span: [-8.5, 5.01],
    },
    fighter: {
      body: [[-8.25, 0.55], [-3.6, 1.18], [-0.8, 1.51], [1.5, 1.89], [6.83, 1.43]],
      wings: [
        [[1, -4.5, 4.3], [3.5, -3, 4.9], [4.4, -1.9, 2], [7.61, 2.1, 4.64], [8.07, 2.84, 3.95]],
        [[1.8, -4.1, -0.5], [3, -5.4, 0.3], [6.9, -1.9, 0.38]],
      ],
      pod: [2.64, 5.67, 0.88],
      span: [-8.25, 7.775],
    },
    bomber: {
      body: [[-6.7, 1.69], [-4.8, 2.24], [-0.1, 2.58], [5.3, 2.2], [10.45, 1.87]],
      wings: [
        [[1.4, -3.5, 5], [5, -5.1, 5.9], [7.4, -6.2, 4.2]],
        [[5.95, -10.3, 3.4], [7.7, -9, 4.1], [9.1, -7.72, 1.9], [10.6, -5.13, -1.2]],
      ],
      pod: [4.21, 7.25, 1.61],
      span: [-10.3, 11.55],
    },
  },
];

type Poly = [x: number, y: number][];

export interface ShipPlan {
  /** Separate plates, centred on (0, 0), in metres. */
  plates: Poly[];
  halfWidth: number;
  halfLength: number;
}

const cache = new Map<string, ShipPlan>();

export function shipPlan(cls: ShipClassId, team: Team): ShipPlan {
  const key = cls + team;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = PLANS[team][cls];
  const k = SHIP_STATS[cls].length / (p.span[1] - p.span[0]);
  const mid = (p.span[0] + p.span[1]) / 2;
  const at = (x: number, z: number): [number, number] => [x * k, (z - mid) * k];
  const plates: Poly[] = [];
  for (const side of [1, -1]) {
    for (const w of p.wings) {
      plates.push([...w.map(([x, lead]) => at(x * side, lead)), ...[...w].reverse().map(([x, , trail]) => at(x * side, trail))]);
    }
    const [x, z, r] = p.pod;
    plates.push([at((x - r) * side, z - 2.4), at((x + r) * side, z - 2.4), at((x + r * 0.8) * side, z + 0.9), at((x - r * 0.8) * side, z + 0.9)]);
  }
  plates.push([...p.body.map(([z, half]) => at(half, z)), ...[...p.body].reverse().map(([z, half]) => at(-half, z))]);
  const xs = plates.flat().map((q) => Math.abs(q[0]));
  const plan: ShipPlan = { plates, halfWidth: Math.max(...xs), halfLength: SHIP_STATS[cls].length / 2 };
  cache.set(key, plan);
  return plan;
}

const pathOf = (poly: Poly): string => `M${poly.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;

/** SVG body for a ship, to sit in a viewBox centred on (0, 0). */
export function shipPlanSvg(cls: ShipClassId, team: Team): string {
  return shipPlan(cls, team).plates.map((p) => `<path d="${pathOf(p)}"/>`).join('');
}

// ------------------------------------------------------------ the flagship

/** Hull outline as boxes seen from above: x, y, width, height in metres, bow up. */
export const FLAGSHIP_BOXES: readonly (readonly [number, number, number, number])[] = CAPITAL_HULL.filter((h) => !h.name.startsWith('tower')).map(({ collider: c }) =>
  c.shape === 'box'
    ? [c.pos[0] - c.half[0], c.pos[2] - c.half[2], c.half[0] * 2, c.half[2] * 2]
    : [c.a[0] - c.outer, c.a[2], c.outer * 2, c.b[2] - c.a[2]],
);

/** Where each hardpoint sits on that drawing. Mounts on the belly shift a little so both show. */
export const FLAGSHIP_MARKS: readonly { kind: HardpointKind; x: number; y: number }[] = CAPITAL_HARDPOINTS.map((p) => ({
  kind: p.kind,
  x: p.localPos[0],
  y: p.localPos[2] + (p.kind === 'turret' && p.localPos[1] < 0 ? 46 : 0),
}));
