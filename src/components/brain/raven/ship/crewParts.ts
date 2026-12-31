/**
 * crewParts — the crew as people you can walk up to, after their portraits:
 * Captain Otto's red robe and white beard, Roger in bronze, Mike's dark
 * scales with fire between them, Robert and his orb, Lord Edworthy's high
 * collar, Dan in purple under his mask, and Bob, who is a green cat. Simple
 * shapes, standing at the origin on y = 0 and facing +z.
 */
import * as THREE from 'three';
import type { AboardCrewId } from '@/lib/raven/ship/shipLayout';
import { ball, box, tube, type Part, type V3 } from './bake';

const SKIN = '#c98f68';

interface Look { coat: string; trim: string; legs: string; skin: string; robe?: boolean; hands?: string }

/** A standing figure about 1.75 m tall: legs or a robe, coat, arms and head. */
function figure({ coat, trim, legs, skin, robe, hands = skin }: Look): Part[] {
  const parts: Part[] = robe
    ? [tube(0.21, 0.36, 0.95, coat, [0, 0.475, 0]), tube(0.365, 0.37, 0.05, trim, [0, 0.03, 0])]
    : [-1, 1].flatMap((s) => [
      tube(0.085, 0.07, 0.82, legs, [s * 0.11, 0.47, 0]),
      box([0.13, 0.1, 0.28], '#1c1512', [s * 0.11, 0.05, 0.04]),
    ]);
  parts.push(
    tube(0.235, 0.2, 0.58, coat, [0, 1.16, 0]),
    tube(0.215, 0.215, 0.06, trim, [0, 0.9, 0]),
    ball(0.235, coat, [0, 1.42, 0], [1, 0.45, 0.8]),
    tube(0.06, 0.07, 0.12, skin, [0, 1.5, 0]),
    ball(0.125, skin, [0, 1.63, 0], [0.92, 1.15, 1]),
  );
  for (const s of [-1, 1]) {
    parts.push(
      tube(0.075, 0.06, 0.38, coat, [s * 0.27, 1.24, 0.02], [-0.1, 0, s * 0.2]),
      tube(0.06, 0.05, 0.32, coat, [s * 0.285, 0.99, 0.14], [-0.95, 0, s * -0.25]),
      ball(0.055, hands, [s * 0.24, 0.9, 0.28]),
      ball(0.017, '#241710', [s * 0.045, 1.655, 0.118]),
    );
  }
  return parts;
}

/** A flat cut-out `deep` metres thick, its back at `at`. */
const cutout = (shape: THREE.Shape, deep: number, colour: string, at: V3, turn?: V3): Part => ({
  shape: new THREE.ExtrudeGeometry(shape, { depth: deep, bevelEnabled: false, curveSegments: 8 }), colour, at, turn,
});

const BONE = '#efe8da';
const INK = '#1c1620';

/** Dan's mask, after his portrait: a wide streaked crest, a black heart, dotted bug eyes and a long banded nose. */
function shamanMask(): Part[] {
  const out = (angle: number, r: number) => [Math.sin(angle) * r, Math.cos(angle) * r] as const;
  // The crest is a fan about the brow, scalloped along its top edge
  const crest = new THREE.Shape();
  crest.moveTo(...out(-1.05, 0.05));
  for (let i = 0; i <= 36; i++) crest.lineTo(...out(-1.05 + (i / 36) * 2.1, 0.325 + 0.012 * Math.abs(Math.sin((i / 36) * Math.PI * 9))));
  crest.lineTo(...out(1.05, 0.05));
  // One dark streak: a flame, thin at the brow and ragged at the top
  const streak = (angle: number, from: number, to: number, wide: number) => {
    const s = new THREE.Shape();
    s.moveTo(...out(angle, from));
    s.lineTo(...out(angle - wide * 0.7, from + (to - from) * 0.55));
    s.lineTo(...out(angle - wide, to));
    s.lineTo(...out(angle, to - 0.035));
    s.lineTo(...out(angle + wide, to - 0.012));
    s.lineTo(...out(angle + wide * 0.8, from + (to - from) * 0.5));
    return s;
  };
  const face = new THREE.Shape();
  face.moveTo(-0.075, 0.12);
  face.quadraticCurveTo(-0.13, 0.03, -0.04, -0.1);
  face.lineTo(0.04, -0.1);
  face.quadraticCurveTo(0.13, 0.03, 0.075, 0.12);
  const heart = new THREE.Shape();
  heart.moveTo(0, -0.05);
  heart.bezierCurveTo(-0.075, 0, -0.06, 0.055, -0.03, 0.055);
  heart.bezierCurveTo(-0.01, 0.055, 0, 0.04, 0, 0.03);
  heart.bezierCurveTo(0, 0.04, 0.01, 0.055, 0.03, 0.055);
  heart.bezierCurveTo(0.06, 0.055, 0.075, 0, 0, -0.05);
  const lean = -0.12;
  return [
    cutout(crest, 0.025, BONE, [0, 1.65, 0.105], [lean, 0, 0]),
    ...[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((i) => cutout(streak(i * 0.225, i % 2 ? 0.15 : 0.11, i % 2 ? 0.32 : 0.295, 0.075), 0.006, INK, [0, 1.65, 0.128], [lean, 0, 0])),
    cutout(face, 0.05, BONE, [0, 1.63, 0.095]),
    cutout(heart, 0.012, INK, [0, 1.675, 0.142]),
    ...[-1, 1].flatMap((s) => [
      // Bug eyes, standing out to the sides, with pale dots in rows
      ball(0.05, INK, [s * 0.115, 1.6, 0.13], [1.25, 0.8, 0.7]),
      ...[-1, 0, 1].flatMap((row) => [-2, -1, 0, 1, 2].filter((c) => !row || Math.abs(c) < 2).map((c): Part => {
        const [x, y] = [c * 0.36, row * 0.5];
        return {
          shape: new THREE.SphereGeometry(0.0075, 6, 4), colour: BONE,
          at: [s * 0.115 + x * 0.0625, 1.6 + y * 0.04, 0.13 + Math.sqrt(1 - x * x - y * y) * 0.035],
        };
      })),
    ]),
    // The nose: pale at the bridge, then banded, tapering forward and down to a dark tip
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => tube(0.042 - i * 0.004, 0.038 - i * 0.004, 0.0315, i % 2 ? INK : BONE, [0, 1.6 - i * 0.026, 0.13 + i * 0.0175], [-0.592, 0, 0])),
    tube(0.01, 0.003, 0.04, INK, [0, 1.388, 0.2725], [-0.592, 0, 0]),
  ];
}

const BUILD: Record<AboardCrewId, () => Part[]> = {
  otto: () => [
    ...figure({ coat: '#8a2420', trim: '#d9a84a', legs: '#5a1a18', skin: SKIN, robe: true }),
    ball(0.145, '#e8e4da', [0, 1.68, -0.035], [1.02, 1.05, 0.95]),
    ball(0.13, '#efece4', [0, 1.5, 0.1], [0.85, 1.35, 0.55]),
    { ...tube(0.09, 0.015, 0.3, '#efece4', [0, 1.33, 0.14]) },
    ...[-1, 1].map((s) => tube(0.045, 0.03, 0.4, '#e8e4da', [s * 0.13, 1.5, -0.05])),
    ...[-1, 1].map((s) => box([0.055, 1.35, 0.03], '#d9a84a', [s * 0.07, 0.75, 0.275], [-0.09, 0, s * 0.03])),
  ],
  roger: () => [
    ...figure({ coat: '#8a5f34', trim: '#ffb347', legs: '#6a4726', skin: '#a8753f', hands: '#6a4726' }),
    ...[-1, 1].flatMap((s) => [
      ball(0.026, '#ffcf6a', [s * 0.047, 1.66, 0.115], undefined, 'glow'),
      ball(0.1, '#6a4726', [s * 0.27, 1.42, 0]),
      tube(0.035, 0.035, 0.05, '#6a4726', [s * 0.125, 1.63, 0], [0, 0, Math.PI / 2]),
    ]),
    box([0.1, 0.012, 0.01], '#ffb347', [0, 1.56, 0.118], undefined, 'glow'),
    box([0.14, 0.09, 0.02], '#ffb347', [0, 1.24, 0.235], undefined, 'glow'),
    ...[1.02, 1.1, 1.36].map((y) => tube(0.24, 0.24, 0.018, '#4a321c', [0, y, 0])),
  ],
  mike: () => [
    ...figure({ coat: '#2b2422', trim: '#ff7a24', legs: '#241d1b', skin: '#332a27' }),
    // A dragon's long face, horns and the fire showing between the scales
    tube(0.055, 0.1, 0.24, '#332a27', [0, 1.6, 0.17], [Math.PI / 2 - 0.1, 0, 0]),
    ...[-1, 1].flatMap((s) => [
      ball(0.026, '#ffa02e', [s * 0.07, 1.69, 0.1], undefined, 'glow'),
      tube(0.004, 0.035, 0.26, '#15100e', [s * 0.08, 1.79, -0.08], [-0.75, 0, s * -0.25]),
      box([0.02, 0.36, 0.02], '#ff7a24', [s * 0.09, 1.2, 0.215], [0, 0, s * 0.3], 'glow'),
    ]),
    box([0.03, 0.42, 0.02], '#ff9a2e', [0, 1.24, 0.225], undefined, 'glow'),
    ...[0, 1, 2, 3].map((i) => tube(0.004, 0.05, 0.13, '#15100e', [0, 1.55 - i * 0.17, -0.17 - i * 0.015], [-1.1, 0, 0])),
    tube(0.03, 0.09, 0.75, '#2b2422', [0, 0.55, -0.35], [0.8, 0, 0]),
  ],
  robert: () => [
    ...figure({ coat: '#2a4a8a', trim: '#d9a84a', legs: '#3a2c22', skin: SKIN }),
    tube(0.215, 0.33, 0.5, '#2a4a8a', [0, 0.68, -0.02]),
    tube(0.335, 0.335, 0.03, '#d9a84a', [0, 0.44, -0.02]),
    ...Array.from({ length: 9 }, (_, i) => ball(0.06, '#4a2c1a', [Math.cos(i * 0.7) * 0.1, 1.75 + (i % 3) * 0.02, Math.sin(i * 0.7) * 0.09 - 0.02])),
    ...[-1, 1].map((s): Part => ({ ...ball(0.036, '#d9a84a', [s * 0.047, 1.655, 0.125], [1, 1, 0.2]) })),
    ball(0.12, '#7fd0ff', [0, 1.02, 0.36], undefined, 'glow'),
    ball(0.07, '#e8fbff', [0.02, 1.05, 0.44], undefined, 'glow'),
  ],
  edworthy: () => [
    ...figure({ coat: '#26284f', trim: '#c9983f', legs: '#231c22', skin: SKIN }),
    tube(0.21, 0.31, 0.45, '#26284f', [0, 0.7, -0.03]),
    box([0.13, 0.42, 0.03], '#efe6d6', [0, 1.24, 0.225]),
    ...[-1, 1].map((s) => box([0.05, 0.24, 0.2], '#c9983f', [s * 0.14, 1.55, -0.03], [0, s * 0.3, s * -0.25])),
    ball(0.138, '#2c1a12', [0, 1.7, -0.03], [1, 0.95, 1]),
    ball(0.06, '#2c1a12', [0.05, 1.79, 0.06]),
  ],
  dan: () => [
    ...figure({ coat: '#6a2f8a', trim: '#3a1a4e', legs: '#2c1f2e', skin: INK, hands: SKIN }),
    // The jacket hangs open over a dark shirt
    box([0.13, 0.52, 0.03], '#241a26', [0, 1.19, 0.215], [0.06, 0, 0]),
    ...[-1, 1].map((s) => box([0.05, 0.36, 0.02], '#7d3ba0', [s * 0.075, 1.27, 0.23], [0.06, 0, s * -0.12])),
    ...shamanMask(),
    // Book.Fate rests in both hands: plum leather, pale pages and a gold clasp.
    box([0.42, 0.3, 0.045], '#38162e', [0, 0.91, 0.31]),
    box([0.39, 0.265, 0.05], '#eeddb7', [0, 0.91, 0.338]),
    box([0.42, 0.3, 0.025], '#38162e', [0, 0.91, 0.369]),
    box([0.026, 0.3, 0.07], '#c69a4d', [-0.195, 0.91, 0.344]),
    box([0.055, 0.055, 0.02], '#ecb95a', [0.17, 0.91, 0.39]),
  ],
  bob: () => {
    const fur = '#5fc23a';
    const dark = '#3f8f28';
    return [
      ball(0.2, fur, [0, 0.19, -0.05], [0.95, 0.95, 1.25]),
      ball(0.11, fur, [0, 0.24, 0.12], [1, 1.2, 0.8]),
      ball(0.135, fur, [0, 0.45, 0.14]),
      ball(0.06, '#9fe07a', [0, 0.41, 0.25], [1.15, 0.75, 0.7]),
      ball(0.016, '#e8879a', [0, 0.44, 0.292]),
      ...[-1, 1].flatMap((s) => [
        { ...tube(0.003, 0.05, 0.12, dark, [s * 0.075, 0.58, 0.12], [0, 0, s * -0.2]) },
        ball(0.027, '#ffe14a', [s * 0.052, 0.475, 0.255], undefined, 'glow'),
        ball(0.012, '#141a0c', [s * 0.053, 0.475, 0.278], [0.6, 1.5, 0.6]),
        tube(0.04, 0.045, 0.2, fur, [s * 0.075, 0.1, 0.17]),
        ball(0.05, dark, [s * 0.075, 0.03, 0.2], [1, 0.6, 1.3]),
      ]),
      ...Array.from({ length: 7 }, (_, i) => ball(0.055 - i * 0.003, i % 2 ? dark : fur, [Math.sin(i * 0.35) * 0.3, 0.08 + i * 0.035, -0.28 - Math.cos(i * 0.35) * 0.05])),
    ];
  },
};

export const crewParts = (id: AboardCrewId): Part[] => BUILD[id]();
/** Where a speech bubble hangs over each of them (m above their feet). */
export const headHeight = (id: AboardCrewId): number => (id === 'bob' ? 0.85 : 2.1);
