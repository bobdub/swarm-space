/**
 * emberIsleThings — more of what stands on the island of Ember's Brew: the
 * stumps, the well, Nate's stand, the still, the beasts, and the relics that
 * lie out of doors. Same frame and parts as `emberIsleProps.ts`.
 */
import * as THREE from 'three';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import type { EmberPropKind } from '@/lib/brain/emberIsle/emberIslePlan';
import type { Part } from './emberIsleProps';

const STONE = '#9aa09c', DARK_STONE = '#5d635f', WOOD = '#7a5230', DARK_WOOD = '#4a3420', PALE_WOOD = '#c99f68', LEAF = '#3f7d34', LEAF_2 = '#57983f';
const IRON = '#aab3bb', INK = '#0b0710', GOLD = '#d9ac3e', BRASS = '#b8893a', ROPE = '#c2a26a', CREAM = '#efe6d6', RED = '#b5372c', ASH = '#4b4a4c';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const tube = (top: number, bottom: number, h: number, x = 0, y = 0, z = 0, sides = 10) => new THREE.CylinderGeometry(top, bottom, h, sides).translate(x, y + h / 2, z);
const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.SphereGeometry(r, 12, 9).scale(sx, sy, sz).translate(x, y, z);
/** A round stick from one point to another. */
function stick(r0: number, r1: number, a: [number, number, number], b: [number, number, number], sides = 7): THREE.BufferGeometry {
  const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const way = q.clone().sub(p), l = way.length();
  return new THREE.CylinderGeometry(r1, r0, l, sides).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

function stump(r = 0.45, h = 0.55): Part[] {
  const parts: Part[] = [[tube(r, r * 1.2, h + 0.2, 0, -0.2, 0, 12), WOOD], [tube(r * 0.9, r * 0.9, 0.02, 0, h, 0, 16), PALE_WOOD]];
  for (const k of [0.62, 0.34]) parts.push([new THREE.TorusGeometry(r * k, 0.012, 4, 18).rotateX(Math.PI / 2).translate(0, h + 0.02, 0), WOOD]);
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.3;
    parts.push([stick(0.13, 0.03, [Math.cos(a) * r * 0.9, 0.16, Math.sin(a) * r * 0.9], [Math.cos(a) * r * 2.1, -0.06, Math.sin(a) * r * 2.1], 6), WOOD]);
  }
  return parts;
}

/** The kettle on its bed of sticks and stones, and the shell Ember left in it. */
function hatchStump(): Part[] {
  const parts = stump(0.55, 0.6);
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9;
    parts.push([ball(0.07, Math.cos(a) * 0.3, 0.65, Math.sin(a) * 0.3, 1.2, 0.8, 1), i % 2 ? STONE : DARK_STONE]);
    if (i < 4) parts.push([stick(0.02, 0.018, [Math.cos(a * 1.7) * 0.36, 0.65, Math.sin(a * 1.7) * 0.36], [-Math.cos(a * 1.7) * 0.2, 0.69, -Math.sin(a * 1.7) * 0.2], 5), DARK_WOOD]);
  }
  // An open brass kettle, its spout and handle.
  parts.push([new THREE.SphereGeometry(0.27, 16, 9, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.7).scale(1, 0.9, 1).translate(0, 0.92, 0), BRASS]);
  parts.push([new THREE.TorusGeometry(0.215, 0.022, 6, 20).rotateX(Math.PI / 2).translate(0, 1.065, 0), '#8f6826'], [tube(0.205, 0.205, 0.01, 0, 1.0, 0, 16), INK]);
  parts.push([stick(0.055, 0.028, [0.2, 0.88, 0], [0.46, 1.08, 0]), BRASS], [new THREE.TorusGeometry(0.24, 0.018, 6, 16, Math.PI).rotateY(Math.PI / 2).translate(0, 1.07, 0), DARK_WOOD]);
  // Blue shell, broken open.
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3;
    parts.push([new THREE.SphereGeometry(0.12, 8, 5, 0, 1.5, 0.2, 1.1).rotateX(a).rotateY(a * 2).translate(Math.cos(a) * 0.09, 1.06 + (i % 2) * 0.05, Math.sin(a) * 0.09), i % 2 ? '#4f9be0' : '#7fc4f2']);
  }
  parts.push([new THREE.SphereGeometry(0.12, 9, 6, 0, Math.PI * 2, 0, 1.3).rotateZ(2.6).translate(0.42, 0.7, 0.2), '#4f9be0']);
  return parts;
}

/** The Well of Souls: a ring of stones, its roof and rope, and what the souls keep. */
function well(): Part[] {
  const parts: Part[] = [[tube(0.72, 0.72, 0.02, 0, 0.55, 0, 20), '#2a1a4a']];
  for (let row = 0; row < 4; row++) for (let i = 0; i < 12; i++) {
    const a = ((i + (row % 2) / 2) / 12) * Math.PI * 2, s = hash01(`well:${row}:${i}`);
    parts.push([new THREE.BoxGeometry(0.44, 0.25, 0.26).rotateY(-a + Math.PI / 2).translate(Math.cos(a) * 0.86, 0.02 + row * 0.24, Math.sin(a) * 0.86), s < 0.35 ? DARK_STONE : s < 0.7 ? STONE : '#7f8682']);
  }
  // Souls, looking up.
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05, r = i ? 0.42 : 0;
    parts.push([ball(0.11, Math.cos(a) * r, 0.6, Math.sin(a) * r, 1, 0.7, 1), i % 2 ? '#9fe8e0' : '#c9b4ff']);
  }
  for (const s of [-1, 1]) {
    parts.push([box(0.12, 2.3, 0.12, s * 0.98, 0, 0), DARK_WOOD]);
    parts.push([new THREE.BoxGeometry(2.5, 0.08, 1.05).rotateX(s * 0.65).translate(0, 2.42, s * 0.4), '#5b4a3a']);
  }
  parts.push([stick(0.07, 0.07, [-0.98, 1.75, 0], [0.98, 1.75, 0], 9), WOOD], [stick(0.02, 0.02, [1.02, 1.75, 0], [1.02, 1.5, 0.22]), IRON]);
  for (let i = 0; i < 6; i++) parts.push([new THREE.TorusGeometry(0.085, 0.022, 5, 12).rotateY(Math.PI / 2).translate(-0.12 + i * 0.045, 1.75, 0), ROPE]);
  parts.push([stick(0.02, 0.02, [0, 1.7, 0.08], [0, 1.22, 0.08]), ROPE]);
  // The bucket, and the little girl's locket and earring hung on the rope.
  parts.push([tube(0.17, 0.13, 0.28, 0, 0.92, 0.08, 12), WOOD], [new THREE.TorusGeometry(0.165, 0.015, 5, 14).rotateX(Math.PI / 2).translate(0, 1.13, 0.08), IRON], [new THREE.TorusGeometry(0.15, 0.012, 5, 12, Math.PI).translate(0, 1.2, 0.08), IRON]);
  parts.push([new THREE.CylinderGeometry(0.06, 0.06, 0.025, 14).rotateX(Math.PI / 2).translate(0.14, 1.36, 0.1), GOLD], [stick(0.006, 0.006, [0, 1.55, 0.08], [0.14, 1.42, 0.1], 4), GOLD]);
  parts.push([new THREE.TorusGeometry(0.04, 0.009, 5, 14).translate(-0.12, 1.36, 0.1), GOLD], [stick(0.005, 0.005, [0, 1.55, 0.08], [-0.12, 1.4, 0.1], 4), GOLD]);
  return parts;
}

/** Nate's: jars, pouches and leaf on the counter, eggs taken in trade, and a half-burnt note. */
function tradingStand(): Part[] {
  const parts: Part[] = [[box(3.4, 0.9, 0.7, 0, 0, 0.9), WOOD], [box(3.6, 0.1, 0.9, 0, 0.9, 0.9), DARK_WOOD], [box(3.4, 0.05, 0.4, 0, 1.2, -1), DARK_WOOD], [box(3.4, 0.05, 0.4, 0, 0.55, -1), DARK_WOOD]];
  for (const x of [-1.65, 1.65]) for (const z of [-1.15, 1.25]) parts.push([tube(0.07, 0.07, z < 0 ? 2.75 : 2.45, x, 0, z, 7), DARK_WOOD]);
  // A striped cloth over it.
  for (let i = 0; i < 8; i++) parts.push([new THREE.BoxGeometry(0.5, 0.06, 3).rotateX(0.12).translate(-1.75 + i * 0.5, 2.62, 0.05), i % 2 ? '#e8dcb8' : '#5b7a3a']);
  for (let i = 0; i < 7; i++) {
    const x = -1.35 + i * 0.45;
    parts.push([tube(0.11, 0.11, 0.26, x, 1.25, -1), i % 2 ? '#8a5a2a' : '#a8743a'], [tube(0.08, 0.08, 0.04, x, 1.51, -1), IRON], [ball(0.15, x, 0.7, -1, 1, 0.8, 0.8), '#7a4f30']);
  }
  for (let i = 0; i < 3; i++) parts.push([ball(0.15, -1.3 + i * 0.36, 1.1, 0.85, 1, 0.8, 0.8), '#8a5a3a'], [new THREE.TorusGeometry(0.05, 0.015, 5, 10).rotateX(Math.PI / 2).translate(-1.3 + i * 0.36, 1.21, 0.85), ROPE]);
  // Leaf in bundles, hanging from the front.
  for (let i = 0; i < 5; i++) for (let k = -1; k <= 1; k++) parts.push([new THREE.ConeGeometry(0.09, 0.5, 5).scale(1, 1, 0.4).rotateX(Math.PI).rotateZ(k * 0.18).translate(-1.4 + i * 0.7 + k * 0.06, 2.1, 1.22), k ? '#8a6a2e' : '#a07c36']);
  parts.push([tube(0.2, 0.15, 0.12, 0.1, 1, 0.85, 12), PALE_WOOD]);
  for (let i = 0; i < 5; i++) parts.push([ball(0.055, 0.1 + Math.cos(i * 1.26) * 0.09, 1.13, 0.85 + Math.sin(i * 1.26) * 0.09, 1, 1.25, 1), CREAM]);
  parts.push([new THREE.BoxGeometry(0.34, 0.012, 0.42).rotateY(0.3).translate(0.95, 1.01, 0.88), '#d8c48f'], [new THREE.BoxGeometry(0.34, 0.014, 0.08).rotateY(0.3).translate(0.89, 1.012, 0.68), '#2a1c12']);
  for (let i = 0; i < 4; i++) parts.push([new THREE.BoxGeometry(0.24, 0.004, 0.012).rotateY(0.3).translate(0.96, 1.02, 0.84 + i * 0.06), '#5a4630']);
  return parts;
}

/** The stump of the chopped tree with the axe in it, its trunk and branches, acorns, and an egg caught in the wreck. */
function choppedTree(): Part[] {
  const parts = stump(0.6, 0.8);
  parts.push([stick(0.03, 0.035, [0.15, 0.86, 0.1], [0.75, 1.4, 0.25]), PALE_WOOD], [new THREE.BoxGeometry(0.34, 0.2, 0.06).rotateZ(0.75).translate(0.1, 0.86, 0.1), IRON]);
  parts.push([stick(0.5, 0.32, [1.2, 0.4, 0.6], [5.4, 0.36, 0.6], 12), WOOD], [stick(0.44, 0.44, [1.17, 0.4, 0.6], [1.22, 0.4, 0.6], 14), PALE_WOOD]);
  for (let i = 0; i < 7; i++) {
    const a = i * 1.9, x = 3.7 + i * 0.32, up = Math.abs(Math.cos(a));
    const tip: [number, number, number] = [x + 1.1, 0.5 + up * 1.5, 0.6 + Math.sin(a) * 1.7];
    parts.push([stick(0.11, 0.03, [x, 0.4, 0.6], tip, 6), WOOD], [ball(0.55, ...tip, 1.2, 0.8, 1), i % 2 ? LEAF : LEAF_2]);
  }
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4, r = 0.8 + 0.17 * i, x = Math.cos(a) * r * 0.75 + 1, z = Math.sin(a) * r * 0.6 + 0.5;
    parts.push([ball(0.045, x, 0.05, z, 1, 1.3, 1), '#a8713a'], [ball(0.048, x, 0.095, z, 1, 0.6, 1), DARK_WOOD]);
  }
  // The egg a dragon rider left, in a nest of twigs.
  for (let i = 0; i < 12; i++) parts.push([stick(0.015, 0.012, [4.6 + Math.cos(i * 0.52) * 0.3, 0.78, 1 + Math.sin(i * 0.52) * 0.3], [4.6 + Math.cos(i * 0.52 + 1.1) * 0.28, 0.86, 1 + Math.sin(i * 0.52 + 1.1) * 0.28], 4), DARK_WOOD]);
  parts.push([ball(0.2, 4.6, 0.96, 1, 1, 1.35, 1), '#7a3fb0']);
  for (let i = 0; i < 9; i++) parts.push([ball(0.035, 4.6 + Math.cos(i * 2.4) * 0.18, 0.84 + i * 0.03, 1 + Math.sin(i * 2.4) * 0.18), '#e0b84a']);
  return parts;
}

/** The still that Ember burnt: scorched steel, a coil and a pail, in a ring of ash. */
function still(): Part[] {
  const parts: Part[] = [[tube(1.9, 2.1, 0.05, 0.5, -0.01, 0, 20), ASH], [tube(1.2, 1.3, 0.05, 0.2, 0.03, 0.1, 16), '#2b2a2c']];
  for (let i = 0; i < 10; i++) parts.push([ball(0.17, Math.cos(i * 0.628) * 0.75, 0.1, Math.sin(i * 0.628) * 0.75, 1.1, 0.8, 1), i % 3 ? DARK_STONE : STONE]);
  parts.push([tube(0.55, 0.6, 1.05, 0, 0.25, 0, 18), '#7f858a'], [new THREE.SphereGeometry(0.55, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1).translate(0, 1.3, 0), '#8f969c'], [tube(0.12, 0.17, 0.4, 0, 1.65, 0), '#7f858a']);
  for (const y of [0.45, 1.2]) parts.push([new THREE.TorusGeometry(0.585, 0.03, 6, 22).rotateX(Math.PI / 2).translate(0, y, 0), '#4c5054']);
  parts.push([ball(0.34, -0.3, 0.7, 0.4, 0.9, 1.1, 0.5), '#2f2d2e'], [stick(0.06, 0.05, [0, 2, 0], [0.75, 2.05, 0.05]), '#8f969c'], [stick(0.05, 0.05, [0.75, 2.05, 0.05], [1.5, 1.3, 0.1]), '#8f969c']);
  parts.push([tube(0.32, 0.28, 0.9, 1.5, 0, 0.1, 14), WOOD], [new THREE.TorusGeometry(0.325, 0.02, 5, 18).rotateX(Math.PI / 2).translate(1.5, 0.75, 0.1), IRON]);
  for (let i = 0; i < 4; i++) parts.push([new THREE.TorusGeometry(0.2, 0.028, 6, 16).rotateX(Math.PI / 2).translate(1.5, 0.95 + i * 0.09, 0.1), BRASS]);
  parts.push([tube(0.16, 0.12, 0.26, 1.95, 0, 0.5, 12), IRON]);
  // Charred poles of the lean-to that stood over it, and a sheaf of wheat.
  for (const [x, z, h, lean] of [[-1.2, -1.1, 1.9, 0.12], [1.7, -1.2, 1.3, -0.2], [-1.3, 1, 0.8, 0.3]]) parts.push([stick(0.08, 0.05, [x, -0.1, z], [x + lean * h, h, z], 6), '#1f1a17']);
  for (let i = 0; i < 9; i++) parts.push([stick(0.012, 0.01, [-1.5 + (i % 3) * 0.05, 0, 0.1], [-1.65 + i * 0.05, 0.9, 0.05 + (i % 4) * 0.06], 4), '#d8b455']);
  return parts;
}

/** A sitting frog or toad. */
function hopper(skin: string, belly: string, spot: string): Part[] {
  const y = 0;
  const parts: Part[] = [
    [ball(0.3, 0, y + 0.25, -0.05, 1, 0.85, 1.15), skin], [ball(0.24, 0, y + 0.2, 0.12, 1, 0.8, 0.8), belly], [ball(0.24, 0, y + 0.45, 0.2, 1.15, 0.75, 1), skin],
    [new THREE.BoxGeometry(0.36, 0.015, 0.06).translate(0, y + 0.41, 0.41), INK],
  ];
  for (const s of [-1, 1]) {
    parts.push([ball(0.09, s * 0.15, y + 0.62, 0.22), skin], [ball(0.066, s * 0.17, y + 0.64, 0.28), '#f2d85a'], [ball(0.032, s * 0.18, y + 0.645, 0.335), INK]);
    parts.push([ball(0.17, s * 0.3, y + 0.14, -0.1, 0.7, 0.8, 1.4), skin], [box(0.17, 0.045, 0.3, s * 0.34, y, 0.12), skin], [stick(0.055, 0.045, [s * 0.18, y + 0.26, 0.2], [s * 0.2, y + 0.03, 0.34]), skin], [box(0.14, 0.035, 0.15, s * 0.21, y, 0.38), skin]);
  }
  for (let i = 0; i < 7; i++) parts.push([ball(0.05, Math.cos(i * 2.4) * 0.17, y + 0.46 - Math.abs(Math.cos(i)) * 0.03, -0.1 + Math.sin(i * 2.4) * 0.17, 1, 0.5, 1), spot]);
  return parts;
}
/** What the frog and the toad sit on. The beasts themselves are `EMBER_BEASTS`. */
const frog = (): Part[] => [[ball(0.55, 0, 0.02, 0, 1, 0.5, 1), STONE], [ball(0.3, 0.5, 0, 0.2, 1, 0.6, 1), DARK_STONE]];
const toad = () => stump(0.4, 0.4);

/** A living beast in parts that move: its body, its head on its neck, and one leg, hung from the hip and set at each of `hips`. */
export interface Beast { body: Part[]; head?: { at: [number, number, number]; parts: Part[] }; leg?: { parts: Part[]; hips: readonly [number, number, number][] }; /** How it sits, all of one piece. */ sitting?: Part[] }

function cow(): Beast {
  const HIDE = '#f0e8dc', PATCH = '#4a2f22', PINK = '#d99a8c';
  const body: Part[] = [[ball(0.48, 0, 1.02, 0, 0.88, 0.86, 1.65), HIDE], [ball(0.3, 0, 1.0, 0.82, 0.8, 1, 0.9), HIDE], [ball(0.24, 0.02, 0.62, -0.42, 1, 0.55, 1), PINK]];
  for (const [x, y, z, r] of [[0.32, 1.12, 0.3, 0.25], [-0.34, 1.08, -0.25, 0.28], [0.2, 1.3, -0.45, 0.24], [-0.25, 1.22, 0.45, 0.2]]) body.push([ball(r, x, y, z, 0.6, 0.8, 1.1), PATCH]);
  body.push([stick(0.025, 0.015, [0, 1.2, -0.78], [0.05, 0.55, -0.92], 5), HIDE], [ball(0.06, 0.05, 0.5, -0.92, 1, 1.5, 1), PATCH]);
  // Its head is down in the grass, seen from where the neck begins.
  const y = -1.05, z = -0.8;
  const head: Part[] = [[stick(0.24, 0.17, [0, 1.05 + y, 0.75 + z], [0, 0.72 + y, 1.25 + z], 9), HIDE], [ball(0.19, 0, 0.5 + y, 1.4 + z, 0.85, 1.25, 0.95), PATCH], [ball(0.13, 0, 0.27 + y, 1.45 + z, 1, 0.7, 0.9), PINK]];
  for (const s of [-1, 1]) head.push([ball(0.1, s * 0.25, 0.68 + y, 1.33 + z, 1.3, 0.5, 0.7), PATCH], [stick(0.035, 0.01, [s * 0.1, 0.7 + y, 1.32 + z], [s * 0.22, 0.88 + y, 1.36 + z], 6), CREAM], [ball(0.024, s * 0.145, 0.54 + y, 1.5 + z), INK]);
  return {
    body, head: { at: [0, 1.05, 0.8], parts: head },
    leg: { parts: [[tube(0.09, 0.075, 0.72, 0, -0.72, 0, 8), HIDE], [tube(0.085, 0.095, 0.12, 0, -0.8, 0, 8), INK]], hips: [[0.24, 0.8, 0.55], [-0.24, 0.8, 0.55], [0.24, 0.8, -0.55], [-0.24, 0.8, -0.55]] },
  };
}

/** Dot's wolf, sitting as it does by the scarecrow's, or up on its legs. */
function wolf(): Beast {
  const FUR = '#8c5a44', PALE = '#d8c2ac', DARK = '#5a3a30';
  const sitting: Part[] = [
    [stick(0.24, 0.17, [0, 0.24, -0.18], [0, 0.72, 0.1], 10), FUR], [ball(0.24, 0, 0.22, -0.18, 1, 0.95, 1.1), FUR], [ball(0.17, 0, 0.55, 0.12, 0.9, 1.4, 0.8), PALE], [ball(0.16, 0, 0.9, 0.16, 1, 0.95, 1), FUR],
    [stick(0.09, 0.05, [0, 0.86, 0.24], [0, 0.81, 0.48], 8), PALE], [ball(0.032, 0, 0.83, 0.49), INK], [stick(0.1, 0.03, [0, 0.1, -0.35], [0.4, 0.1, -0.42], 7), DARK],
  ];
  for (const s of [-1, 1]) {
    sitting.push([new THREE.ConeGeometry(0.06, 0.17, 6).translate(s * 0.09, 1.07, 0.12), DARK], [ball(0.02, s * 0.07, 0.93, 0.3), '#f2c14a'], [tube(0.05, 0.045, 0.5, s * 0.1, 0, 0.17, 7), FUR], [box(0.09, 0.05, 0.14, s * 0.1, 0, 0.21), PALE], [box(0.1, 0.06, 0.26, s * 0.19, 0, 0.02), FUR]);
  }
  const body: Part[] = [[ball(0.2, 0, 0.6, 0.22, 0.9, 1.05, 1.15), FUR], [ball(0.17, 0, 0.58, -0.15, 0.9, 0.95, 1.9), FUR], [ball(0.14, 0, 0.52, 0.3, 0.9, 1, 1), PALE], [stick(0.075, 0.03, [0, 0.62, -0.42], [0, 0.36, -0.72], 7), DARK]];
  const head: Part[] = [[stick(0.13, 0.11, [0, -0.04, -0.06], [0, 0.14, 0.14], 9), FUR], [ball(0.15, 0, 0.2, 0.2, 1, 0.92, 1), FUR], [stick(0.085, 0.05, [0, 0.16, 0.28], [0, 0.11, 0.51], 8), PALE], [ball(0.032, 0, 0.13, 0.52), INK]];
  for (const s of [-1, 1]) head.push([new THREE.ConeGeometry(0.055, 0.16, 6).translate(s * 0.085, 0.36, 0.16), DARK], [ball(0.02, s * 0.07, 0.24, 0.33), '#f2c14a']);
  return {
    body, sitting, head: { at: [0, 0.68, 0.36], parts: head },
    leg: { parts: [[tube(0.06, 0.04, 0.5, 0, -0.5, 0, 7), FUR], [box(0.085, 0.05, 0.13, 0, -0.54, 0.03), PALE]], hips: [[0.11, 0.54, 0.28], [-0.11, 0.54, 0.28], [0.11, 0.54, -0.32], [-0.11, 0.54, -0.32]] },
  };
}

export const EMBER_BEASTS = {
  cow, wolf,
  frog: (): Beast => ({ body: hopper('#4fae3e', '#dfe9a8', '#2f7a2a') }),
  toad: (): Beast => ({ body: hopper('#8a7446', '#d9c79a', '#5c4a2a') }),
};

const FRUIT = [RED, '#e88a2e', '#f0d24a', '#8a3fa0', '#6fae3e', '#e8a0a8', '#3a4f9e'];

/** Wide as it is tall. */
function fruitTree(): Part[] {
  const parts: Part[] = [[tube(0.65, 1, 3.4, 0, -0.3, 0, 11), WOOD]];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    parts.push([stick(0.24, 0.02, [Math.cos(a) * 0.7, 0.25, Math.sin(a) * 0.7], [Math.cos(a) * 2.6, -0.1, Math.sin(a) * 2.6], 6), WOOD], [stick(0.3, 0.1, [0, 2.7, 0], [Math.cos(a) * 2.7, 4, Math.sin(a) * 2.7], 7), WOOD], [ball(1.45, Math.cos(a) * 2.8, 4.4 + (i % 2) * 0.5, Math.sin(a) * 2.8, 1, 0.8, 1), i % 2 ? LEAF : LEAF_2]);
  }
  parts.push([ball(2.4, 0, 5.6, 0, 1.1, 0.75, 1.1), LEAF]);
  return parts;
}

/** Every kind of fruit on it. */
function manyFruit(): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < 60; i++) {
    const a = i * 2.4, k = i % 8, c = (k / 8) * Math.PI * 2, d = 1.5, e = -0.75 + hash01(`fruit:h${i}`) * 0.9;
    parts.push([ball(0.13, Math.cos(c) * 2.8 + Math.cos(a) * d * Math.cos(e), 4.4 + (k % 2) * 0.5 + Math.sin(e) * 1.2, Math.sin(c) * 2.8 + Math.sin(a) * d * Math.cos(e)), FRUIT[i % FRUIT.length]]);
  }
  return parts;
}

/** What lies under it: windfalls, one bitten in two, and the half of the worm that was left. */
function windfall(): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < 9; i++) parts.push([ball(0.12, Math.cos(i * 2.4) * (1.6 + i * 0.2), 0.1, Math.sin(i * 2.4) * (1.6 + i * 0.2)), FRUIT[(i * 3) % FRUIT.length]]);
  parts.push([ball(0.15, 0.4, 0.14, 1.5), RED], [ball(0.1, 0.44, 0.2, 1.59), CREAM]);
  for (let i = 0; i < 4; i++) parts.push([ball(0.028, 0.45 + i * 0.025, 0.25 + Math.sin(i * 1.4) * 0.03 + i * 0.02, 1.66 + i * 0.03), '#e59a8a']);
  return parts;
}

/** The tree by the lake with the boy's rope round it, running off into the water. */
function ropeTree(): Part[] {
  const parts: Part[] = [[stick(0.42, 0.26, [0, -0.3, 0], [0.15, 3.3, 0], 10), WOOD]];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26;
    parts.push([stick(0.15, 0.05, [0.12, 2.6, 0], [Math.cos(a) * 1.5, 3.9, Math.sin(a) * 1.5], 6), WOOD], [ball(1.05, Math.cos(a) * 1.5, 4.2 + (i % 2) * 0.4, Math.sin(a) * 1.5, 1, 0.8, 1), i % 2 ? LEAF : LEAF_2]);
  }
  parts.push([ball(1.3, 0.1, 5, 0, 1, 0.8, 1), LEAF]);
  for (let i = 0; i < 5; i++) parts.push([new THREE.TorusGeometry(0.42 - i * 0.004, 0.045, 6, 18).rotateX(Math.PI / 2 + 0.05).translate(0.03, 0.78 + i * 0.09, 0), ROPE]);
  parts.push([stick(0.045, 0.045, [0.1, 0.95, 0.4], [0.2, 0.3, 1.9], 6), ROPE], [stick(0.045, 0.045, [0.2, 0.3, 1.9], [0.25, -0.5, 4.6], 6), ROPE]);
  return parts;
}

/** Two posts, a bar over them, and its two leaves standing open. */
function farmGate(): Part[] {
  const parts: Part[] = [[box(4.6, 0.16, 0.16, 0, 2.6, 0), DARK_WOOD]];
  for (const s of [-1, 1]) {
    parts.push([box(0.2, 3, 0.2, s * 2, -0.3, 0), DARK_WOOD]);
    for (const y of [0.3, 0.7, 1.1]) parts.push([box(0.06, 0.12, 1.8, s * 1.9, y, 1), WOOD]);
    for (const z of [0.16, 1.85]) parts.push([box(0.08, 1.15, 0.1, s * 1.9, 0.16, z), WOOD]);
    parts.push([stick(0.035, 0.035, [s * 1.9, 0.3, 0.2], [s * 1.9, 1.2, 1.8], 5), WOOD]);
  }
  // An egg over the gate, for the hen.
  parts.push([ball(0.16, 0, 2.95, 0, 1, 1.3, 1), CREAM]);
  return parts;
}

/** Three jugs of water, and a bag of corn and wheat. */
function jugs(): Part[] {
  const parts: Part[] = [[ball(0.26, 0.75, 0.22, 0.1, 1, 1.1, 0.9), '#b59a68'], [new THREE.TorusGeometry(0.09, 0.025, 5, 12).rotateX(Math.PI / 2).translate(0.75, 0.48, 0.1), ROPE]];
  for (let i = 0; i < 3; i++) {
    const x = -0.4 + i * 0.36, z = (i % 2) * 0.15;
    parts.push([ball(0.16, x, 0.17, z, 1, 1.15, 1), '#a8613a'], [tube(0.06, 0.08, 0.14, x, 0.32, z), '#a8613a'], [tube(0.05, 0.05, 0.01, x, 0.455, z), '#4f9fd0'], [new THREE.TorusGeometry(0.07, 0.016, 5, 10).translate(x + 0.12, 0.36, z), '#8a4a2a']);
  }
  for (let i = 0; i < 4; i++) parts.push([stick(0.03, 0.02, [0.75, 0.45, 0.1], [0.66 + i * 0.06, 0.68, 0.1 + (i % 2) * 0.05], 6), i % 2 ? GOLD : '#d8b455']);
  return parts;
}

/** Hope's black flower, its petals opening like wings. */
function blackFlower(): Part[] {
  const DARK = '#1a1420', WEB = '#3a2f48';
  const parts: Part[] = [[stick(0.03, 0.025, [0, -0.05, 0], [0.04, 0.72, 0], 7), '#2f4a2a'], [ball(0.1, 0.04, 0.78, 0), WEB], [ball(0.045, 0.04, 0.83, 0.08), '#b48ae0'], [ball(0.2, 0.28, 0.13, 0.12, 1, 0.8, 1), '#d9772c']];
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) parts.push([ball(0.17, 0, 0, 0, 1.5, 0.12, 0.6).translate(0.24, 0, 0).rotateZ(0.75 - i * 0.55).rotateY(s < 0 ? Math.PI : 0).translate(0.04, 0.78, -0.02), i % 2 ? WEB : DARK]);
  for (let i = 0; i < 4; i++) parts.push([ball(0.1, 0, 0, 0, 1.4, 0.2, 0.6).translate(0.12, 0, 0).rotateZ(0.3).rotateY(i * 1.57).translate(0, 0.1 + i * 0.1, 0), LEAF]);
  return parts;
}

/** The rose the snow froze, still in its block of ice. */
function iceRose(): Part[] {
  const ICE = '#cfeaf6', SNOW = '#f6fbff';
  const parts: Part[] = [[tube(0.8, 0.95, 0.12, 0, -0.04, 0, 14), SNOW], [stick(0.022, 0.018, [0, 0.1, 0.18], [0, 0.8, 0.18], 6), LEAF]];
  // A rose of petals before a broken wall of ice, so it can be seen.
  for (let i = 0; i < 9; i++) parts.push([ball(0.08, 0, 0, 0, 1, 0.9, 0.35).translate(0, 0, 0.03 + i * 0.008).rotateX(-0.5).rotateY(i * 2.4).translate(0, 0.86, 0.18), i % 2 ? '#c8203a' : '#e23a52']);
  parts.push([ball(0.055, 0, 0.88, 0.18), '#a8142c'], [ball(0.07, 0.08, 0.5, 0.18, 1.5, 0.3, 0.8), LEAF], [ball(0.07, -0.08, 0.36, 0.18, 1.5, 0.3, 0.8), LEAF_2]);
  for (const [x, z, r, h, lean] of [[0, -0.2, 0.3, 1.25, 0], [-0.3, -0.05, 0.2, 0.95, 0.12], [0.31, -0.06, 0.19, 0.8, -0.14], [-0.42, 0.22, 0.12, 0.45, 0.2], [0.42, 0.22, 0.11, 0.38, -0.2]]) parts.push([new THREE.CylinderGeometry(r * 0.35, r, h, 6).rotateZ(lean).translate(x, h / 2, z), h > 0.9 ? ICE : '#b4dcee']);
  return parts;
}

/** The pieces of the stone tablet that never went back in. */
function shards(): Part[] {
  return [0, 1, 2, 3, 4, 5, 6].map((i): Part => {
    const s = 0.16 + hash01(`shard:${i}`) * 0.2;
    return [new THREE.CylinderGeometry(s, s * 1.1, 0.09, 3 + (i % 3)).rotateX((hash01(`shard:x${i}`) - 0.5) * 0.7).rotateY(i * 2).translate(Math.cos(i * 2.4) * (0.2 + i * 0.13), 0.06, Math.sin(i * 2.4) * (0.2 + i * 0.13)), i % 2 ? '#c9cec6' : '#aeb4ab'];
  });
}

/** A sword left by the golden way, and diamonds at its foot. */
function sword(): Part[] {
  const parts: Part[] = [[box(0.09, 1.05, 0.025, 0, -0.1, 0), IRON], [box(0.36, 0.06, 0.07, 0, 0.93, 0), GOLD], [tube(0.028, 0.028, 0.22, 0, 0.98, 0), DARK_WOOD], [ball(0.045, 0, 1.23, 0), GOLD]];
  for (const [g] of parts) g.rotateZ(0.12);
  for (let i = 0; i < 6; i++) parts.push([new THREE.OctahedronGeometry(0.06 + (i % 3) * 0.018).translate(0.18 + Math.cos(i * 2.4) * 0.14, 0.055, 0.14 + Math.sin(i * 2.4) * 0.14), i % 2 ? '#bfeaf5' : '#eafaff']);
  return parts;
}

/** Death's cane, leaning on the stone. */
function cane(): Part[] {
  return [[stick(0.022, 0.03, [0.1, 0, 0.15], [-0.05, 0.92, 0], 7), DARK_WOOD], [new THREE.TorusGeometry(0.085, 0.028, 6, 12, Math.PI).translate(-0.135, 0.92, 0), DARK_WOOD]];
}

function flask(): Part[] {
  return [[ball(0.1, 0, 0.12, 0, 1, 1.15, 0.5), '#8f969c'], [tube(0.028, 0.035, 0.07, 0, 0.22, 0), '#8f969c'], [tube(0.034, 0.034, 0.03, 0, 0.29, 0), DARK_WOOD], [new THREE.TorusGeometry(0.06, 0.008, 4, 14).translate(0, 0.12, 0.05), '#8a3fd0']];
}

function shovel(): Part[] {
  return [[stick(0.025, 0.022, [0, 0.35, 0], [0.12, 1.3, -0.2], 7), PALE_WOOD], [new THREE.BoxGeometry(0.24, 0.36, 0.03).rotateX(-0.2).translate(-0.02, 0.18, 0.04), '#9a5a3a'], [stick(0.022, 0.022, [0.02, 1.3, -0.2], [0.22, 1.3, -0.2], 6), DARK_WOOD]];
}

export const EMBER_THING_PARTS: Partial<Record<EmberPropKind, () => Part[]>> = {
  hatchStump, stump: () => stump(), well, tradingStand, choppedTree, still, frog, toad, fruitTree: windfall, farmGate, jugs, iceRose, shards, sword, cane, flask, shovel,
};

/** Red fruit under a crown: `n` of them round it, `r` out and `y` up. */
const redFruit = (n: number, r: number, y: number) => (): Part[] => Array.from({ length: n }, (_, i): Part => [ball(0.13, Math.cos(i * 2.4) * r, y + (i % 3) * 0.18, Math.sin(i * 2.4) * r), RED]);

/** The story's living plants (`emberPlants.ts`), and the fruit its trees bear while it is ripe. */
export const EMBER_PLANT_PARTS: Partial<Record<EmberPropKind, () => Part[]>> = { fruitTree, ropeTree, blackFlower };
export const EMBER_PLANT_FRUIT: Partial<Record<EmberPropKind, () => Part[]>> = { fruitTree: manyFruit, ropeTree: redFruit(9, 1.9, 3.35), bigTree: redFruit(16, 3.2, 5.25) };
