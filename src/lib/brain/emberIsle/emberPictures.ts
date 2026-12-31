/**
 * emberPictures — the pictures on the walls inside the houses of Ember's Brew:
 * which hangs where. Each is a painting made from the picture MindsGaming chose
 * for a poem (`emberPaintings.ts`), and a click names the poem and its author.
 *
 * A hook is given in its house's own frame (`emberHouses.ts`): along the wall
 * (x, or z on a side wall), and up from its own floor. `emberPictures.test.ts`
 * keeps every picture off the windows, the doors, the furniture and each other.
 */
import { wallSpan, type EmberHouse, type Side } from './emberHouses';
import { EMBER_PAINTINGS, type PaintingId } from './emberPaintings';

export interface Hook {
  work: PaintingId;
  house: string;
  side: Side;
  /** The picture's middle along the wall, and over its floor (m). */
  at: number;
  y: number;
  /** The room it may fill, its frame included (m). */
  max: readonly [number, number];
  level?: number;
  /** It hangs on the chimney over the hearth at this wall. */
  hearth?: true;
}

/** How wide a frame is round its picture, and how far it stands out (m). */
export const FRAME_M = 0.07;
export const FRAME_DEPTH_M = 0.05;

/** A chimney's face is this far in front of its hearth's middle (`emberHouseParts.ts`). */
export const CHIMNEY_M = 0.15;

/** The painted face's size: as large as its room allows, in its own shape. */
export function pictureSize(hook: Hook): { width: number; height: number } {
  const [, , pw, ph] = EMBER_PAINTINGS[hook.work].rect, aspect = pw / ph;
  const [w, h] = hook.max.map((m) => m - 2 * FRAME_M);
  const width = Math.min(w, h * aspect);
  return { width, height: width / aspect };
}

/** Where it hangs in the house's frame: the wall's inner face, and the turn about y that faces the room. */
export function pictureSpot(h: EmberHouse, hook: Hook): { x: number; y: number; z: number; turn: number } {
  const s = wallSpan(h, hook.side), hearth = hook.hearth && h.furniture.find((f) => f.kind === 'fireplace' && f.z === hook.at && (f.x > 0) === (hook.side === 'right'));
  // How far its chimney stands out from the wall.
  const out = hearth ? h.halfW - h.wallT - Math.abs(hearth.x) + CHIMNEY_M : 0;
  const y = (hook.level ?? 0) * h.storeyM + hook.y;
  switch (hook.side) {
    case 'front': return { x: hook.at, y, z: s.from - out, turn: Math.PI };
    case 'back': return { x: hook.at, y, z: s.to + out, turn: 0 };
    case 'left': return { x: s.to + out, y, z: hook.at, turn: Math.PI / 2 };
    case 'right': return { x: s.from - out, y, z: hook.at, turn: -Math.PI / 2 };
  }
}

/** Every picture and its hook. */
export const EMBER_PICTURES: readonly Hook[] = [
  { work: 'thirsty-friend', house: 'bar-floor', side: 'front', at: -2.4, y: 1.7, max: [1.7, 1.3] },
  { work: 'best-sandwich', house: 'bar-floor', side: 'front', at: 2.88, y: 1.7, max: [1.5, 1.5] },
  { work: 'bar-joke', house: 'bar-floor', side: 'right', at: 0.15, y: 1.75, max: [1.7, 1.4] },
  { work: 'the-table', house: 'bar-floor', side: 'left', at: -1.2, y: 2.3, max: [1.5, 1.3], hearth: true },
  { work: 'not-a-dry-well', house: 'jill-house', side: 'right', at: -1.4, y: 1.6, max: [2, 1.4] },
  { work: 'suns-song', house: 'jill-house', side: 'left', at: -2.2, y: 1.6, max: [1.7, 1.5] },
  { work: 'pumpkin-pie', house: 'jill-house', side: 'front', at: -0.9, y: 1.6, max: [1.3, 1.4] },
  { work: 'alerting-the-town', house: 'jill-house', side: 'back', at: 3.4, y: 1.6, max: [2, 1.4] },
  { work: 'essence-of-magic', house: 'jill-house', side: 'back', at: 3.4, y: 1.55, max: [1.7, 1.5], level: 1 },
  { work: 'first-quest', house: 'jill-house', side: 'right', at: -1.5, y: 1.55, max: [1.6, 1.4], level: 1 },
  { work: 'four-or-five', house: 'farm-house', side: 'back', at: -3.7, y: 1.75, max: [2.2, 1.4] },
  { work: 'scarecrow-knows', house: 'farm-house', side: 'back', at: -0.7, y: 1.65, max: [1.7, 1.4] },
  { work: 'blueberry-rasp', house: 'farm-house', side: 'back', at: 4.05, y: 1.6, max: [2, 1.4] },
  { work: 'chicken-has-to-eat', house: 'farm-house', side: 'front', at: 1.72, y: 1.6, max: [1.3, 1.4] },
  { work: 'mountains-hill', house: 'farm-house', side: 'right', at: -1.2, y: 2.1, max: [1.5, 0.9], hearth: true },
  { work: 'spit-in-the-grass', house: 'farm-house', side: 'left', at: 2.4, y: 1.6, max: [1.7, 1.5] },
  { work: 'blueberry-bow', house: 'sue-hut', side: 'back', at: 1.85, y: 1.6, max: [1.7, 1.2] },
  { work: 'perfect-backpack', house: 'sue-hut', side: 'left', at: 1.6, y: 1.5, max: [1.5, 1.3] },
  { work: 'blueberry-crafting', house: 'sue-hut', side: 'right', at: -1.35, y: 1.6, max: [1.4, 1.2] },
  { work: 'let-it-snow', house: 'sue-hut', side: 'back', at: -2.6, y: 1.5, max: [1.1, 1.4] },
  { work: 'arrival-of-magic', house: 'sue-shed', side: 'front', at: 1.42, y: 1.45, max: [1.1, 1.1] },
  { work: 'watchful-throne', house: 'mansion-floor', side: 'left', at: -1.4, y: 2.15, max: [1.6, 1.1], hearth: true },
  { work: 'yellow-bricks', house: 'mansion-floor', side: 'right', at: -1.4, y: 2.15, max: [1.6, 1.1], hearth: true },
  { work: 'eon-death-rested', house: 'mansion-floor', side: 'back', at: 4.9, y: 1.75, max: [3, 1.6] },
  { work: 'mason-jars', house: 'mansion-floor', side: 'front', at: 4.5, y: 1.65, max: [1.5, 1.5] },
  { work: 'fears-plug', house: 'mansion-floor', side: 'front', at: -4.5, y: 1.65, max: [1.5, 1.5] },
  { work: 'cliffs-edge', house: 'mansion-floor', side: 'back', at: 4.9, y: 1.7, max: [3, 1.6], level: 1 },
  { work: 'mended-sword', house: 'mansion-floor', side: 'front', at: 1.5, y: 1.65, max: [1.5, 1.5], level: 1 },
  { work: 'never-ending', house: 'mansion-floor', side: 'back', at: 4.9, y: 1.7, max: [2.8, 1.8], level: 2 },
  { work: 'untold-story', house: 'mansion-floor', side: 'back', at: -5, y: 1.7, max: [2, 1.8], level: 2 },
  { work: 'start-of-the-story', house: 'mansion-floor', side: 'back', at: -5, y: 1.7, max: [2, 1.8], level: 1 },
  { work: 'tree-of-fruit', house: 'well-barn', side: 'back', at: 0.5, y: 1.9, max: [1.6, 1.7] },
  { work: 'traders-deal', house: 'well-barn', side: 'front', at: 2.35, y: 1.7, max: [1.5, 1.5] },
  { work: 'watering-hole', house: 'cane-cottage', side: 'back', at: -1.6, y: 1.55, max: [1.5, 1.4] },
  { work: 'known-trail', house: 'cane-cottage', side: 'front', at: 0.1, y: 1.55, max: [1.7, 1.3] },
  { work: 'the-egg', house: 'cane-cottage', side: 'right', at: -0.8, y: 2.2, max: [1.3, 1.15], hearth: true },
  { work: 'day-fishing', house: 'cane-cottage', side: 'left', at: -1.4, y: 1.68, max: [1.5, 1.3] },
  { work: 'poetic-variables', house: 'poe-cabin', side: 'back', at: -0.6, y: 1.65, max: [2.3, 1.4] },
  { work: 'raven-of-pirates', house: 'poe-cabin', side: 'back', at: 2.3, y: 1.6, max: [2, 1.4] },
  { work: 'the-song', house: 'poe-cabin', side: 'left', at: -1.4, y: 1.7, max: [1.5, 1.4] },
  { work: 'ice-and-fire', house: 'poe-cabin', side: 'front', at: -0.8, y: 1.6, max: [1.7, 1.4] },
  { work: 'locket-weeps', house: 'poe-cabin', side: 'right', at: -1.2, y: 2.25, max: [1.2, 1.25], hearth: true },
];
