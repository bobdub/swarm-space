import type { JSX } from "react";
import * as THREE from "three";
import type { AvatarRenderProps, AvatarDefinition } from "../avatars";
import { FigureMesh, PERSON_PREVIEW_SCALE, ball, cord, figureOf, garment, garmentEdges, part, rod, type Part, type Profile, type Vec3 } from "./figure";

const COAT = "#8e1f2b";
const CUFF = "#5f121c";
const BLACK = "#1a181b";
const HAT = "#26201f";
const BOOT = "#3a2417";
const BREECHES = "#4a4038";
const LINEN = "#efe8d8";
const SKIN = "#c98d67";
const HAIR = "#2a1c16";
const GOLD = "#e3b341";
const STEEL = "#ccd2da";

const HEAD: Vec3 = [0, 1.27, 0.01];
const COAT_BODY: Profile = [[0.33, 0.26], [0.29, 0.42], [0.245, 0.62], [0.235, 0.8], [0.24, 0.96], [0.2, 1.05], [0.11, 1.11]];
const COAT_GAP = 1.3;
const DEPTH = 0.88;

/** Where the hat's brim meets its crown. */
const HAT_Y = 1.375;
const HAT_R = 0.19;

/**
 * A point of the tricorn's brim. `angle` runs round the hat from the front,
 * `out` from the crown (0) to the edge (1). The brim reaches out at three
 * corners, one of them over the nose, and is turned up between them.
 */
export function brimPoint(angle: number, out: number): Vec3 {
  const corner = ((1 + Math.cos(3 * angle)) / 2) ** 1.4;
  const reach = HAT_R + out * (0.055 + 0.15 * corner);
  const lift = out * (0.17 - 0.125 * corner);
  return [Math.sin(angle) * reach, HAT_Y + lift, Math.cos(angle) * reach];
}

function brim(): THREE.BufferGeometry {
  const round = 72;
  const across = 5;
  const points: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= round; i++) {
    for (let j = 0; j <= across; j++) {
      points.push(...brimPoint((i / round) * Math.PI * 2, j / across));
      if (i === round || j === across) continue;
      const a = i * (across + 1) + j;
      const b = a + across + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** The feather's quill, from inside the hat's turned-up side out to the eye at its tip. */
export const FEATHER: Vec3[] = [[0.16, 1.42, 0.1], [0.25, 1.58, 0.08], [0.31, 1.74, 0.02], [0.4, 1.86, -0.07]];

/** A peacock feather: green barbs along the quill and the blue-hearted eye at the tip. */
function peacockFeather(): Part[] {
  const quill = new THREE.CatmullRomCurve3(FEATHER.map((p) => new THREE.Vector3(...p)));
  const parts: Part[] = [cord(FEATHER, 0.007, "#c9b26a")];
  const greens = ["#1f7a4d", "#2c9a5b", "#17806f"];
  const barbs = 16;
  for (let i = 0; i < barbs; i++) {
    const t = 0.24 + (i / (barbs - 1)) * 0.7;
    const at = quill.getPointAt(t);
    const along = quill.getTangentAt(t);
    // Across the quill, in the plane that faces forward.
    const across = new THREE.Vector3(along.y, -along.x, 0).normalize();
    const length = 0.055 + 0.055 * t;
    for (const side of [-1, 1]) {
      const end = at.clone().addScaledVector(across, side * length).addScaledVector(along, length * 0.75);
      parts.push(rod(at.toArray() as Vec3, end.toArray() as Vec3, 0.008, greens[i % greens.length]));
    }
  }
  // The eye: rings laid one on the other, seen from in front and from behind.
  const tip = quill.getPointAt(1);
  const along = quill.getTangentAt(1);
  const lean = -Math.atan2(along.x, along.y);
  const rings: [radius: number, color: string, depth: number, drop: number][] = [
    [0.105, "#2c9a5b", 0.12, 0],
    [0.084, "#c08a2e", 0.2, 0.006],
    [0.062, "#19b5b0", 0.33, 0.012],
    [0.038, "#1b2a8f", 0.62, 0.02],
  ];
  for (const [radius, color, depth, drop] of rings) {
    const at = tip.clone().addScaledVector(along, -drop);
    parts.push(ball(at.toArray() as Vec3, radius, color, [0.82, 1.15, depth], "metal", [0, 0, lean]));
  }
  return parts;
}

export function pirateParts(): Part[] {
  const [hx, hy, hz] = HEAD;
  const edge = Array.from({ length: 36 }, (_, i) => brimPoint((i / 36) * Math.PI * 2, 1));
  return [
    // Sea boots with turned-down tops, and breeches
    ...[-0.11, 0.11].flatMap((x) => [
      ball([x, 0.065, 0.05], 0.1, BOOT, [0.85, 0.65, 1.55]),
      rod([x, 0.12, 0], [x, 0.3, 0], 0.082, BOOT),
      part(new THREE.CylinderGeometry(0.118, 0.092, 0.09, 20), BOOT, { at: [x, 0.35, 0] }),
      rod([x, 0.34, 0], [x, 0.56, 0], 0.085, BREECHES),
    ]),
    // Shirt and its ruffle
    garment([[0.02, 0.5], [0.2, 0.52], [0.215, 0.68], [0.205, 0.84], [0.205, 0.96], [0.16, 1.05], [0.07, 1.1]], LINEN, { depth: 0.82, forward: 0.02 }),
    // Long coat with gold braid
    garment(COAT_BODY, COAT, { gap: COAT_GAP, depth: DEPTH }),
    ...garmentEdges(COAT_BODY, COAT_GAP, DEPTH, 0.015, GOLD, "metal"),
    ...[-1, 1].flatMap((s) => [0.7, 0.8, 0.9].map((y) => ball([s * 0.168, y, 0.152], 0.016, GOLD, [1, 1, 0.8], "metal"))),
    // Sash in the wearer's colour, under a buckled belt
    garment([[0.215, 0.54], [0.229, 0.58], [0.229, 0.65], [0.212, 0.69]], "#ffffff", { depth: 0.84, forward: 0.03, finish: "tint" }),
    part(new THREE.CapsuleGeometry(0.035, 0.17, 5, 12), "#ffffff", { at: [-0.1, 0.46, 0.215], turn: [-0.12, 0, -0.12], size: [1, 1, 0.45] }, "tint"),
    part(new THREE.CapsuleGeometry(0.03, 0.11, 5, 12), "#ffffff", { at: [-0.05, 0.49, 0.222], turn: [-0.12, 0, 0.14], size: [1, 1, 0.45] }, "tint"),
    // Baldric from the right shoulder to the cutlass
    cord([[-0.15, 1.06, 0.1], [-0.08, 0.93, 0.19], [0.05, 0.78, 0.205], [0.16, 0.66, 0.17]], 0.019, BLACK),
    part(new THREE.TorusGeometry(0.034, 0.009, 4, 4), GOLD, { at: [-0.02, 0.86, 0.215], turn: [-0.05, 0, 0.1] }, "metal"),
    // Cutlass in its scabbard at the left hip
    cord([[0.28, 0.64, 0.14], [0.31, 0.46, -0.02], [0.33, 0.33, -0.2], [0.33, 0.27, -0.34]], 0.022, BLACK),
    ball([0.33, 0.265, -0.35], 0.026, GOLD, [1, 1, 1], "metal"),
    ball([0.275, 0.665, 0.162], 0.05, STEEL, [1, 0.3, 1], "metal", [0.6, 0, 0]),
    rod([0.275, 0.67, 0.165], [0.265, 0.74, 0.235], 0.017, GOLD, "metal"),
    // Left hand on the hilt
    rod([0.21, 1.0, 0], [0.37, 0.82, 0.0], 0.07, COAT),
    rod([0.37, 0.82, 0], [0.305, 0.745, 0.15], 0.062, COAT),
    rod([0.32, 0.76, 0.12], [0.3, 0.737, 0.17], 0.076, CUFF),
    ball([0.272, 0.725, 0.225], 0.052, SKIN),
    // Right fist on the hip
    rod([-0.21, 1.0, 0], [-0.4, 0.82, 0.0], 0.07, COAT),
    rod([-0.4, 0.82, 0], [-0.31, 0.7, 0.1], 0.062, COAT),
    rod([-0.345, 0.745, 0.06], [-0.31, 0.7, 0.1], 0.076, CUFF),
    ball([-0.265, 0.66, 0.145], 0.052, SKIN),
    // Ruffle at the throat
    ball([0, 1.05, 0.13], 0.07, LINEN, [1.1, 0.7, 0.8]),
    ball([0, 0.98, 0.17], 0.065, LINEN, [0.9, 1, 0.5]),
    // Head, long hair and bandana in the wearer's colour
    ball(HEAD, 0.19, SKIN, [0.95, 1.05, 0.95]),
    ball([hx, hy, hz - 0.045], 0.195, HAIR, [1.03, 1, 0.92]),
    ball([hx, hy - 0.16, hz - 0.11], 0.15, HAIR, [1.15, 1.15, 0.7]),
    ball([hx, hy + 0.055, hz + 0.005], 0.191, "#ffffff", [0.99, 0.72, 0.99], "tint"),
    // Good eye, patch and strap
    ball([-0.072, hy + 0.01, hz + 0.17], 0.022, BLACK, [0.9, 1.15, 0.6]),
    rod([-0.045, hy + 0.045, hz + 0.18], [-0.105, hy + 0.055, hz + 0.16], 0.012, HAIR),
    ball([0.072, hy + 0.008, hz + 0.168], 0.043, BLACK, [1, 1, 0.35], "cloth", [0, 0.35, 0]),
    cord([[-0.04, hy + 0.06, hz + 0.182], [0.03, hy + 0.035, hz + 0.19], [0.1, hy, hz + 0.16], [0.17, hy - 0.03, hz + 0.07]], 0.008, BLACK),
    ball([hx, hy - 0.03, hz + 0.19], 0.032, "#b87655", [0.9, 1.05, 1]),
    // Beard, moustache and two beaded braids
    ball([hx, hy - 0.13, hz + 0.085], 0.125, HAIR, [1.15, 0.9, 0.85]),
    ...[-1, 1].flatMap((s) => [
      cord([[0, hy - 0.065, hz + 0.19], [s * 0.055, hy - 0.075, hz + 0.192], [s * 0.11, hy - 0.1, hz + 0.165], [s * 0.14, hy - 0.08, hz + 0.145]], 0.02, HAIR),
      rod([s * 0.045, hy - 0.2, hz + 0.165], [s * 0.055, hy - 0.31, hz + 0.195], 0.021, HAIR),
      ball([s * 0.053, hy - 0.285, hz + 0.19], 0.026, GOLD, [1, 0.6, 1], "metal"),
    ]),
    part(new THREE.TorusGeometry(0.026, 0.006, 6, 16), GOLD, { at: [-0.19, hy - 0.09, hz + 0.04], turn: [0, 0.6, 0] }, "metal"),
    // Tricorn: crown, turned-up brim, gold braid
    part(new THREE.SphereGeometry(0.2, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), HAT, { at: [0, HAT_Y - 0.01, 0], size: [1, 0.95, 1] }),
    part(brim(), HAT),
    cord(edge, 0.011, GOLD, "metal", true),
    ball([0.19, 1.44, 0.11], 0.03, GOLD, [1, 1, 0.5], "metal", [0, 1.05, 0]),
    ...peacockFeather(),
  ];
}

const pirateFigure = figureOf(pirateParts);

function PirateMesh({ scale = 1, color = "#2f6f8f" }: AvatarRenderProps): JSX.Element {
  return <FigureMesh figure={pirateFigure()} scale={scale} color={color} />;
}

export const pirateAvatar: AvatarDefinition = {
  id: "pirate",
  name: "Pirate Captain",
  description: "A peacock feather in the tricorn and a cutlass at the hip. Sure-footed on any deck.",
  unlocked: true,
  mass: 1.9,
  render: (props) => <PirateMesh {...props} />,
  preview: ({ scale = 1, ...props }) => <PirateMesh {...props} scale={scale * PERSON_PREVIEW_SCALE} />,
};
