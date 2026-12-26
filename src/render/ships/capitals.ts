import { InstancedMesh, Matrix4, type Material } from 'three';
import type { HardpointKind, HardpointState, Team, Vec3 } from '../../shared/types';
import { P, Parts, type Row } from './parts';

// Gallery mirror of CAPITAL_HARDPOINTS. In game the caller supplies actual IDs
// and local positions. No dependency on the sim module or a particular ID range.
const layout: [HardpointKind, Vec3][] = [
  ['shieldgen', [-180, 14, 210]],
  ['shieldgen', [180, 14, 210]],
  ['shieldgen', [0, -74, 150]],
  ['turret', [0, 53, -230]],
  ['turret', [0, -53, -230]],
  ['turret', [-72, 77, -40]],
  ['turret', [72, 77, -40]],
  ['turret', [-72, -77, -40]],
  ['turret', [72, -77, -40]],
  ['turret', [-68, 67, 290]],
  ['turret', [68, 67, 290]],
  ['engine', [-62, 0, 392]],
  ['engine', [0, 0, 392]],
  ['engine', [62, 0, 392]],
  ['bridge', [0, 172, 130]],
];
export const previewMounts: HardpointState[] = layout.map(([kind, localPos], i) => ({
  kind,
  localPos,
  id: i + 101,
  hp: 1,
  hpMax: 1,
  alive: true,
}));

export function capital(team: Team) {
  const p = new Parts();
  const bevel = team ? 0.44 : 0.2;
  // A broken-backed cargo keel for Umbra, a long plated beak for Helios.
  const prow: Row[] = team
    ? [
        [-400, 0, -6, 24, 19],
        [-371, 0, -4, 34, 24],
        [-274, 0, -4, 29, 24],
        [-249, 0, 0, 54, 34],
      ]
    : [
        [-400, 0, -12, 7, 7],
        [-381, 0, -9, 21, 15],
        [-322, 0, -5, 32, 23],
        [-266, 0, -4, 34, 24],
        [-232, 0, 0, 56, 34],
      ];
  p.loft(prow, P.Hull, 'z', bevel);
  p.loft(
    [
      [-270, 0, 0, 48, 29],
      [-251, 0, 0, 60, 41],
      [-140, 0, 0, 70, 48],
      [-135, 0, 0, 69, 45],
    ],
    P.Steel,
  );
  p.loft(
    [
      [55, 0, 0, 88, 56],
      [85, 0, 0, 94, 61],
      [306, 0, 0, 94, 61],
      [330, 0, 0, 88, 54],
    ],
    P.Steel,
  );
  for (const side of [-1, 1]) {
    p.mirror = side;
    p.loft(
      prow.map(([z, , y, w, h]) => [z, w * 0.55, y, w * 0.12, h * 1.02]),
      P.Trim,
    );
    p.loft(
      prow.map(([z, , y, w, h]) => [z, w * 0.92, y, w * 0.13, h * 0.53]),
      P.Well,
    );
    // Forward rangefinder and exposed lengths of the structural girder.
    for (let i = 0; i < 6; i++) {
      const z = -362 + 14 * i;
      const x = (team ? 32 : 25) + (team ? -1 : 1) * i * 1.25;
      p.plate([x, -4, z], [4, 17, 10], i % 3 ? P.Steel : P.Edge);
      p.plate([x + 2, -3, z], [0.8, 2, 7], P.Well);
    }
    p.pipe([16, 8, -366], [19, 9, -297], 1.5, P.Bronze);
    p.pipe([13, 9, -364], [16, 10, -297], 1.4, P.Steel);
    // Lower the parking aprons below the launch deck. Ship roofs, gantries
    // and railings stay out of the clear opening in the middle.
    if (side > 0)
      p.loft(
        [
          [-110, 0, -51.15, 100, 14.85],
          [30, 0, -51.15, 100, 14.85],
        ],
        P.Steel,
        'z',
        0.006,
      );
    for (const [z, sign] of [
      [-130, 1],
      [50, -1],
    ] as const) {
      const wall = z - 5 * sign;
      for (const y of [-17, 15, 31]) {
        p.plate([50, y, wall + sign * 2], [100, 1.2, 4], P.Edge);
        p.pipe([0, y + 1, wall + sign * 3.7], [99, y + 1, wall + sign * 3.7], 0.14, P.Trim);
        p.plate([50, y - 0.75, wall + sign * 4], [95, 0.38, 0.3], P.Lamp);
        for (let j = 0; j < 10; j++) p.plate([5 + 10 * j, y + 0.75, wall + sign * 3.7], [0.18, 1.3, 0.18], P.Steel);
      }
      for (const x of [13, 42, 71, 94]) {
        p.plate([x, 0, wall + sign * 1.1], [2.3, 71, 2.2], P.Steel);
        p.plate([x - 5, -34.9, wall + sign * 0.5], [1.45, 2.2, 0.88], P.Edge);
        p.plate([x - 5, -33.6, z + sign], [1.8, 0.33, 0.34], P.Lamp);
        p.pipe([x, 22, wall + sign * 2], [x, 35, wall + sign * 4], 1, P.Edge);
      }
      p.plate([50, -53.5, z + sign * 10], [100, 25, 20], P.Steel);
      for (const x of [24, 56, 82]) {
        const at = z + sign * 10;
        p.plate([x, -40.89, at], [19, 0.17, 16], P.Trim);
        p.plate([x, -40.77, at], [18, 0.16, 15], P.Steel);
        p.loft(
          [
            [at - 6, x, -39.1, 0.4, 0.38],
            [at, x, -39, 1.3, 1.15],
            [at + 5, x, -39, 1.1, 0.95],
          ],
          P.Hull,
        );
        p.loft(
          [
            [x - 6, at + 3, -39, 0.85, 0.18],
            [x, at, -39, 3, 0.45],
            [x + 6, at + 3, -39, 0.85, 0.18],
          ],
          P.Ceramic,
          'x',
        );
        p.plate([x, -37.97, at - 1], [1.36, 0.84, 3], P.Glass);
        p.plate([x, -40.2, at], [4, 1.6, 2], P.Stripe);
      }
    }
    for (const z of [-97, -65, -15, 17]) {
      p.plate([50, -36.3, z], [99, 0.18, 1.8], P.Trim);
      for (let i = 0; i < 6; i++) p.plate([10 + i * 16, -36.2, z + 3], [8, 0.16, 0.88], P.Ceramic);
    }
    for (const sign of [-1, 1]) {
      // Both lips stay outside the clear X passage (Y +/-36, Z -130..50).
      if (sign > 0 && side > 0)
        p.loft(
          [
            [-130, 0, 51.15, 100, 14.85],
            [50, 0, 51.15, 100, 14.85],
          ],
          P.Steel,
          'z',
          0.006,
        );
      // Split the prow-facing lip into a recessed gallery with cheek shields.
      p.plate([48, sign * 56, -130], [93, 17, 1.7], P.Well);
      for (let j = 0; j < 5; j++) {
        const x = 9 + j * 18;
        p.loft(
          [
            [-131, x, sign * 65, 6, 4],
            [-128, x, sign * 65, 8, 6],
            [-116, x, sign * 66, 8, 5],
          ],
          j % 2 ? P.Edge : P.Hull,
        );
        p.plate([x, sign * 48, -131], [11, 2, 1.8], P.Steel);
        p.plate([x, sign * 49, -132], [5, 0.55, 0.65], P.Lamp);
      }
      p.plate([50, sign * 64, -40], [99, 14, 179], P.Hull);
      p.plate([99, sign * 48, -40], [3, 4, 178], P.Trim);
      for (let i = 0; i < 6; i++) {
        const z = -128 + i * 30;
        p.loft(
          [
            [z, 92, sign * 60, 7, 6],
            [z + 6, 91, sign * 60, 9, 11],
            [z + 28, 91, sign * 60, 9, 10],
          ],
          P.Hull,
        );
        p.plate([99.9, sign * 64, z + 16], [1.4, 3, 20], P.Stripe);
      }
      p.plate([99, sign * 39, -40], [4, 1.38, 179], P.Lamp);
      for (let j = 0; j < 9; j++) {
        const z = -120 + 20 * j;
        p.plate([99.6, sign * 57, z], [2, 5, 17], P.Well);
        p.plate([100.7, sign * 57, z], [1, 2, 10], P.Lamp);
        // Recessed runway strips and docking guidance.
        if (sign < 0 && (j === 0 || j === 8)) continue;
        p.plate([50, sign * 36.32, z], [99, 0.12, 1.5], P.Well);
        for (const x of [14, 44, 74]) p.plate([x, sign * 36.21, z], [16, 0.2, 0.72], P.Lamp);
      }
      for (const z of [-135, 55]) {
        for (const x of [10, 32, 54, 76]) {
          if (sign > 0) p.plate([x, 0, z], [16, 70, 0.2], P.Well);
          p.plate([x, sign * 24, z], [15, 1, 0.3], P.Lamp);
        }
      }
      // Interlocked fore and aft armour courses. A window deck is exposed
      // between the upper and lower courses on each flank.
      for (const [start, end, w, h, count] of [
        [-269, -135, 72, 48, 3],
        [55, 328, 95, 62, 5],
      ] as const) {
        if (sign > 0) {
          p.plate([w - 5, 0, (start + end) / 2], [9, 24, end - start], P.Well);
          p.pipe([w, 1, start], [w, 1, end], 1, P.Steel);
          p.pipe([w, -1, start], [w, -1, end], 0.49, P.Bronze);
          for (let j = 0; j < 2 * count; j++) {
            const z = start + 6 + (j * (end - start)) / (count * 2);
            p.loft(
              [
                [z, w - 1, 0, 1.2, 15],
                [z + 3, w - 1, 0, 2, 16],
                [z + 7, w - 1, 0, 2, 14],
              ],
              P.Edge,
            );
            p.plate([w + 1, 4, z + 4], [0.9, 5, 2.5], P.Steel);
          }
        }
        for (let j = 0; j < count; j++) {
          const a = start + (j * (end - start)) / count;
          const b = a + (end - start) / count - 1.4;
          const inner = j === 0 && start < 0 ? 0.66 : 0.94;
          const outer = j === count - 1 && start > 0 ? 0.87 : 1;
          const y = sign * h * 0.55;
          p.loft(
            [
              [a, 0.51 * w, y, 0.48 * w * inner, h * 0.39],
              [a + (team ? 14 : 5), 0.51 * w, y, 0.49 * w, h * 0.45],
              [b - 4, 0.51 * w, y, 0.49 * w * outer, h * 0.45],
              [b, 0.51 * w, y, 0.47 * w * outer, h * 0.41],
            ],
            j % 3 === 1 ? P.Ceramic : P.Hull,
            'z',
            bevel,
          );
          p.plate([w * 0.31, sign * (h - 0.32), (a + b) / 2], [team ? 3 : 2, 1.35, b - a - 1], P.Trim);
          p.plate([w * 0.47, sign * (h - 0.32), (a + b) / 2], [w * 0.12, 1.14, b - a - 3], P.Stripe);
          // Staggered cheek plates bridge the horizontal gun deck.
          const t = b - a;
          p.loft(
            [
              [a + 4, w - 6, sign * h * 0.53, 4, 5],
              [a + 9, w - 6, sign * h * 0.53, 6.4, 10],
              [b - 5, w - 6, sign * h * 0.55, 6.4, team ? 8 : 11],
              [b - 2, w - 6, sign * h * 0.58, 5, 6],
            ],
            j % 2 ? P.Hull : P.Ceramic,
          );
          p.plate([w + 0.52, sign * h * 0.6, a + t * 0.53], [1.4, 4, t * 0.51], P.Stripe);
          for (let k = 0; k < 4; k++) {
            p.plate([w + 1.28, sign * h * 0.6, a + t * (0.35 + 0.11 * k)], [0.46, 3, t * 0.046], P.Edge);
          }
          p.loft(
            [
              [a + 5, w * 0.71, sign * h * 0.92, 7, 2],
              [a + 12, w * 0.68, sign * h * 0.95, 12, 4],
              [b - 5, w * 0.66, sign * h * 0.95, 11, 4],
            ],
            j % 2 ? P.Edge : P.Hull,
          );
          p.plate([w - 0.4, sign * h * 0.39, (a + b) * 0.5], [1.5, 2, b - a - 10], P.Trim);
        }
      }
      p.loft(
        [
          [-127, 48, sign * 68, 45, 3.8],
          [-90, 48, sign * 68, 46, 4],
          [23, 48, sign * 68, team ? 28 : 44, 4],
          [47, 48, sign * 68, 24, 4],
        ],
        P.Ceramic,
      );
      p.plate([23, sign * 71.6, -40], [3, 1, 174], P.Trim);
      for (const z of [-123, -85, -47, -9]) {
        p.loft(
          [
            [z, 69, sign * 70, 17, 1.6],
            [z + 7, 69, sign * 70, 21, 2.8],
            [z + 36, 65, sign * 70, 19, 2.7],
          ],
          P.Hull,
        );
        p.plate([83, sign * 72, z + 14], [1.6, 1.8, 18], P.Edge);
      }
    }

    const fin: Row[] = team
      ? [
          [90, 213, -8, 79, 10],
          [137, 222, -8, 69, 9],
          [188, 203, -8, 78, 9],
          [208, 181, -8, 52, 6],
        ]
      : [
          [90, 205, -8, 79, 10],
          [148, 211, -8, 66, 9],
          [187, 226, -8, 63, 9],
          [208, 244, -8, 46, 5],
        ];
    p.loft(fin, P.Hull, 'x', 0.19);
    p.loft(
      fin.map(([x, z, y, w, h]) => [x, z - w * 0.66, y, w * 0.17, h * 1.02]),
      P.Trim,
      'x',
    );
    p.loft(
      fin.map(([x, z, y, w, h]) => [x, z + w * 0.72, y, w * 0.21, h * 1.03]),
      P.Stripe,
      'x',
    );
    for (let i = 0; i < 3; i++) {
      p.plate([112 + 11 * i, 1, 214], [9, 6, 77 - i * 9], P.Stripe);
      for (let j = 0; j < 7; j++) p.plate([112 + 11 * i, 4, 190 + j * 8], [8, 2.8, 5], j === 0 ? P.Trim : P.Edge);
    }
    p.plate([180, -5, 210], [53, 13, 54], P.Steel);
    p.plate([206, -6, 220], [4, 3, 15], P.Lamp);

    // Narrow command island with armoured pilasters and a cantilevered crown.
    const column: Row[] = team
      ? [
          [132, 11, 132, 8, 21],
          [149, 13, 113, 11, 44],
          [189, 11, 108, 11, 47],
          [208, 12, 88, 9, 26],
        ]
      : [
          [132, 9, 92, 9, 29],
          [148, 10, 110, 10, 46],
          [184, 11, 112, 10, 44],
          [208, 10, 129, 8, 27],
        ];
    p.loft(column, P.Ceramic, 'z', bevel);
    p.loft(
      [
        [132, 5, 104, 5, 40],
        [159, 7, 108, 7, 47],
        [200, 6, 115, 6, 36],
      ],
      P.Well,
    );
    if (team) {
      p.loft(
        [
          [133, 34, 169, 17, 13],
          [153, 39, 170, 13, 14],
          [184, 24, 168, 10, 10],
        ],
        P.Stripe,
      );
      p.pipe([49, 160, 143], [32, 160, 179], 1.6, P.Trim);
      p.loft(
        [
          [138, 19, 100, 4, 30],
          [154, 21, 114, 4, 37],
          [184, 17, 137, 5, 16],
        ],
        P.Steel,
      );
    } else {
      p.loft(
        [
          [137, 16, 168, 9, 9],
          [147, 26, 168, 21, 11],
          [170, 33, 168, 18, 12],
          [183, 41, 167, 10, 9],
        ],
        P.Edge,
      );
      p.pipe([13, 67, 133], [13, 153, 180], 3, P.Trim);
    }
    p.plate([20, 110, 166], [6, 82, 26], P.Stripe);
    p.plate([23, 110, 167], [1.3, 77, 3], P.Trim);
    p.loft(
      [
        [136, 24, 170, 17, 9],
        [144, 25, 170, 27, 14],
        [176, 25, 170, 27, 14],
        [184, 21, 170, 20, 11],
      ],
      P.Hull,
    );
    p.plate([25, 170, 159], [54, 8, 44], P.Well);
    for (let i = 0; i < 5; i++) {
      p.plate([51.5, 170, 141 + 8 * i], [2.4, 10, 1.3], P.Steel);
      p.plate([51.9, 175, 141 + 8 * i], [2.8, 2, 6], P.Hull);
      p.plate([51.68, 166, 141 + 8 * i], [2.3, 1, 5], P.Lamp);
    }
    p.plate([25, 175, 158], [53, 1.8, 45], P.Trim);
    for (let j = 0; j < 5; j++) {
      p.plate([19, 78 + j * 15, 147], [7, 4, 21], P.Edge);
      p.plate([41, 63, 96 + j * 10], [9, 5 + j * 2, 5], P.Steel);
    }
    // Trussed aerials, observation galleries and dish feeds.
    p.loft(
      [
        [137, 16, 87, 6, 22],
        [160, 17, 91, 8, 29],
        [199, 13, 84, 9, 22],
      ],
      P.Steel,
    );
    for (let i = 0; i < 4; i++) {
      const y = 76 + i * 21;
      p.pipe([22, y, 148], [24, y + 19, 187], 1.6, P.Steel);
      p.pipe([22, y, 187], [24, y + 19, 148], 1.2, P.Edge);
      p.plate([21, y, 168], [8, 3, 53], P.Hull);
      p.plate([24, y + 2, 166], [1, 1, 42], P.Well);
      p.plate([12, y, 135], [15, 7, 8], P.Hull);
      p.plate([12, y + 1, 131], [12, 2.2, 1], P.Well);
    }
    for (const z of [144, 196]) {
      p.pipe([24, 64, z], [24, 155, z], 1.57, P.Steel);
      p.pipe([22, 64, z + 4], [22, 154, z + 4], 0.77, P.Bronze);
    }
    for (const x of [10, 26, 42]) {
      p.plate([x, 178, 148], [13, 6, 17], P.Edge);
      p.plate([x, 181, 148], [10, 3, 12], P.Steel);
      p.plate([x, 165, 136], [12, 3, 4], P.Well);
      p.plate([x, 163, 134], [7, 0.64, 0.78], P.Lamp);
    }
    p.plate([47, 183, 152], [2, 4, 3], P.Beacon);
    for (const x of [7, 15]) {
      p.pipe([x, 70, 194], [x, 180, 194], 1.6, P.Steel);
      p.pipe([x, 110, 194], [x, 184, 194], 0.62, P.Edge);
      p.pipe([x, 149, 184], [x, 168, 194], 1, P.Edge);
      for (let i = 0; i < 5; i++) p.plate([x, 150 + 6 * i, 194], [6, 1, 2], P.Edge);
    }
    p.ring(
      [27, 145, 141],
      [
        [-3, 6],
        [1, 7],
        [5, 2],
        [5, 0],
      ],
      P.Steel,
    );
    p.ring(
      [27, 145, 141],
      [
        [2, 0],
        [-3, 6],
      ],
      P.Edge,
    );
    p.pipe([27, 145, 141], [27, 145, 134], 0.49, P.Trim);
  }
  p.mirror = 1;
  for (const x of [-62, 0, 62]) {
    p.ring(
      [x, 0, 325],
      [
        [0, 29],
        [48, 30],
        [63, 27],
        [63, 0],
      ],
      P.Well,
      24,
    );
    for (let j = 0; j < 5; j++)
      p.ring(
        [x, 0, 331 + j * 10],
        [
          [0, 29],
          [2, 30],
          [8, 30],
          [9, 29],
        ],
        j === 3 ? P.Trim : P.Steel,
        24,
      );
  }
  return p;
}

// Repeated heat exchangers, conduit runs and service lockers in a single draw.
export function equipment(material: Material) {
  const module = new Parts();
  module.plate([0, 0, 0], [7, 2, 12], P.Well);
  module.plate([-1, 1, -1], [4, 2.8, 8], P.Steel);
  module.plate([2, 1, 1], [1, 2, 9], P.Edge);
  for (let i = 0; i < 3; i++) module.plate([-1, 2.4, -3 + i * 2], [3, 0.6, 1], P.Edge);
  const matrices: Matrix4[] = [];
  for (const side of [-1, 1])
    for (const sign of [-1, 1]) {
      for (const [x, y, z, n] of [
        [34, 48, -259, 10],
        [45, 62, 62, 21],
        [46, 72, -122, 13],
        [9, 62, 65, 19],
      ] as const) {
        for (let i = 0; i < n; i++) {
          const h = 1 + ((i * 7) % 5) * 0.3;
          matrices.push(new Matrix4().makeScale(1, sign * h, sign).setPosition(side * x, sign * y, z + i * 13));
        }
      }
    }
  const mesh = new InstancedMesh(module.geometry(), material, matrices.length);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  return mesh;
}

export function mount(kind: HardpointKind, team: Team) {
  const p = new Parts();
  if (kind === 'engine') {
    const n = team ? 12 : 32;
    p.ring(
      [0, 0, 0],
      [
        [-9, 29],
        [7, 30],
        [19, 26],
        [19, 22],
        [1, 18],
      ],
      P.Steel,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [0, 20],
        [1, 0],
      ],
      P.Drive,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [1, 13],
        [15, 9],
        [15, 7],
      ],
      P.Well,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [14, 8],
        [14, 0],
      ],
      P.Core,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [16, 27.3],
        [18, 26.8],
      ],
      P.Trim,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [19, 25],
        [28, 21],
        [30, 20],
        [30, 19],
        [26, 19],
        [19, 22],
      ],
      P.Steel,
      n,
    );
    p.ring(
      [0, 0, 0],
      [
        [26, 19],
        [25, 18.8],
        [24, 18.8],
      ],
      P.Drive,
      n,
    );
    for (const y of [-1, 1]) {
      p.flap = y * 0.32;
      p.plate([0, 26 * y, 14], [11, 2.4, 12], P.Edge);
      p.flap = 0;
    }
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      p.pipe([Math.cos(a) * 26, Math.sin(a) * 26, 13], [Math.cos(a) * 21, Math.sin(a) * 21, 30], 1.15, P.Steel);
      p.pipe(
        [Math.cos(a) * 22, Math.sin(a) * 22, 17],
        [Math.cos(a + 0.2) * 12, Math.sin(a + 0.2) * 12, 6],
        0.88,
        P.Bronze,
      );
      p.plate([Math.cos(a) * 28, Math.sin(a) * 28, 9], [3, 3, 15], P.Edge);
    }
  } else if (kind === 'bridge') {
    p.loft(
      [
        [-15, 0, 0, 9, 5],
        [-8, 0, 0, 16, 10],
        [10, 0, 0, 16, 11],
      ],
      P.Ceramic,
    );
    p.plate([0, 1, -10], [28, 6, 11], P.Well);
    for (let i = -4; i <= 4; i++) p.plate([3 * i, 1, -15.6], [2, 2, 1], P.Lamp);
  } else if (kind === 'shieldgen') {
    p.plate([0, -9, 0], [36, 13, 34], P.Steel);
    for (const x of [-10, 0, 10]) {
      p.ring(
        [0, 0, x],
        [
          [-4, 16],
          [-3, 21],
          [3, 21],
          [4, 16],
          [4, 13],
          [-4, 13],
          [-4, 16],
        ],
        x === 0 ? P.Trim : P.Steel,
        team ? 8 : 24,
      );
      p.ring(
        [0, 0, x],
        [
          [-4, 12],
          [4, 12],
          [4, 0],
        ],
        P.Shield,
      );
    }
    p.ring(
      [0, 0, -14],
      [
        [1, 12],
        [-1, 12],
        [-1, 0],
      ],
      P.Shield,
    );
    for (const x of [-14, 14]) {
      p.plate([x, -6, 1], [9, 18, 28], P.Hull);
      p.pipe([x, -6, -12], [x, 11, 0], 1.8, P.Steel);
      p.pipe([x, 11, 0], [x, -6, 12], 1.8, P.Steel);
    }
    p.plate([0, 19, 0], [10, 4, 25], P.Steel);
    p.loft(
      [
        [-10, 0, 20, 3, 1],
        [0, 0, 22, 4, 3],
        [10, 0, 20, 3, 1],
      ],
      P.Edge,
    );
  } else {
    p.plate([0, -4, 0], [15, 6, 15], P.Steel);
    p.loft(
      [
        [-6, 0, 1, 6, 3],
        [1, 0, 1, 8, 6],
        [7, 0, 1, 5, 4],
      ],
      P.Ceramic,
    );
    for (const x of [-3, 3]) {
      p.plate([x, 3, -5], [3, 3, 7], P.Well);
      p.ring(
        [x, 3, -11],
        [
          [4, 1.28],
          [0, 1.28],
          [0, 0.73],
          [2, 0.73],
          [2, 0],
        ],
        P.Steel,
        8,
      );
      p.plate([x, 7, 1], [3, 1, 6], P.Steel);
      p.ring(
        [x, 3, -10],
        [
          [1, 1.34],
          [0, 1.34],
        ],
        P.Trim,
        8,
      );
    }
  }
  return p;
}
