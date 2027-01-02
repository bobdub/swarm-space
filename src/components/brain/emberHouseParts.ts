/**
 * emberHouseParts — the houses of Ember's Brew as coloured geometry, drawn
 * from the same numbers the walls and floors underfoot come from
 * (`lib/brain/emberIsle/emberHouses.ts`): x right, y up from the ground
 * floor, z out of the front door. `glow` is what shines: fires and lamps.
 */
import * as THREE from 'three';
import { stairOpensAt, wallSpan, type Furniture, type HouseSite, type Opening } from '@/lib/brain/emberIsle/emberHouses';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import type { Part } from './emberIsleProps';

const STONE = '#8b8f8c', DARK = '#3a2c20', WOOD = '#7a5230', PALE = '#b58a55', SHEET = '#e8e2d0', IRON = '#5a6066', FLAME = '#ff9a3c', LAMP = '#ffd58a';
const JARS = ['#b6d8a8', '#d8c48a', '#c9a0c9', '#a8cfd8'];

/** A box from corner to corner. */
const slab = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const tube = (top: number, bottom: number, h: number, x = 0, y = 0, z = 0, sides = 10) => new THREE.CylinderGeometry(top, bottom, h, sides).translate(x, y + h / 2, z);

/** A stool, its foot going on `deep` metres into ground that slopes. */
export const stoolParts = (deep = 0): Part[] => [[tube(0.2, 0.2, 0.07, 0, 0.62), PALE], [tube(0.05, 0.05, 0.62), DARK], [tube(0.17, 0.19, 0.05 + deep, 0, -deep), DARK]];

/** A piece of furniture about its own middle, facing +z, and what of it shines. */
function furniture(f: Furniture): { parts: Part[]; glow: Part[] } {
  const parts: Part[] = [], glow: Part[] = [];
  const l = f.length ?? 1;
  const jar = (x: number, y: number, z: number, i: number, lying = false) => {
    const g = new THREE.CylinderGeometry(0.07, 0.07, 0.18, 8);
    if (lying) g.rotateZ(Math.PI / 2).rotateY(i);
    parts.push([g.translate(x, y + (lying ? 0.07 : 0.09), z), JARS[i % JARS.length]]);
  };
  switch (f.kind) {
    case 'counter': parts.push([box(l, 1, 0.55), WOOD], [box(l + 0.1, 0.1, 0.7, 0, 1), DARK]); break;
    case 'shelf':
      for (const y of [0.5, 1.1, 1.7]) {
        parts.push([box(l, 0.05, 0.32, 0, y), DARK]);
        for (let i = 0; i < Math.floor(l * 2.2); i++) jar(-l / 2 + 0.25 + i / 2.2, y + 0.05, 0, i + Math.round(y * 3));
      }
      for (const s of [-1, 1]) parts.push([box(0.06, 1.9, 0.34, s * (l / 2)), DARK]);
      break;
    case 'stool': parts.push(...stoolParts()); break;
    case 'table':
      parts.push([box(1.1, 0.07, 1, 0, 0.68), PALE]);
      for (const x of [-0.45, 0.45]) for (const z of [-0.4, 0.4]) parts.push([box(0.07, 0.68, 0.07, x, 0, z), DARK]);
      break;
    case 'chair':
      parts.push([box(0.45, 0.06, 0.45, 0, 0.44), PALE], [box(0.45, 0.55, 0.05, 0, 0.5, -0.2), WOOD]);
      for (const x of [-0.18, 0.18]) for (const z of [-0.18, 0.18]) parts.push([box(0.05, 0.44, 0.05, x, 0, z), DARK]);
      break;
    case 'bed': parts.push([box(1.4, 0.32, 2.1), WOOD], [box(1.3, 0.2, 2, 0, 0.32), SHEET], [box(1.32, 0.22, 1.3, 0, 0.33, 0.35), '#7a4a5a'], [box(0.8, 0.14, 0.35, 0, 0.5, -0.75), '#fffaf0'], [box(1.4, 0.95, 0.08, 0, 0, -1.05), DARK]); break;
    case 'fireplace':
      parts.push([box(0.4, 1.1, 0.7, -0.7), STONE], [box(0.4, 1.1, 0.7, 0.7), STONE], [box(1.8, 0.35, 0.7, 0, 1.1), STONE], [box(2, 0.08, 0.8, 0, 1.45), DARK], [box(1, 1.1, 0.1, 0, 0, -0.3), '#1c1613']);
      for (let i = 0; i < 3; i++) parts.push([new THREE.CylinderGeometry(0.06, 0.07, 0.8, 7).rotateZ(Math.PI / 2 + (i - 1) * 0.12).translate(0, 0.1 + i * 0.09, -0.02), DARK]);
      for (let i = 0; i < 4; i++) glow.push([new THREE.ConeGeometry(0.1, 0.35 + 0.2 * hash01(`flame:${f.x}:${i}`), 6).translate(-0.26 + i * 0.17, 0.45, -0.05), i % 2 ? FLAME : LAMP]);
      break;
    case 'barrel': parts.push([tube(0.3, 0.3, 0.95, 0, 0, 0, 12), WOOD], [tube(0.345, 0.345, 0.5, 0, 0.22, 0, 12), WOOD], [tube(0.355, 0.355, 0.05, 0, 0.25, 0, 12), IRON], [tube(0.355, 0.355, 0.05, 0, 0.64, 0, 12), IRON]); break;
    case 'jars': for (let i = 0; i < 9; i++) jar((hash01(`jar:x${i}`) - 0.5) * 2.4, 0, (hash01(`jar:z${i}`) - 0.5) * 1.6, i, i % 3 > 0); break;
    case 'hide': parts.push([box(1.2, 0.06, 0.06, 0, 1.55), DARK], [box(0.06, 1.55, 0.06, -0.57), DARK], [box(0.06, 1.55, 0.06, 0.57), DARK], [box(0.95, 1.1, 0.05, 0, 0.42), '#8a5a3a'], [box(0.4, 0.45, 0.06, 0.12, 0.75), '#efe6d6']); break;
    case 'bales': parts.push([box(1.5, 0.65, 1.2), '#c9a84e'], [box(0.95, 0.62, 1.1, -0.2, 0.65), '#d6b75e']); break;
    // They stand on a table: black flowers in a jar.
    case 'flowers':
      jar(0, 0.75, 0, 3);
      for (let i = 0; i < 5; i++) parts.push([tube(0.008, 0.008, 0.3, 0, 0, 0, 4).rotateZ((i - 2) * 0.22).translate(0, 0.9, 0), '#3f7d34'], [new THREE.SphereGeometry(0.05, 7, 5).translate((i - 2) * -0.065, 1.21 - Math.abs(i - 2) * 0.02, 0), '#17131c']);
      break;
    case 'basket':
      parts.push([tube(0.3, 0.22, 0.28, 0, 0, 0, 12), PALE]);
      for (let i = 0; i < 12; i++) parts.push([new THREE.SphereGeometry(0.07, 6, 5).translate(Math.cos(i * 2.4) * 0.05 * Math.sqrt(i + 1), 0.3, Math.sin(i * 2.4) * 0.05 * Math.sqrt(i + 1)), '#3a4f9e']);
      break;
    case 'stove':
      parts.push([box(0.95, 0.8, 0.7, 0, 0.1), IRON], [box(1.05, 0.06, 0.8, 0, 0.9), '#3a3f44'], [box(0.5, 0.36, 0.03, 0, 0.3, 0.36), '#23272a'], [tube(0.09, 0.09, 1.9, 0.25, 0.95, -0.22), '#3a3f44'], [tube(0.17, 0.15, 0.05, -0.2, 0.97, 0.05, 14), '#23272a'], [box(0.24, 0.02, 0.03, -0.42, 0.99, 0.05), DARK]);
      for (const x of [-0.4, 0.4]) for (const z of [-0.28, 0.28]) parts.push([box(0.07, 0.1, 0.07, x, 0, z), '#23272a']);
      glow.push([box(0.4, 0.16, 0.02, 0, 0.36, 0.375), FLAME]);
      break;
    // On the counter: a beer that is always full, and the grilled cheese.
    case 'beer': parts.push([tube(0.075, 0.065, 0.2, 0, 1.1, 0, 14), '#e0a030'], [new THREE.SphereGeometry(0.082, 12, 6).scale(1, 0.55, 1).translate(0, 1.31, 0), '#fff6e0'], [new THREE.TorusGeometry(0.055, 0.014, 5, 12).translate(0.1, 1.2, 0), '#d8e4ea']); break;
    case 'sandwich': {
      const half = () => new THREE.CylinderGeometry(0.13, 0.13, 1, 3);
      parts.push([tube(0.2, 0.15, 0.025, 0, 1.1, 0, 18), '#f4f0e6']);
      for (const s of [-1, 1]) for (const [y, h, c] of [[1.135, 0.03, '#c98a3a'], [1.16, 0.018, '#ffc53a'], [1.185, 0.03, '#b8772c']] as const) parts.push([half().scale(1, h, 1).rotateY(s > 0 ? 0 : Math.PI).translate(0, y, s * 0.075), c]);
      break;
    }
    // On its table: the board, a game half played.
    case 'chess':
      parts.push([box(0.6, 0.035, 0.6, 0, 0.75), DARK]);
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        const [x, z] = [(i - 3.5) * 0.066, (j - 3.5) * 0.066];
        if ((i + j) % 2) parts.push([box(0.066, 0.004, 0.066, x, 0.785, z), '#efe3c4']);
        const k = hash01(`chess:${i}:${j}`), home = i < 2 || i > 5;
        if (home ? k > 0.35 : k > 0.92) {
          const c = i < 4 ? '#f6ecd2' : '#2a1c1a', h = i === 0 || i === 7 ? 0.085 : 0.055;
          parts.push([tube(0.011, 0.022, h, x, 0.787, z, 7), c], [new THREE.SphereGeometry(0.016, 7, 5).translate(x, 0.792 + h, z), c]);
        }
      }
      break;
    // On the wall, facing the room: the potion's recipe, the notes of the Song, and Thanatos' hat.
    case 'recipe': case 'notes':
      parts.push([box(0.72, 0.92, 0.03, 0, 1.15), DARK], [box(0.62, 0.82, 0.02, 0, 1.2, 0.02), '#e8d8ac']);
      if (f.kind === 'recipe') {
        parts.push([box(0.4, 0.045, 0.01, 0, 1.9, 0.035), '#4a2c1a']);
        // Corn, honey, wheat and a splash of blueberry.
        ['#e8c24a', '#d98a1e', '#c9a548', '#3a4f9e'].forEach((c, i) => parts.push([new THREE.SphereGeometry(0.035, 8, 6).scale(1, 1, 0.4).translate(-0.22, 1.78 - i * 0.12, 0.035), c], [box(0.3, 0.02, 0.01, 0.05, 1.77 - i * 0.12, 0.035), '#6a4a30']));
      } else for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 5; i++) parts.push([box(0.54, 0.005, 0.01, 0, 1.33 + row * 0.23 + i * 0.026, 0.035), '#6a4a30']);
        for (let i = 0; i < 5; i++) {
          const x = -0.22 + i * 0.11, y = 1.335 + row * 0.23 + 0.026 * Math.floor(hash01(`note:${row}:${i}`) * 5);
          parts.push([new THREE.SphereGeometry(0.017, 7, 5).scale(1.2, 0.9, 0.5).translate(x, y, 0.04), '#1c1210'], [box(0.006, 0.09, 0.008, x + 0.018, y, 0.04), '#1c1210']);
        }
      }
      break;
    case 'hat':
      parts.push([box(0.5, 0.12, 0.03, 0, 1.72), DARK], [new THREE.CylinderGeometry(0.02, 0.02, 0.16, 7).rotateX(Math.PI / 2).translate(0, 1.78, 0.08), PALE]);
      parts.push([tube(0.27, 0.27, 0.025, 0, 1.72, 0.2, 20), '#15121a'], [tube(0.16, 0.15, 0.27, 0, 1.74, 0.2, 18), '#15121a'], [tube(0.163, 0.158, 0.05, 0, 1.755, 0.2, 18), '#6a3fa0'], [new THREE.ConeGeometry(0.035, 0.32, 5).rotateZ(-0.35).translate(0.2, 1.93, 0.2), '#e8e2f2']);
      break;
    // Sue's shed. The bow hangs on the wall with its string and an arrow.
    case 'bow':
      parts.push([new THREE.TorusGeometry(0.75, 0.024, 7, 24, 2.3).rotateZ(-1.15).translate(-0.42, 1.3, 0.05), '#3f5a9a'], [new THREE.TorusGeometry(0.75, 0.032, 7, 6, 0.3).rotateZ(-0.15).translate(-0.42, 1.3, 0.05), '#8a5a3a'], [box(0.008, 1.37, 0.008, -0.114, 0.615, 0.05), '#efe6d6']);
      parts.push([new THREE.CylinderGeometry(0.009, 0.009, 0.9, 6).rotateZ(Math.PI / 2).translate(0.05, 0.42, 0.04), PALE], [new THREE.ConeGeometry(0.025, 0.08, 6).rotateZ(-Math.PI / 2).translate(0.54, 0.42, 0.04), IRON], [box(0.12, 0.05, 0.012, -0.36, 0.395, 0.04), '#c8d0e8']);
      break;
    // The book lies open on its stand.
    case 'spellbook':
      parts.push([tube(0.05, 0.05, 0.85, 0, 0, 0, 8), DARK], [tube(0.16, 0.2, 0.06, 0, 0, 0, 12), DARK], [new THREE.BoxGeometry(0.62, 0.03, 0.46).rotateX(0.35).translate(0, 0.9, 0), WOOD], [new THREE.BoxGeometry(0.58, 0.035, 0.42).rotateX(0.35).translate(0, 0.93, 0.01), '#4a2f7a']);
      for (const s of [-1, 1]) {
        parts.push([new THREE.BoxGeometry(0.26, 0.04, 0.37).rotateZ(s * -0.09).translate(s * 0.135, 0.02, 0).rotateX(0.35).translate(0, 0.94, 0.02), '#f0e4c0']);
        for (let i = 0; i < 6; i++) parts.push([new THREE.BoxGeometry(0.17 + hash01(`spell:${s}:${i}`) * 0.05, 0.004, 0.012).rotateZ(s * -0.09).translate(s * 0.135, 0.044, -0.13 + i * 0.05).rotateX(0.35).translate(0, 0.94, 0.02), i ? '#4a3426' : '#8a2f6a']);
      }
      glow.push([new THREE.OctahedronGeometry(0.035).translate(-0.14, 1.12, 0.05), '#c9a4ff'], [new THREE.OctahedronGeometry(0.025).translate(0.08, 1.2, 0), '#9fe8e0'], [new THREE.OctahedronGeometry(0.02).translate(0.17, 1.09, 0.08), '#ffd58a']);
      break;
    case 'backpack':
      parts.push([box(0.42, 0.52, 0.24), '#8a5a3a'], [new THREE.CylinderGeometry(0.12, 0.12, 0.42, 12).rotateZ(Math.PI / 2).scale(1, 0.8, 1).translate(0, 0.52, 0), '#7a4a2e'], [box(0.32, 0.22, 0.08, 0, 0.06, 0.15), '#9a6a46'], [box(0.05, 0.24, 0.02, -0.11, 0.3, 0.13), '#3a4f9e'], [box(0.05, 0.24, 0.02, 0.11, 0.3, 0.13), '#3a4f9e'], [box(0.3, 0.16, 0.01, 0.02, 0.33, 0.122), '#efe6d6']);
      for (let i = 0; i < 4; i++) parts.push([box(0.014, 0.4, 0.014, -0.12 + i * 0.08, 0.5, -0.05), PALE], [box(0.045, 0.11, 0.012, -0.12 + i * 0.08, 0.82, -0.05), i % 2 ? '#c8d0e8' : '#3a4f9e']);
      break;
    case 'leaves':
      parts.push([box(4.2, 0.04, 0.04, 0, 2.12), DARK]);
      for (let i = 0; i < 9; i++) for (let k = -1; k <= 1; k++) parts.push([new THREE.ConeGeometry(0.1, 0.42, 5).scale(1, 1, 0.35).rotateX(Math.PI).rotateZ(k * 0.2).translate(-1.8 + i * 0.45 + k * 0.07, 1.93, 0), k ? '#8a6a2e' : '#a8843c']);
      break;
  }
  return { parts, glow };
}

/** One leaf of an open door, swung out beside its doorway. */
function doorLeaf(x: number, z: number, half: number, top: number, dir: 1 | -1, broken: boolean): THREE.BufferGeometry {
  const leaf = box(half * 2, top - 0.05, 0.06, half, 0.02, 0);
  // Broken in, it leans against the wall instead of hanging.
  return broken ? leaf.rotateX(-0.16).rotateZ(0.09).translate(x + half + 0.15, 0, z + dir * 0.42) : leaf.rotateY(dir * -1.35).translate(x + half, 0, z + dir * 0.05);
}

/** One floor of a wall in one piece, its openings cut out, so no seam shows in it. */
function wall(s: ReturnType<typeof wallSpan>, y: number, height: number, openings: readonly Opening[]): THREE.BufferGeometry {
  const half = s.length / 2;
  const rect = (o: Opening) => [[o.at - o.half, o.sill], [o.at - o.half, o.top], [o.at + o.half, o.top], [o.at + o.half, o.sill]].map(([a, b]) => new THREE.Vector2(a, b));
  // A doorway is a notch in the foot of the wall.
  const doors = openings.filter((o) => o.sill === 0).sort((a, b) => a.at - b.at);
  const shape = new THREE.Shape([new THREE.Vector2(-half, 0), ...doors.flatMap(rect), new THREE.Vector2(half, 0), new THREE.Vector2(half, height), new THREE.Vector2(-half, height)]);
  for (const o of openings) if (o.sill > 0) shape.holes.push(new THREE.Path(rect(o)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: s.to - s.from, bevelEnabled: false });
  return s.along === 'x' ? g.translate(0, y, s.from) : g.rotateY(-Math.PI / 2).translate(s.to, y, 0);
}

/** A house's walls, floors, roof and furniture. */
export function buildEmberHouse({ house: h, floor, low, steps }: HouseSite): { parts: Part[]; glow: Part[] } {
  const parts: Part[] = [], glow: Part[] = [];
  const { halfW: w, halfD: d, storeyM: H, colors: c } = h;
  const top = h.floors * H;
  parts.push([slab(-w - 0.1, w + 0.1, low - floor - 0.4, -0.08, -d - 0.1, d + 0.1), STONE], [slab(-w, w, -0.08, 0, -d, d), c.floor]);
  for (let level = 0; level < h.floors; level++) {
    const y = level * H;
    for (const side of ['front', 'back', 'left', 'right'] as const) {
      const s = wallSpan(h, side);
      const holes = h.openings.filter((o) => o.side === side && o.level === level);
      const put = (a0: number, a1: number, y0: number, y1: number, proud = 0) => s.along === 'x'
        ? slab(a0, a1, y + y0, y + y1, s.from - proud, s.to + proud) : slab(s.from - proud, s.to + proud, y + y0, y + y1, a0, a1);
      parts.push([wall(s, y, H, holes), c.wall]);
      for (const o of holes) {
        // Frame round the opening, and bars across a window.
        const e = 0.09, [a0, a1] = [o.at - o.half, o.at + o.half];
        parts.push([put(a0 - e, a0, o.sill, o.top, 0.04), c.trim], [put(a1, a1 + e, o.sill, o.top, 0.04), c.trim], [put(a0 - e, a1 + e, o.top, o.top + e, 0.04), c.trim]);
        if (o.sill > 0) parts.push([put(a0 - e, a1 + e, o.sill - e, o.sill, 0.07), c.trim], [put(o.at - 0.025, o.at + 0.025, o.sill, o.top, -0.08), c.trim], [put(a0, a1, 1.47, 1.52, -0.08), c.trim]);
      }
    }
    if (level > 0) {
      // A floor, open over the stairs.
      const s = h.stairs.find((q) => q.level === level - 1)!;
      const [x0, x1] = [stairOpensAt(h, s), s.x + s.run], z1 = s.z + s.width / 2, t = h.wallT;
      const lay = (a: number, b: number, z0: number, z2: number) => parts.push([slab(a, b, y - 0.16, y, z0, z2), c.floor]);
      lay(-w + t, w - t, z1, d - t); lay(-w + t, x0, -d + t, z1); lay(x1, w - t, -d + t, z1);
      parts.push([slab(x0, x1, y + 0.85, y + 0.93, z1, z1 + 0.08), c.trim]);
      for (let x = x0; x <= x1 + 0.01; x += (x1 - x0) / 6) parts.push([slab(x - 0.03, x + 0.03, y, y + 0.85, z1, z1 + 0.08), c.trim]);
    }
  }
  for (const s of h.stairs) {
    const n = Math.round(H / 0.2), y = s.level * H;
    for (let i = 0; i < n; i++) parts.push([slab(s.x + (s.run * i) / n, s.x + (s.run * (i + 1)) / n, y + (H * Math.max(0, i - 1)) / n, y + (H * (i + 0.6)) / n, s.z - s.width / 2, s.z + s.width / 2), i % 2 ? c.trim : c.floor]);
  }
  for (const p of h.partitions) parts.push([slab(p.x0, p.x1, 0, H, p.z0, p.z1), c.wall]);

  // The roof: two slopes meeting over the middle, and the gables under them.
  const over = 0.45, rise = Math.atan2(h.roofM, d), slope = (d + over) / Math.cos(rise);
  for (const s of [-1, 1]) {
    parts.push([new THREE.BoxGeometry(2 * w + 2 * over, 0.16, slope).translate(0, 0.08, slope / 2).rotateX(rise).translate(0, top + h.roofM, 0).rotateY(s < 0 ? Math.PI : 0), c.roof]);
    const gable = new THREE.Shape([new THREE.Vector2(-d, 0), new THREE.Vector2(d, 0), new THREE.Vector2(0, h.roofM)]);
    parts.push([new THREE.ExtrudeGeometry(gable, { depth: h.wallT, bevelEnabled: false }).rotateY(Math.PI / 2).translate(s < 0 ? -w : w - h.wallT, top, 0), c.wall]);
  }

  if (h.porch) {
    const { depth, half, x } = h.porch, z = d + depth;
    parts.push([slab(x - half, x + half, low - floor - 0.4, 0, d, z), c.floor]);
    parts.push([new THREE.BoxGeometry(2 * half + 0.4, 0.1, depth + 0.4).rotateX(0.16).translate(x, H - 0.25, d + depth / 2), c.roof]);
    const door = h.openings.find((o) => o.side === 'front' && o.sill === 0)!;
    for (const px of [-half + 0.1, half - 0.1]) parts.push([box(0.12, H - 0.4, 0.12, x + px, 0, z - 0.1), c.trim]);
    for (const [a, b] of [[x - half + 0.1, door.at - 1], [door.at + 1, x + half - 0.1]]) {
      parts.push([slab(a, b, 0.75, 0.83, z - 0.14, z - 0.06), c.trim]);
      for (let k = a; k <= b + 0.01; k += (b - a) / 5) parts.push([slab(k - 0.03, k + 0.03, 0, 0.75, z - 0.13, z - 0.07), c.trim]);
    }
    for (const [g, color] of furniture({ kind: 'chair', x: 0, z: 0 }).parts) parts.push([g.translate(x + half - 0.9, 0, d + 0.8), color]);
  }
  for (const s of steps) {
    const n = Math.max(2, Math.ceil((floor - s.foot) / 0.18)), drop = s.foot - floor;
    for (let i = 0; i < n; i++) {
      const [a, b] = [s.z + (s.dir * s.len * i) / n, s.z + (s.dir * s.len * (i + 1)) / n];
      parts.push([slab(s.x - s.half, s.x + s.half, drop - 0.4, (drop * (i + 0.5)) / n, Math.min(a, b), Math.max(a, b)), STONE]);
    }
  }
  for (const o of h.openings) if (o.sill === 0) {
    const dir = o.side === 'front' ? 1 : -1;
    parts.push([doorLeaf(o.at, dir * d, o.half, o.top, dir, h.id === 'cane-cottage'), c.trim]);
  }
  for (const f of h.furniture) {
    const place = new THREE.Matrix4().makeTranslation(f.x, (f.level ?? 0) * H, f.z).multiply(new THREE.Matrix4().makeRotationY(((f.turn ?? 0) * Math.PI) / 2));
    const made = furniture(f);
    // Nobody lights a fire in the empty mansion.
    const lit = !!h.lamp;
    if (f.kind === 'fireplace') {
      // Its chimney goes up through the roof.
      made.parts.push([box(0.8, top + h.roofM + 0.7 - 1.45, 0.5, 0, 1.5, -0.1), STONE]);
      if (h.id === 'jill-house') made.parts.push(...painting());
    }
    for (const [g, color] of made.parts) parts.push([g.applyMatrix4(place), color]);
    for (const [g, color] of made.glow) if (lit || f.kind === 'spellbook') glow.push([g.applyMatrix4(place), color]); else g.dispose();
  }
  if (h.lamp) glow.push([new THREE.SphereGeometry(0.13, 12, 8).translate(...h.lamp), LAMP]);
  if (h.lamp) parts.push([tube(0.012, 0.012, H - h.lamp[1], h.lamp[0], h.lamp[1], h.lamp[2], 5), DARK], [slab(h.lamp[0] - 0.05, h.lamp[0] + 0.05, H - 0.12, H, -d + h.wallT, d - h.wallT), c.trim]);
  if (h.id === 'bar-floor') {
    // The traveller's knife, still in the table.
    const t = h.furniture.find((f) => f.kind === 'table')!;
    parts.push([box(0.035, 0.22, 0.012, t.x + 0.1, 0.72, t.z + 0.1), '#c8d0d6'], [box(0.04, 0.12, 0.03, t.x + 0.1, 0.94, t.z + 0.1), DARK]);
  }
  return { parts, glow };
}

/** The sandy shore over Jill's fire, in its cracked frame. */
function painting(): Part[] {
  const at = (w: number, h: number, y: number, z: number, x = 0): THREE.BufferGeometry => box(w, h, 0.03, x, y, z);
  return [
    [at(1.3, 0.85, 1.62, 0.19), DARK], [at(1.14, 0.3, 1.69, 0.21), '#d9bd84'], [at(1.14, 0.17, 1.99, 0.21), '#3f7fa8'], [at(1.14, 0.22, 2.16, 0.21), '#e6a985'], [at(0.02, 0.85, 1.62, 0.215, 0.6), '#b58a55'],
  ];
}
