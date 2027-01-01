/**
 * emberIsleProps — the things that stand on the island of Ember's Brew:
 * gravestones, Cane's big tree, the bridges, the one-eyed troll and the way
 * into the underworld, the fishing stand, and the gateway with its stone
 * tablet. Each part is a coloured geometry in its own frame (y up, metres,
 * its front along +Z); `EmberIsleLayer` places them and merges them.
 */
import * as THREE from 'three';
import { ferry, plug, ship } from './emberBoatParts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import type { EmberPropKind } from '@/lib/brain/emberIsle/emberIslePlan';
import { EMBER_PLANT_PARTS, EMBER_THING_PARTS } from './emberIsleThings';

export type Part = [geometry: THREE.BufferGeometry, color: string];

const STONE = '#9aa09c', DARK_STONE = '#5d635f', WOOD = '#7a5230', DARK_WOOD = '#4a3420', LEAF = '#3f7d34', LEAF_2 = '#57983f';
const TROLL = '#5f7f4a', CLOTH = '#5a4030', EYE = '#ffe27a', INK = '#0b0710', GLOW = '#8a3fd0', IRON = '#aab3bb', GOLD = '#d9ac3e', BLUE = '#2f63c8';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const tube = (top: number, bottom: number, h: number, x = 0, y = 0, z = 0, sides = 10) => new THREE.CylinderGeometry(top, bottom, h, sides).translate(x, y + h / 2, z);
const ball = (r: number, x: number, y: number, z: number, round = 12, high = 9) => new THREE.SphereGeometry(r, round, high).translate(x, y, z);

/** Where a gravestone's words are cut (m): a plate just proud of the stone, from the turned earth to the cross. */
export const GRAVE_FACE = { width: 0.98, height: 0.53, y: 0.375, z: 0.105 } as const;

/**
 * How far each is drawn towards the eye. The marks are, to lie on the grass, and the gravestones are
 * in the same mesh. No more than it takes: seen from low down, the nudged soil covers the foot of
 * whatever grows in it (pumpkins looked half buried at four times this). Whatever is written on a stone must come further still, or the stone covers it.
 */
export const GROUND_NUDGE = { factor: -1, units: -8 }, BOARD_NUDGE = { factor: -10, units: -40 };

const signpost = (): Part[] => [[tube(0.06, 0.085, 3.2, 0, -0.35, 0, 8), DARK_WOOD], [new THREE.ConeGeometry(0.1, 0.14, 8).translate(0, 2.92, 0), WOOD]];
/** An arm of a signpost: from the post to its point, and the face its words are on (m). */
export const SIGN_ARM = { length: 1.62, height: 0.34, thick: 0.05, top: 2.6, step: 0.4, face: { width: 1.28, height: 0.32, x: 0.78 } } as const;
/** It points along +X, its middle at the origin's height. */
export function signArm(): THREE.BufferGeometry {
  const { length: l, height: h, thick } = SIGN_ARM, s = new THREE.Shape();
  s.moveTo(-0.14, -h / 2); s.lineTo(l - h / 2, -h / 2); s.lineTo(l, 0); s.lineTo(l - h / 2, h / 2); s.lineTo(-0.14, h / 2); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }).translate(0, 0, 0.07);
}

/** The board under a mailbox with its owner's name on both sides (m). */
export const MAIL_BOARD = { width: 0.8, height: 0.2, y: 0.86, z: 0.031 } as const;

/** A mailbox on a post, its little door to the front and its flag up. */
function mailbox(): Part[] {
  return [
    [box(0.09, 1.05, 0.09, 0, -0.25, 0), WOOD],
    [box(MAIL_BOARD.width + 0.05, MAIL_BOARD.height + 0.05, 0.05, 0, MAIL_BOARD.y - MAIL_BOARD.height / 2 - 0.025, 0), DARK_WOOD],
    [box(0.26, 0.14, 0.48, 0, 1, 0.02), '#7d8f9c'],
    [new THREE.CylinderGeometry(0.13, 0.13, 0.48, 14, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0, 1.14, 0.02), '#7d8f9c'],
    [box(0.2, 0.17, 0.02, 0, 1.02, 0.265), '#9db0bd'], [box(0.05, 0.025, 0.03, 0, 1.15, 0.285), '#3a4248'],
    [box(0.015, 0.24, 0.03, 0.14, 1.1, 0.06), '#c8372d'], [box(0.015, 0.08, 0.13, 0.14, 1.28, 0.01), '#c8372d'],
  ];
}

function grave(): Part[] {
  return [
    [box(1.04, 0.75, 0.18, 0, -0.1, 0), STONE],
    [new THREE.CylinderGeometry(0.52, 0.52, 0.18, 18, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0, 0.65, 0), STONE],
    [box(0.07, 0.4, 0.03, 0, 0.66, 0.09), DARK_STONE],
    [box(0.26, 0.07, 0.03, 0, 0.88, 0.09), DARK_STONE],
    [box(1.2, 0.12, 0.4, 0, -0.06, 0), DARK_STONE],
    [box(0.95, 0.14, 1.7, 0, -0.04, 1.1), '#5b4028'],
  ];
}

function bigTree(): Part[] {
  const parts: Part[] = [[tube(0.6, 1.05, 6.5, 0, -0.4, 0, 9), WOOD]];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    parts.push([tube(0.12, 0.5, 1.8, 0, 0, 0, 6).rotateZ(-1.15).translate(0.3, 0, 0).rotateY(a), WOOD]);
    parts.push([tube(0.14, 0.3, 3.2, 0, 0, 0, 6).rotateZ(-0.8).translate(0.2, 5, 0).rotateY(a + 0.5), WOOD]);
    parts.push([ball(2.1 + hash01(`tree:${i}`) * 0.6, Math.cos(a) * 2.5, 7.4 + hash01(`tree:h${i}`), Math.sin(a) * 2.5), i % 2 ? LEAF : LEAF_2]);
  }
  parts.push([ball(2.9, 0, 9.4, 0), LEAF]);
  return parts;
}

export function troll(): Part[] {
  const parts: Part[] = [
    [ball(0.62, 0, 0.95, 0).scale(1, 1, 0.85), TROLL], [tube(0.5, 0.62, 0.45, 0, 0.45, 0), CLOTH],
    [ball(0.36, 0, 1.62, 0.2), TROLL], [ball(0.13, 0, 1.7, 0.5), EYE], [ball(0.055, 0, 1.7, 0.62), INK],
    [box(0.34, 0.05, 0.06, 0, 1.45, 0.52), INK], [ball(0.1, 0, 1.58, 0.57), TROLL],
    // A club to lean on.
    [tube(0.17, 0.07, 1.25, 0.85, 0, 0.35), DARK_WOOD],
  ];
  for (const s of [-1, 1]) {
    parts.push([tube(0.2, 0.24, 0.55, s * 0.28, 0, 0), TROLL], [tube(0.13, 0.17, 0.85, 0, 0, 0).rotateZ(s * 0.35).translate(s * 0.55, 0.55, 0.15), TROLL]);
    parts.push([new THREE.ConeGeometry(0.1, 0.34, 6).rotateZ(-s * 1.2).translate(s * 0.44, 1.7, 0.15), TROLL], [new THREE.ConeGeometry(0.04, 0.14, 5).translate(s * 0.1, 1.5, 0.54), '#efe6cf']);
  }
  return parts;
}

/** How far the river's bed lies below its banks at the cave (m). */
const CAVE_BANK_M = 1.3;

/** The cave the river comes out of, standing on its bed: a mound of rock with a dark mouth, and on the banks the troll's wall of old weapons. */
function underworld(): Part[] {
  const up = CAVE_BANK_M;
  const parts: Part[] = [
    [new THREE.IcosahedronGeometry(3.4, 1).scale(1.3, 1.15, 0.85).translate(0, 0.9, -2.2), DARK_STONE],
    [ball(1.3, -2.9, 1.2, -0.3).scale(1, 1.1, 1), DARK_STONE], [ball(1.2, 3, 1.2, -0.4).scale(1, 1.1, 1), DARK_STONE],
    // The passage: its walls and roof run back into the dark.
    [box(2.9, 3.4, 0.2, 0, -0.3, 0.55), INK],
    [new THREE.TorusGeometry(1.5, 0.3, 6, 16, Math.PI).translate(0, 2, 0.95), STONE],
    [new THREE.TorusGeometry(1.18, 0.05, 5, 20, Math.PI).translate(0, 2, 1.1), GLOW],
  ];
  // Souls in mason jars, stacked one on another, and the troll's piece of chart.
  for (let row = 0; row < 4; row++) for (let i = 0; i < 5 - row; i++) {
    const x = 3.6 + i * 0.3 + row * 0.15, y = up + 0.02 + row * 0.31;
    parts.push([tube(0.12, 0.12, 0.25, x, y, 1.7), ['#9fe8e0', '#c9b4ff', '#b6d8a8', '#e8c48a'][(i + row) % 4]], [tube(0.1, 0.1, 0.045, x, y + 0.25, 1.7), IRON]);
  }
  parts.push([box(0.5, 1.1, 0.06, -3.7, up, 1.7), DARK_WOOD], [box(0.42, 0.52, 0.02, -3.7, up + 0.5, 1.74), '#d8c48f'], [box(0.2, 0.02, 0.01, -3.74, up + 0.78, 1.755), '#8a2f2a'], [box(0.02, 0.24, 0.01, -3.64, up + 0.62, 1.755), '#8a2f2a']);
  for (const s of [-1, 1]) {
    parts.push([box(0.6, 2.6, 0.7, s * 1.5, -0.6, 0.85), STONE], [box(0.06, 2.1, 0.06, s * 1.16, 0, 1.1), GLOW]);
    for (let i = 0; i < 4; i++) {
      const x = s * (3.5 + i * 0.42), lean = (hash01(`blade:${s}:${i}`) - 0.5) * 0.4, h = 1.3 + hash01(`blade:h${s}:${i}`) * 0.6;
      parts.push([box(0.12, h, 0.03).rotateZ(lean).translate(x, up, 1.1), IRON], [box(0.42, 0.07, 0.07, 0, h * 0.72, 0).rotateZ(lean).translate(x, up, 1.1), DARK_WOOD]);
    }
  }
  return parts;
}

function fishingStand(): Part[] {
  const parts: Part[] = [
    [box(3.4, 0.9, 0.7, 0, 0, 0.9), WOOD], [box(3.6, 0.1, 0.9, 0, 0.9, 0.9), DARK_WOOD],
    [box(3.9, 0.1, 2.9, 0, 0, 0).rotateX(0.16).translate(0, 2.45, 0.1), BLUE],
    [box(3.4, 1.9, 0.1, 0, 0, -1.1), WOOD],
  ];
  for (const x of [-1.65, 1.65]) for (const z of [-1.1, 1.25]) parts.push([tube(0.07, 0.07, z < 0 ? 2.65 : 2.3, x, 0, z, 7), DARK_WOOD]);
  // Rods leaning on the side, and the catch on the counter.
  for (let i = 0; i < 3; i++) parts.push([tube(0.012, 0.03, 2.7, 0, 0, 0, 5).rotateZ(0.2 + i * 0.05).translate(2.35, 0, 0.7 - i * 0.4), '#c89a5a']);
  for (let i = 0; i < 3; i++) parts.push([ball(0.12, 0, 0, 0).scale(2.3, 0.6, 1).translate(-0.9 + i * 0.75, 1.07, 0.9), i % 2 ? '#d98a6a' : IRON]);
  return parts;
}

function gateway(): Part[] {
  const parts: Part[] = [[box(5.6, 0.7, 0.8, 0, 4.4, 0), GOLD]];
  for (const s of [-1, 1]) {
    parts.push([box(0.9, 4.6, 0.9, s * 2.3, -0.2, 0), STONE], [new THREE.ConeGeometry(0.62, 1.3, 4).rotateY(Math.PI / 4).translate(s * 2.3, 5.7, 0), BLUE]);
    // The gate's leaves, standing open.
    for (let i = 0; i < 5; i++) parts.push([box(0.07, 3.3, 0.07, s * 1.8, 0.15, -0.3 - i * 0.38), GOLD]);
    for (const y of [0.5, 2.9]) parts.push([box(0.06, 0.09, 1.7, s * 1.8, y, -1.05), GOLD]);
  }
  return parts;
}

/** The tablet's written face (m), just proud of the stone, in the tablet's own frame. */
export const TABLET_FACE = { width: 2.4, height: 2.6 } as const;
const TABLET_LEAN = -0.06;
export const tabletFace = (): THREE.BufferGeometry =>
  new THREE.PlaneGeometry(TABLET_FACE.width, TABLET_FACE.height).translate(0, 0.3 + TABLET_FACE.height / 2, 0.19).rotateX(TABLET_LEAN);

function tablet(): Part[] {
  return [[box(2.7, 3.15, 0.35, 0, -0.1, 0).rotateX(TABLET_LEAN), '#c9cec6'], [box(3.2, 0.3, 0.9, 0, -0.1, 0), STONE]];
}

/** Over the ground, at the middle skep's door (m), and how far it stands out. */
export const HIVE_DOOR: readonly [number, number] = [0.78, 0.36];

/** Three straw skeps on a bench. */
function hive(): Part[] {
  const parts: Part[] = [[box(2.6, 0.08, 0.75, 0, 0.55), WOOD]];
  for (const x of [-1.15, 1.15]) for (const z of [-0.28, 0.28]) parts.push([box(0.09, 0.95, 0.09, x, -0.4, z), DARK_WOOD]);
  for (const x of [-0.85, 0, 0.85]) {
    // Coils of straw, each a little smaller than the one under it.
    for (let i = 0; i < 6; i++) {
      const r = 0.31 * Math.sqrt(1 - (i / 6.2) ** 2);
      parts.push([new THREE.TorusGeometry(r, 0.055, 6, 18).rotateX(Math.PI / 2).translate(x, 0.68 + i * 0.09, 0), i % 2 ? '#c99a45' : '#dbb360']);
    }
    parts.push([new THREE.SphereGeometry(0.29, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.95, 1).translate(x, 0.63, 0), '#c99a45'], [box(0.14, 0.1, 0.1, x, 0.66, 0.32), INK]);
  }
  return parts;
}

function flower(): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7, r = i ? 0.22 : 0, h = 0.42 - 0.05 * i, x = Math.cos(a) * r, z = Math.sin(a) * r;
    parts.push([tube(0.012, 0.016, h + 0.1, x, -0.1, z, 5), LEAF]);
    for (let k = 0; k < 5; k++) parts.push([new THREE.SphereGeometry(0.045, 6, 5).scale(1, 0.5, 1).translate(x + Math.cos(k * 1.257) * 0.055, h, z + Math.sin(k * 1.257) * 0.055), i % 2 ? '#b48ae0' : '#f3efe2']);
    parts.push([new THREE.SphereGeometry(0.035, 6, 5).translate(x, h + 0.015, z), '#f0b429']);
  }
  return parts;
}

/** A blueberry bush, and the berries on it (`emberCropShapes.ts`): in fewer pieces for one further off. */
export const bush = (round?: number, high?: number): Part[] => [[ball(0.42, 0, 0.32, 0, round, high).scale(1, 0.85, 1), LEAF], [ball(0.3, 0.3, 0.26, 0.12, round, high), LEAF_2], [ball(0.28, -0.26, 0.3, -0.14, round, high), LEAF_2]];
export function blueberry(berry: () => THREE.BufferGeometry = () => new THREE.IcosahedronGeometry(0.05, 0)): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4, y = 0.18 + 0.034 * i, r = 0.44 * Math.sqrt(Math.max(0, 1 - ((y - 0.27) / 0.42) ** 2));
    parts.push([berry().translate(Math.cos(a) * r, y, Math.sin(a) * r), '#3a4f9e']);
  }
  return parts;
}

export const EMBER_PROP_PARTS: Partial<Record<EmberPropKind, () => Part[]>> = {
  ...EMBER_THING_PARTS, ship, ferry, plug, mailbox, signpost, grave, underworld, fishingStand, gateway, tablet,
};

/** The living ones, each a mesh of its own (`nature/StoryPlant.tsx`). */
export const EMBER_LIVING_PARTS: Partial<Record<EmberPropKind, () => Part[]>> = { ...EMBER_PLANT_PARTS, bigTree, flower, hive };

/** Colours of the two kinds of bridge: deck and sides. */
export const BRIDGE_COLORS = { stone: [STONE, DARK_STONE], wood: [WOOD, DARK_WOOD] } as const;

/** Coloured parts as one mesh. */
export function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const flat = parts.map(([part, color]) => {
    const g = part.index ? part.toNonIndexed() : part;
    if (g !== part) part.dispose();
    g.deleteAttribute('uv');
    c.set(color);
    const count = g.getAttribute('position').count;
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const merged = mergeGeometries(flat)!;
  for (const g of flat) g.dispose();
  return merged;
}
