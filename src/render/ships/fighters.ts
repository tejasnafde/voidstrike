import { Vector3 } from 'three';
import type { ShipClassId, Team, Vec3 } from '../../shared/types';
import { P, Parts, type Port, type Row } from './parts';

// Wing stations are span, leading edge, trailing edge, rise, half thickness.
// The chord is split into an armoured leading edge, inlay and trailing spar.
type Wing = [number, number, number, number, number][];
interface Plan {
  keel: Row[];
  wings: Wing[];
  cockpit: number;
  pod: Port;
  bounds: [number, number];
}

const vanguard: Record<ShipClassId, Plan> = {
  interceptor: {
    keel: [
      [-7.7, 0, -0.22, 0.16, 0.11],
      [-5, 0, -0.1, 0.63, 0.39],
      [-1, 0, 0, 1.04, 0.69],
      [1.8, 0, 0, 1.18, 0.83],
      [4, 0, 0, 0.86, 0.6],
      [5.3, 0, 0, 0.48, 0.37],
    ],
    wings: [
      [
        [0.6, -3.6, 3.9, 0, 0.39],
        [2, -1.7, 4.7, 0.02, 0.32],
        [3.6, 0.9, 5.6, 0.2, 0.18],
        [4.35, 4.4, 6.7, 0.67, 0.1],
        [4.46, 6.6, 7.3, 1.12, 0.055],
      ],
    ],
    cockpit: -1.25,
    pod: [1.62, 0, 5, 0.65],
    bounds: [-7.7, 7.3],
  },
  fighter: {
    keel: [
      [-8, 0, -0.34, 0.32, 0.18],
      [-6.2, 0, -0.23, 0.87, 0.5],
      [-2, 0, 0, 1.33, 0.82],
      [1, 0, 0, 1.56, 1.01],
      [4, 0, 0, 1.26, 0.93],
      [6.1, 0, 0, 0.89, 0.74],
    ],
    wings: [
      [
        [1, -0.8, 5.6, 0, 0.55],
        [3.3, -1.5, 4.9, 0, 0.46],
        [5, -2.5, 3.1, -0.08, 0.29],
        [6.8, -4.2, 0.1, -0.02, 0.19],
        [7.7, -5.14, -3.3, 0.28, 0.1],
        [7.95, -5.24, -4.68, 0.5, 0.05],
      ],
      [
        [1.3, 3.2, 5.2, 0.13, 0.29],
        [4, 3.6, 6.2, 0.28, 0.17],
        [5.56, 4.7, 6.34, 0.58, 0.075],
      ],
    ],
    cockpit: -1.8,
    pod: [2.57, 0.06, 5.64, 0.85],
    bounds: [-8, 6.73],
  },
  bomber: {
    keel: [
      [-10, 0, -0.33, 0.85, 0.55],
      [-8.8, 0, -0.16, 1.62, 0.91],
      [-5, 0, 0, 2.06, 1.31],
      [1, 0, 0, 2.13, 1.59],
      [6, 0, 0, 1.73, 1.25],
      [8.7, 0, 0, 1.35, 1],
    ],
    wings: [
      [
        [1, -5, 6, 0, 0.83],
        [3, -4.8, 6.6, 0.82, 0.59],
        [6, -3.3, 6.7, 0.39, 0.55],
        [9, -0.8, 6.1, -0.38, 0.36],
        [11.2, 2.2, 5.11, -1.35, 0.18],
        [11.54, 3.6, 4.65, -1.33, 0.11],
      ],
    ],
    cockpit: -5.6,
    pod: [4.7, 0.52, 7.9, 1.32],
    bounds: [-10, 9.565],
  },
};
const syndicate: Record<ShipClassId, Plan> = {
  interceptor: {
    keel: [
      [-3.8, 0, -0.1, 0.54, 0.31],
      [-1, 0, 0.1, 1.2, 0.86],
      [2, 0, 0, 1.42, 1.15],
      [4.3, 0, 0, 1.14, 1],
    ],
    wings: [
      [
        [0.8, -1.7, 3.2, 0, 0.44],
        [2.2, -3.2, 3.7, -0.24, 0.36],
        [3.8, -4.6, 1.3, -0.35, 0.33],
      ],
      [
        [2.58, -5.9, -0.6, -0.25, 0.15],
        [3.25, -7.22, 1.6, -0.32, 0.27],
        [3.88, -8.5, 2.3, -0.4, 0.49],
        [4.5, -3.2, 1.1, -0.33, 0.16],
      ],
    ],
    cockpit: -0.45,
    pod: [3.46, -0.27, 2.2, 0.62],
    bounds: [-8.5, 5.01],
  },
  fighter: {
    keel: [
      [-8.25, 0, -0.6, 0.55, 0.25],
      [-3.6, 0, -0.22, 1.18, 0.74],
      [-0.8, 0, 0.08, 1.51, 1.14],
      [1.5, 0, 0, 1.89, 1.28],
      [6.83, 0, 0, 1.43, 1],
    ],
    wings: [
      [
        [1, -4.5, 4.3, 0.15, 0.56],
        [3.5, -3, 4.9, 0.35, 0.44],
        [4.4, -1.9, 2, 0.52, 0.36],
        [7.61, 2.1, 4.64, 1.38, 0.13],
        [8.07, 2.84, 3.95, 1.42, 0.06],
      ],
      [
        [1.8, -4.1, -0.5, 0, 0.22],
        [3, -5.4, 0.3, 0.06, 0.28],
        [6.9, -1.9, 0.38, 0.28, 0.09],
      ],
    ],
    cockpit: -1.22,
    pod: [2.64, 0.16, 5.67, 0.88],
    bounds: [-8.25, 7.775],
  },
  bomber: {
    keel: [
      [-6.7, 0, 0.36, 1.69, 0.61],
      [-4.8, 0, 0.41, 2.24, 1.22],
      [-0.1, 0, 0, 2.58, 1.61],
      [5.3, 0, -0.13, 2.2, 1.52],
      [10.45, 0, 0, 1.87, 1.18],
    ],
    wings: [
      [
        [1.4, -3.5, 5, 0.12, 0.82],
        [5, -5.1, 5.9, -0.1, 0.76],
        [7.4, -6.2, 4.2, -0.87, 0.55],
      ],
      [
        [5.95, -10.3, 3.4, -0.27, 0.31],
        [7.7, -9, 4.1, -1, 1.06],
        [9.1, -7.72, 1.9, -0.78, 0.76],
        [10.6, -5.13, -1.2, -0.59, 0.26],
      ],
    ],
    cockpit: -3.55,
    pod: [4.21, 0.02, 7.25, 1.61],
    bounds: [-10.3, 11.55],
  },
};

export function fighter(cls: ShipClassId, team: Team, low: boolean) {
  const plan = (team ? syndicate : vanguard)[cls];
  const { keel, wings, cockpit, pod, bounds } = plan;
  const heavy = cls === 'bomber';
  const light = cls === 'interceptor';
  const scale = heavy ? 1.37 : light ? 0.85 : 1;
  // Match the class length and muzzle anchors in shared/ships when integrated.
  const length = light ? 13 : heavy ? 23 : 16;
  const gun: Vec3 = light ? [3.2, -0.4, -6] : heavy ? [5.5, -1, -9] : [4.5, 0, -6];
  const stretch = length / (bounds[1] - bounds[0]);
  const shift = -length / 2 - bounds[0] * stretch;
  const p = new Parts();
  const ports: Port[] = [];
  const muzzles: Vector3[] = [];
  const bevel = team ? 0.54 : 0.29;

  p.loft(keel, P.Hull, 'z', bevel);
  // Recessed sill, tinted pressure hood and aft spine.
  const canopy: Row[] = team
    ? [
        [-1.74, 0, 0.79, 0.35, 0.08],
        [-0.73, 0, 1.25, 0.76, 0.43],
        [0.6, 0, 1.36, 0.71, 0.57],
        [1.27, 0, 1.13, 0.54, 0.22],
      ]
    : [
        [-2.08, 0, 0.67, 0.27, 0.07],
        [-1.08, 0, 1, 0.65, 0.43],
        [0.18, 0, 1.1, 0.74, 0.62],
        [1.04, 0, 1.08, 0.68, 0.53],
        [1.65, 0, 0.93, 0.44, 0.23],
      ];
  const hood = canopy.map(([z, x, y, w, h]): Row => [cockpit + z * scale, x, y * scale, w * scale, h * scale]);
  const glass = new Parts();
  p.loft(
    hood.map(([z, x, y, w]) => [z, x, y * 0.79, w + 0.1, 0.19 * scale]),
    P.Stripe,
  );
  (low ? p : glass).loft(hood, P.Glass, 'z', 0.55);
  if (!low) {
    const seat = cockpit + 0.16 * scale;
    const base = (team ? 1.31 : 1.11) * scale;
    p.plate([0, base, seat + 0.19], [0.71 * scale, 0.64 * scale, 0.29 * scale], P.Well);
    p.plate([0, base + 0.29 * scale, seat + 0.13], [0.42 * scale, 0.23 * scale, 0.29 * scale], P.Steel);
    p.plate([0, base - 0.1 * scale, seat - 0.88 * scale], [0.83 * scale, 0.26 * scale, 0.32 * scale], P.Well);
    p.plate([0, base + 0.04 * scale, seat - 0.84 * scale], [0.37 * scale, 0.025, 0.19 * scale], P.Dial);
    for (const side of [-1, 1]) {
      p.mirror = side;
      p.pipe(
        [0.17 * scale, base + 0.23 * scale, seat + 0.006],
        [0.26 * scale, base - 0.14 * scale, seat - 0.07],
        0.035,
        P.Bronze,
      );
      p.plate([0.35 * scale, base - 0.095 * scale, seat - 0.35 * scale], [0.138 * scale, 0.14, 0.65 * scale], P.Steel);
      for (let i = 0; i < 5; i++) {
        p.plate(
          [0.35 * scale, base - 0.017 * scale, seat - (0.12 + i * 0.1) * scale],
          [0.064, 0.024, 0.032],
          i === 3 ? P.Dial : P.Edge,
        );
      }
      p.pipe(
        [0.38 * scale, base - 0.1, seat - 0.84 * scale],
        [0.24 * scale, base + 0.16, seat - 0.98 * scale],
        0.023,
        P.Steel,
      );
      p.plate([0.276 * scale, base + 0.04 * scale, seat - 0.86 * scale], [0.1, 0.036, 0.147], P.Dial);
      for (let i = 1; i < hood.length; i++) {
        const [a, , y, w, h] = hood[i - 1]!,
          [b, , j, u, v] = hood[i]!;
        p.pipe([w, y + 0.32 * h, a], [u, j + 0.32 * v, b], 0.066, P.Stripe);
        p.pipe([w, y + 0.39 * h, a], [u, j + 0.39 * v, b], 0.044, P.Steel);
        p.pipe([w * 0.45, y + h, a], [u * 0.45, j + v, b], 0.024, P.Stripe);
        p.pipe([u, j + 0.46 * v, b], [u * 0.45, j + v, b], 0.035, P.Steel);
        if (side === 1) p.pipe([-u * 0.45, j + v, b], [u * 0.45, j + v, b], 0.035, P.Steel);
      }
    }
    p.mirror = 1;
  }
  const [, , , bodyWidth, bodyHeight] = keel[keel.length - 2]!;
  const tail = keel[keel.length - 1]![0];
  p.loft(
    [
      [cockpit + 0.85 * scale, 0, 1.22 * scale, 0.54 * scale, 0.37 * scale],
      [cockpit + 2.1 * scale, 0, 1.1 * scale, 0.58 * scale, 0.37 * scale],
      [tail - 0.13, 0, bodyHeight * 0.7, 0.27 * scale, 0.21 * scale],
    ],
    P.Ceramic,
  );
  if (!low) {
    const [z, , y, w, h] = hood[hood.length - 2]!;
    p.pipe([-w * 0.45, y + h, z], [w * 0.45, y + h, z], 0.046, P.Trim);
    for (let i = 0; i < 5; i++) {
      const t = 0.26 + 0.085 * i;
      p.plate(
        [
          0,
          1.47 * scale * (1 - t) + (bodyHeight * 0.7 + 0.21 * scale) * t,
          (cockpit + 2.1 * scale) * (1 - t) + (tail - 0.13) * t,
        ],
        [0.63 * scale, 0.083, 0.12],
        P.Well,
      );
    }
  }
  for (const side of [-1, 1]) {
    p.mirror = side;
    for (const wing of wings) {
      // Each strip follows the local camber. Leave channels between the skins.
      const strips = low
        ? ([[0, 1, P.Hull, 1]] as const)
        : ([
            [0.024, 0.942, P.Well, 0.77],
            [0, 0.169, P.Steel, 0.99],
            [0.17, 0.205, P.Trim, 1.02],
            [0.209, 0.245, P.Stripe, 1],
            [0.25, 0.692, P.Hull, 1.08],
            [0.71, 0.768, P.Steel, 0.88],
            [0.78, 0.97, P.Ceramic, 1],
          ] as const);
      for (const [a, b, coat, thickness] of strips) {
        p.loft(
          wing.map(([x, front, back, y, h]) => [
            x,
            front + ((back - front) * (a + b)) / 2,
            y,
            ((back - front) * (b - a)) / 2,
            h * thickness,
          ]),
          coat,
          'x',
          0.1,
        );
      }
      const [x, front, back, y, h] = wing.at(-1)!;
      p.plate([x, y, (front + back) / 2], [0.09, 2 * h, 0.43], P.Lamp);
      if (!low) {
        // A removable radiator and a pair of inlaid spars near the root.
        if (wing === wings[0]) {
          const section = wing.length > 3 && !light ? 2 : 1;
          const inner = wing[section]!,
            outer = wing[section + 1]!;
          const bay = (a: number, b: number, c: number, d: number, h: number, coat: P) => {
            p.loft(
              [a, b].map((t) => {
                const [x, front, rear, y, r] = inner.map((v, i) => v + (outer[i]! - v) * t) as Wing[number];
                return [
                  x,
                  front + ((rear - front) * (c + d)) / 2,
                  y + r * 1.04,
                  (rear - front) * (d - c) * 0.5,
                  r * h,
                ] as Row;
              }),
              coat,
              'x',
              0.17,
            );
          };
          bay(0.05, 0.47, 0.334, 0.637, 0.19, P.Stripe);
          bay(0.088, 0.43, 0.36, 0.608, 0.197, P.Well);
          for (let i = 0; i < 9; i++) {
            const t = 0.105 + i * 0.036;
            bay(t, t + 0.018, 0.369, 0.598, 0.263, i === 7 ? P.Bronze : P.Steel);
          }
          for (const t of [0.06, 0.138, 0.216, 0.294, 0.372, 0.45]) bay(t, t + 0.045, 0.81, 0.91, 0.119, P.Edge);
          bay(0.53, 0.56, 0.33, 0.666, 0.065, P.Edge);
          bay(0.58, 0.6, 0.33, 0.49, 0.07, P.Trim);
        }
        // Pair of high-visibility span bands.
        const [a, b, c, d, e] = wing.at(-2)!;
        for (const t of [0.22, 0.39]) {
          p.loft(
            [t, t + 0.074].map((k) => [
              a + (x - a) * k,
              (b + c + (front + back - b - c) * k) * 0.5,
              d + (y - d) * k,
              (c - b + (back - front - c + b) * k) * 0.5,
              (e + (h - e) * k) * 1.15,
            ]),
            t < 0.3 ? P.Trim : P.Stripe,
            'x',
            0.12,
          );
        }
      }
    }

    // Cheek armour runs beside a dark longitudinal seam on the fuselage.
    for (const [offset, width, coat] of [
      [0.77, 0.27, P.Stripe],
      [0.91, 0.21, P.Ceramic],
      [0.66, 0.033, P.Trim],
    ] as const) {
      if (low && coat !== P.Ceramic) continue;
      p.loft(
        keel.map(([z, , y, w, h]) => [
          z,
          w * offset,
          y,
          w * width,
          h * (coat === P.Trim ? 0.974 : coat === P.Stripe ? 0.96 : 0.885),
        ]),
        coat,
        'z',
        0.23,
      );
    }
    const [gx, gy, nose] = gun;
    const gz = (nose - shift) / stretch;
    // Long recoil rails bridge the leading edge to the forward gun pods.
    const anchor = heavy ? -0.5 : light ? 2.1 : 0.6;
    const rise = heavy ? (team ? -0.24 : 0.52) : light ? -0.02 : team ? 0.44 : 0;
    p.loft(
      [
        [gz + 0.9, gx, gy, 0.23, 0.19],
        [gz + 2.8, gx, gy, 0.37, 0.31],
        [anchor, gx, rise, 0.4, 0.39],
        [anchor + 1.6, gx, rise, 0.16, 0.11],
      ],
      P.Ceramic,
    );
    muzzles.push(new Vector3(side * gx, gy, nose));
    p.loft(
      [
        [gz + 0.52, gx, gy, 0.14, 0.14],
        [gz + 1, gx, gy, 0.32, 0.26],
        [gz + 2.95, gx, gy, 0.38, 0.32],
        [gz + 4, gx, gy, 0.11, 0.12],
      ],
      P.Steel,
    );
    p.ring(
      [gx, gy, gz],
      [
        [0.72, 0.125],
        [0, 0.108],
        [0, 0.07],
        [0.23, 0.07],
        [0.23, 0],
      ],
      P.Well,
      low ? 6 : 12,
    );
    if (!low) {
      p.ring(
        [gx, gy, gz],
        [
          [0.1, 0.119],
          [0.022, 0.119],
          [0.015, 0.099],
        ],
        P.Steel,
        12,
      );
      for (const dz of [0.28, 0.39, 0.5])
        p.ring(
          [gx, gy, gz + dz],
          [
            [0.05, 0.14],
            [0, 0.14],
            [0, 0.114],
          ],
          P.Edge,
          8,
        );
      for (const dz of [1.16, 1.35, 1.54, 1.73, 1.92]) {
        p.plate([gx + 0.335, gy, gz + dz], [0.05, 0.22, 0.105], P.Well);
      }
      p.plate([gx, gy - 0.21, gz + 1.91], [0.43, 0.21, 1.18], P.Stripe);
      p.pipe([gx + 0.34, gy - 0.12, gz + 1.97], [gx + 0.37, rise - 0.11, anchor], 0.054, P.Steel);
      p.pipe([gx + 0.34, gy - 0.04, gz + 1.97], [gx + 0.37, rise - 0.04, anchor], 0.028, P.Bronze);
      p.plate([gx, gy + 0.24, gz + 1.64], [0.4, 0.12, 1.32], P.Hull);
      p.plate([gx, gy + 0.29, gz + 1.44], [0.12, 0.055, 0.64], P.Lamp);
    }
    if (!low) {
      // Targeting optics, thruster sockets and power trunk on the cheek.
      const [a, , ay, aw, ah] = keel[1]!,
        [b, , by, bw, bh] = keel[2]!;
      const z = a + (b - a) * 0.16;
      const x = (aw + (bw - aw) * 0.16) * 1.036;
      const y = ay + (by - ay) * 0.16;
      const r = Math.min(0.21, ah * 0.34);
      p.loft(
        [
          [z - 0.52, x, y, r, r],
          [z - 0.28, x, y, r * 1.35, r * 1.24],
          [z + 0.58, x + 0.1, y + 0.06, r * 1.4, r * 1.35],
          [z + 0.92, x + 0.16, y + 0.08, r, r],
        ],
        P.Steel,
      );
      p.ring(
        [x, y, z - 0.52],
        [
          [0.07, r],
          [0, r],
          [-0.05, 0.9 * r],
          [-0.05, 0.63 * r],
          [0, 0.6 * r],
        ],
        P.Edge,
        10,
      );
      p.ring(
        [x, y, z - 0.52],
        [
          [0, 0.7 * r],
          [-0.05, 0],
        ],
        P.Dial,
        10,
      );
      for (let j = 0; j < 3; j++) {
        const t = 0.42 + 0.079 * j;
        const at = a + (b - a) * t,
          rise = ay + (by - ay) * t + (ah + (bh - ah) * t) * 0.84;
        const u = (aw + (bw - aw) * t) * 0.916;
        p.plate([u, rise, at], [r * 1.4, 0.12, 0.169], P.Steel);
        p.plate([u, rise + 0.052, at], [r * 0.93, 0.05, 0.123], P.Well);
      }
      // Feed lines disappear under the forward lip of the canopy surround.
      for (const f of [0.42, 0.49]) {
        const u: Vec3 = [aw * f, ay + ah + 0.005, a + 0.09];
        const v: Vec3 = [bw * f, by + bh + 0.011, b - 0.17];
        p.pipe(u, v, 0.031 * scale, P.Stripe);
      }
      p.pipe([x, y - 0.05, z - 0.46], [x, y - 0.05, z - 0.92], 0.022, P.Steel);
      p.pipe([x, y - 0.05, z - 0.92], [x, y - 0.05, z - 1.06], 0.012, P.Edge);
    }
    if (heavy) {
      // Paired ordnance cassettes below each inner wing.
      for (const x of [2.73, 3.65]) {
        p.loft(
          [
            [-5.5, x, -1, 0.34, 0.38],
            [-4.8, x, -1, 0.49, 0.67],
            [3, x, -1, 0.49, 0.74],
            [4, x, -1, 0.32, 0.48],
          ],
          P.Steel,
        );
        p.plate([x, -1, -5.55], [0.62, 0.66, 0.18], P.Well);
        if (!low) for (let j = 0; j < 7; j++) p.plate([x, -1.68, j - 4], [0.79, 0.14, 0.8], P.Edge);
      }
    }

    const [x, y, z, r] = pod;
    const start = z - (heavy ? 9.8 : team && light ? 5.9 : 5.3);
    p.loft(
      [
        [start, x, y, r * 0.68, r * 0.65],
        [start + r, x, y, r * 1.04, r * 1.09],
        [z - 1.2 * r, x, y, r * 1.15, r * 1.15],
        [z - 0.5 * r, x, y, r * 0.94, r * 0.94],
      ],
      P.Ceramic,
      'z',
      bevel,
    );
    p.plate([x, y, start], [1.19 * r, 1.07 * r, 0.07], P.Well);
    p.plate([x, y, start - 0.05], [0.85 * r, 0.055 * r, 0.05], P.Lamp);
    if (!low) {
      for (let j = 0; j < 5; j++)
        p.plate([x + (0.22 * j - 0.44) * r, y, start - 0.06], [0.06 * r, 0.95 * r, 0.19 * r], P.Steel);
      // Service trench, manifold and quench lines around each nacelle.
      p.plate([x + r * 0.69, y + r * 0.87, z - r * 2.56], [r * 0.57, r * 0.21, r * 2.45], P.Well);
      for (let j = 0; j < 3; j++) {
        const a = x + r * (0.48 + 0.15 * j);
        p.pipe([a, y + r, z - 3.58 * r], [a, y + r * 1.07, z - 1.64 * r], 0.052 * r, j === 1 ? P.Bronze : P.Steel);
        p.pipe([a, y + r * 1.07, z - 1.64 * r], [a, y + 0.72 * r, z - r], 0.052 * r, P.Edge);
      }
      for (let j = 0; j < 3; j++)
        p.plate([x + r * 0.69, y + r * 1.06, z - r * (3.4 - 0.66 * j)], [r * 0.55, r * 0.09, r * 0.085], P.Steel);
      p.plate([x, y - r * 1.04, z - r * 2.45], [r * 1.05, r * 0.21, r * 2.79], P.Stripe);
      for (let j = 0; j < 2; j++)
        p.plate([x + (j - 0.5) * 0.51 * r, y - r * 1.13, z - r * 2.43], [r * 0.474, r * 0.1, r * 2.59], P.Hull);
    }
    if (!low) {
      for (let i = 0; i < 6; i++)
        p.plate(
          [x, y + r * (1.09 + 0.009 * i), start + r * (1.2 + 0.31 * i)],
          [1.04 * r, 0.091 * r, 0.18 * r],
          P.Steel,
        );
      // Radiator leaves rise out of a dark bed under boost.
      p.plate([x, y + r, z - 1.7 * r], [1.15 * r, 0.32 * r, 1.83 * r], P.Stripe);
      for (let i = 0; i < 3; i++) {
        p.flap = 0.48 + i * 0.28;
        p.plate(
          [x, y + 1.16 * r, z - (2.31 - 0.51 * i) * r],
          [1.06 * r, 0.115 * r, 0.44 * r],
          i === 0 ? P.Trim : P.Steel,
        );
      }
      p.flap = 0;
      ports.push([side * x, y + 1.27 * r, z - 1.72 * r, r * 0.45, true]);
      for (const sign of [-1, 1]) {
        // Interlocking blast shutters wrap the drive bell.
        for (let j = 0; j < 5; j++) {
          const t = ((j + 0.5) * Math.PI) / 5;
          const u = sign * Math.sin(t),
            v = Math.cos(t);
          const xy: Vec3 = [x + u * r * 0.94, y + v * r * 0.94, z - r * 0.79];
          p.pipe(xy, [x + u * r * 1.06, y + v * r * 1.06, z - r * 0.38], r * 0.105, P.Steel);
          p.pipe(
            [x + u * r * 1.06, y + v * r * 1.06, z - r * 0.38],
            [x + u * r * 0.93, y + v * r * 0.93, z - r * 0.1],
            r * 0.092,
            P.Bronze,
          );
        }
      }
      // Canted vertical stabilisers, shorter on the fast courier.
      const height = light ? 1.3 : team ? 2.73 : 2;
      p.loft(
        [
          [x + 0.48 * r, z - 2.74 * r, y + 0.82 * r, 1.85 * r, 0.19 * r],
          [x + r, z - r, y + height * r, 0.91 * r, 0.115 * r],
          [x + 1.16 * r, z - 0.49 * r, y + (height + 0.32) * r, 0.74 * r, 0.064 * r],
        ],
        P.Hull,
        'x',
      );
      p.loft(
        [
          [x + 0.93 * r, z - 1.16 * r, y + (height - 0.17) * r, 0.976 * r, 0.138 * r],
          [x + 0.99 * r, z - r, y + (height - 0.026) * r, 0.96 * r, 0.13 * r],
        ],
        P.Trim,
        'x',
      );
      p.plate([x + 1.16 * r, y + (height + 0.32) * r, z - 0.12 * r], [0.11 * r, 0.15 * r, 0.36 * r], P.Beacon);
    }
    ports.push([side * x, y, z, r]);
  }
  p.mirror = 1;
  if (!light || team) ports.push([0, 0, tail + bodyWidth * 0.5, bodyHeight * 0.95]);
  for (const [x, y, z, r, vent] of ports) {
    if (vent) continue;
    const center: Vec3 = [x, y, z];
    const n = low ? 8 : team ? 10 : 20;
    p.ring(
      center,
      [
        [-r, r],
        [-0.34 * r, r],
        [0, 0.86 * r],
        [0, 0.73 * r],
        [-0.55 * r, 0.59 * r],
      ],
      P.Steel,
      n,
    );
    p.ring(
      center,
      [
        [-0.52 * r, 0.64 * r],
        [-0.49 * r, 0],
      ],
      P.Drive,
      n,
    );
    if (!low) {
      p.ring(
        center,
        [
          [-0.247 * r, 0.614 * r],
          [-0.189 * r, 0.627 * r],
          [-0.126 * r, 0.616 * r],
        ],
        P.Drive,
        n,
      );
      p.ring(
        center,
        [
          [-0.49 * r, 1.015 * r],
          [-0.36 * r, 1.015 * r],
        ],
        P.Trim,
        n,
      );
      p.ring(
        center,
        [
          [-0.25 * r, 0.43 * r],
          [-0.03 * r, 0.35 * r],
          [-0.03 * r, 0.26 * r],
        ],
        P.Well,
        n,
      );
      p.ring(
        center,
        [
          [-0.08 * r, 0.28 * r],
          [-0.04 * r, 0],
        ],
        P.Core,
        n,
      );
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n;
        const dx = Math.cos(a),
          dy = Math.sin(a);
        p.pipe(
          [x + 0.98 * r * dx, y + 0.98 * r * dy, z - 0.33 * r],
          [x + 0.86 * r * dx, y + 0.86 * r * dy, z + 0.02 * r],
          0.061 * r,
          P.Edge,
          5,
        );
        p.pipe(
          [x + 0.45 * r * dx, y + 0.45 * r * dy, z - 0.37 * r],
          [x + 0.72 * r * Math.cos(a + 0.16), y + 0.72 * r * Math.sin(a + 0.16), z - 0.061 * r],
          0.044 * r,
          P.Bronze,
          4,
        );
      }
    }
  }
  const geometry = p.geometry().scale(1, 1, stretch).translate(0, 0, shift);
  for (const port of ports) port[2] = port[2] * stretch + shift;
  return { geometry, glass: low ? null : glass.geometry().scale(1, 1, stretch).translate(0, 0, shift), ports, muzzles };
}

export type Airframe = ReturnType<typeof fighter>;
