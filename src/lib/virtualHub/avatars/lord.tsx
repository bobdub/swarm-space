import type { JSX } from "react";
import * as THREE from "three";
import type { AvatarRenderProps, AvatarDefinition } from "../avatars";
import { FigureMesh, PERSON_PREVIEW_SCALE, ball, cord, figureOf, garment, garmentEdges, part, rod, type Part, type Profile, type Vec3 } from "./figure";

const COAT = "#1f2a44";
const LAPEL = "#141b2e";
const TROUSERS = "#7d8089";
const BLACK = "#17171c";
const LINEN = "#f4f1ea";
const SKIN = "#eebc9e";
const BLUSH = "#dd8f7c";
const HAIR = "#b9b6b0";
const GOLD = "#e0b04a";
const SILVER = "#d5dae2";
const LEATHER = "#6b3a22";

const HEAD: Vec3 = [0, 1.27, 0.01];
/** The right hand (−X when facing +Z), raised with the flask. */
export const FLASK_HAND: Vec3 = [-0.3, 0.93, 0.29];
/** Middle of the flask: it sits in the glove. */
export const FLASK_CENTER: Vec3 = [-0.3, 0.99, 0.32];

const COAT_BODY: Profile = [[0.225, 0.55], [0.235, 0.68], [0.225, 0.84], [0.235, 0.96], [0.2, 1.05], [0.11, 1.11]];
const COAT_GAP = 1.15;
const DEPTH = 0.86;

/** A hip flask: silver, round-shouldered and flat, with a leather sleeve and a screw cap. */
function flask(): Part[] {
  const [x, y, z] = FLASK_CENTER;
  const flat: Vec3 = [1, 1, 0.34];
  const turned = (top: number, bottom: number, height: number) => new THREE.CylinderGeometry(top, bottom, height, 24);
  return [
    part(turned(0.095, 0.088, 0.16), SILVER, { at: [x, y, z], size: flat }, "metal"),
    ball([x, y + 0.08, z], 0.095, SILVER, [1, 0.24, flat[2]], "metal"),
    part(turned(0.097, 0.092, 0.075), LEATHER, { at: [x, y - 0.03, z], size: flat }),
    part(turned(0.018, 0.018, 0.025), SILVER, { at: [x, y + 0.108, z] }, "metal"),
    part(turned(0.026, 0.026, 0.028), SILVER, { at: [x, y + 0.13, z] }, "metal"),
  ];
}

export function lordParts(): Part[] {
  const [hx, hy, hz] = HEAD;
  return [
    // Shoes, spats and trousers
    ...[-0.1, 0.1].flatMap((x) => [
      ball([x, 0.06, 0.05], 0.1, BLACK, [0.8, 0.6, 1.5]),
      ball([x, 0.12, 0.01], 0.085, LINEN, [1, 0.75, 1.1]),
      rod([x, 0.17, 0], [x, 0.52, 0], 0.08, TROUSERS),
    ]),
    // Waistcoat in the wearer's colour, over a comfortable middle
    garment([[0.02, 0.5], [0.175, 0.52], [0.21, 0.66], [0.208, 0.82], [0.205, 0.95], [0.16, 1.05], [0.07, 1.1]], "#ffffff", { depth: 0.8, forward: 0.015, finish: "tint" }),
    ...[0.64, 0.74, 0.84].map((y) => ball([0, y, 0.183], 0.014, GOLD, [1, 1, 0.7], "metal")),
    // Watch chain
    cord([[0, 0.74, 0.187], [0.05, 0.7, 0.185], [0.1, 0.71, 0.168]], 0.006, GOLD, "metal"),
    // Tailcoat: cut away in front, long behind
    garment(COAT_BODY, COAT, { gap: COAT_GAP, depth: DEPTH }),
    ...garmentEdges(COAT_BODY.slice(1), COAT_GAP, DEPTH, 0.02, LAPEL),
    garment([[0.2, 0.2], [0.235, 0.4], [0.225, 0.58]], COAT, { gap: 3.5, depth: DEPTH }),
    // Collar and cravat
    part(new THREE.CylinderGeometry(0.085, 0.1, 0.08, 20), LINEN, { at: [0, 1.11, 0.01] }),
    ball([0, 1.06, 0.14], 0.055, LINEN, [1.1, 0.8, 0.7]),
    ball([0, 0.99, 0.18], 0.06, LINEN, [0.85, 1.2, 0.45]),
    ball([0, 1.04, 0.185], 0.015, GOLD, [1, 1, 1], "metal"),
    // Right arm, raised with the flask
    rod([-0.21, 1.0, 0], [-0.34, 0.8, 0.08], 0.066, COAT),
    rod([-0.34, 0.8, 0.08], [-0.305, 0.9, 0.24], 0.058, COAT),
    ball(FLASK_HAND, 0.055, LINEN),
    ...[-0.03, 0, 0.03].map((dy) => rod([-0.345, 0.965 + dy, 0.34], [-0.27, 0.965 + dy, 0.365], 0.014, LINEN)),
    ...flask(),
    // Left arm at his side
    rod([0.21, 1.0, 0], [0.32, 0.78, -0.02], 0.066, COAT),
    rod([0.32, 0.78, -0.02], [0.31, 0.6, 0.08], 0.058, COAT),
    ball([0.31, 0.54, 0.1], 0.055, LINEN, [0.9, 1.15, 1]),
    // Head, hair and side whiskers
    ball(HEAD, 0.19, SKIN, [0.95, 1.05, 0.95]),
    ball([hx, hy + 0.01, hz - 0.035], 0.19, HAIR, [1.02, 1, 0.95]),
    ...[-1, 1].flatMap((s) => [
      ball([s * 0.165, hy - 0.06, hz + 0.05], 0.05, HAIR, [0.6, 1.5, 0.9]),
      ball([s * 0.085, hy - 0.03, hz + 0.15], 0.035, BLUSH, [1, 0.8, 0.5]),
      // Eyes and raised brows
      ball([s * 0.07, hy + 0.03, hz + 0.168], 0.022, BLACK, [0.9, 1.2, 0.6]),
      rod([s * 0.045, hy + 0.08, hz + 0.172], [s * 0.1, hy + 0.085, hz + 0.155], 0.011, HAIR),
      // Moustache, waxed up at the ends
      cord([[0, hy - 0.05, hz + 0.19], [s * 0.05, hy - 0.072, hz + 0.19], [s * 0.1, hy - 0.06, hz + 0.17], [s * 0.125, hy - 0.025, hz + 0.155]], 0.018, HAIR),
    ]),
    ball([hx, hy - 0.01, hz + 0.19], 0.032, BLUSH, [0.9, 1, 1]),
    // Monocle and its chain
    part(new THREE.TorusGeometry(0.042, 0.007, 8, 24), GOLD, { at: [0.07, hy + 0.028, hz + 0.186], turn: [0, 0.3, 0] }, "metal"),
    cord([[0.11, hy + 0.02, hz + 0.172], [0.15, hy - 0.1, hz + 0.16], [0.13, 1.06, 0.17], [0.11, 0.97, 0.2]], 0.005, GOLD, "metal"),
    // Top hat
    part(new THREE.CylinderGeometry(0.265, 0.265, 0.02, 32), BLACK, { at: [0, 1.395, 0], size: [0.95, 1, 1.05] }),
    part(new THREE.TorusGeometry(0.262, 0.014, 8, 32), BLACK, { at: [0, 1.4, 0], turn: [Math.PI / 2, 0, 0], size: [0.95, 1.05, 1] }),
    part(new THREE.CylinderGeometry(0.19, 0.168, 0.3, 32), BLACK, { at: [0, 1.55, 0] }),
    part(new THREE.CylinderGeometry(0.175, 0.172, 0.055, 32), "#8d2537", { at: [0, 1.435, 0] }),
  ];
}

const lordFigure = figureOf(lordParts);

function LordMesh({ scale = 1, color = "#9c2f45" }: AvatarRenderProps): JSX.Element {
  return <FigureMesh figure={lordFigure()} scale={scale} color={color} />;
}

export const lordAvatar: AvatarDefinition = {
  id: "lord",
  name: "British Lord",
  description: "Top hat, monocle and a silver flask at the ready. Unhurried, and seldom knocked off course.",
  unlocked: true,
  mass: 1.8,
  render: (props) => <LordMesh {...props} />,
  preview: ({ scale = 1, ...props }) => <LordMesh {...props} scale={scale * PERSON_PREVIEW_SCALE} />,
};
