/**
 * emberIslePlan — the village of Ember's Brew (MindsGaming, Wattpad) traced
 * on its island: each place, road and stream of the story's map.
 *
 * The plan is written in the units of that map (x to the right, y down, the
 * dragon's mountain off the top), spread over the whole continent between the
 * places (`over`) and laid at `PLACE_METRES_PER_UNIT` inside each (`SPREAD`),
 * its top towards the mountain. The mountain itself, with Ember's Throne, is the
 * dragons' roost at the land's far south (`dragons.ts`); the golden path runs from the gate to the roost's rock. Roads, fields and
 * water are marks on the ground, with a signpost at each place; the houses stand on their outlines here
 * (`emberHouses.ts`). The water is not real.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { starboardOf, travel } from '../sea/greatCircle';
import { EMBER_ISLE_CENTRE } from './emberIsleSite';

export type PlanPoint = readonly [x: number, y: number];
export type TraceKind = 'road' | 'path' | 'water' | 'building' | 'field' | 'gold';

export interface Trace {
  id: string;
  kind: TraceKind;
  /** The line's points in plan units; a curve runs through them unless `straight`. */
  points: readonly PlanPoint[];
  widthM: number;
  closed?: boolean;
  straight?: boolean;
  /** Water: how deep it is in the middle (m), and where it widens (`emberWater.ts`). */
  depthM?: number;
  pools?: readonly { at: readonly [right: number, north: number]; longM: number; widthM: number; depthM: number }[];
}

/** `signed` while only a signpost can show where it is: each comes down once the place itself stands there. */
export interface EmberPlace { id: string; label: string; at: PlanPoint; signed?: true }

/** At a place the plan keeps the size people and houses have. */
export const PLACE_METRES_PER_UNIT = 0.24;
/**
 * Between the places the map is laid evenly over the whole land, coast to coast and from the far shore to the gate
 * before the mountain (the owner, 1 January 2027: "a village that conforms to the map we drew from the book").
 */
const ACROSS_M = 0.88, DOWN_M = 1.15;
/** The point of the plan at the land's middle line, how far left of the frame's middle that is (m), and the plan's height there. */
const MIDDLE: PlanPoint = [595, 627], LEFT_M = 20;
/** Metres right and north of the frame's middle for a point of the plan, before the places are drawn together. */
const over = ([x, y]: PlanPoint): [number, number] => [(x - MIDDLE[0]) * ACROSS_M - LEFT_M, (MIDDLE[1] - y) * DOWN_M];

/**
 * The places, each an ellipse of the plan [x, y, half width, half height]. Inside one, everything lies as far apart
 * in metres as it was built to. In the ring round it the ground catches up, so lines run on without a break and never
 * cross where they did not. Houses, bridges and all that belongs together must be inside one, and no two overlap (tested).
 */
export const SPREAD: readonly (readonly [x: number, y: number, a: number, b: number])[] = [
  [436, 380, 134, 105], // the scarecrow's: well, mansion, barn and Little Ember's grave
  [728, 395, 74, 70], // Toad's bridge and the stumps
  [946, 436, 20, 18], // the turn to the lake
  [904, 515, 26, 26], // the rope tree and its shore
  [778, 526, 34, 22], // the fishing stand and its shore
  [743, 600, 85, 38], // Sue's
  [500, 572, 70, 58], // Nate's stand and the tobacco
  [392, 645, 20, 20], // the turn to the farm
  [429, 779, 125, 88], // the farm
  [245, 652, 100, 75], // Frog's bridge and the chopped tree
  [194, 541, 24, 24], // the Tree of Fruit
  [98, 768, 58, 74], // Cane's and the still
  [212, 908, 46, 38], // Poe and Rose's
  [750, 802, 34, 26], // the honey bees
  [985, 738, 145, 104], // Potions of Ale, Jill's and the ship
  [950, 130, 62, 62], // the gate
];
/** The ring reaches this many times as far as the place itself; less where another place is nearer (`outer`). */
const RING = 1.7;
/** Shares of the way from the places' middles at which two ellipses would touch: how far `i` may reach. */
const outer = SPREAD.map(([x, y, a, b], i) => SPREAD.reduce((m, [u, v, c, d], j) => {
  if (i === j) return m;
  const l = Math.hypot(u - x, v - y), [dx, dy] = [(u - x) / l, (v - y) / l];
  // Half widths of both across the line between them.
  const [p, q] = [Math.hypot(a * dx, b * dy), Math.hypot(c * dx, d * dy)];
  return Math.min(m, 1 + ((l / (p + q)) - 1) * 0.98);
}, RING));
/** Earth-local tangent at the island's middle, towards the dragons' roost (the South Pole). */
export const EMBER_ISLE_NORTH: Vec3 = (() => {
  const [x, y, z] = EMBER_ISLE_CENTRE;
  const l = Math.hypot(x, z);
  return [(x * y) / l, -l, (z * y) / l];
})();
/** To the plan's right, over the ground at the middle. */
export const EMBER_ISLE_RIGHT = starboardOf(EMBER_ISLE_CENTRE, EMBER_ISLE_NORTH);
const RIGHT = EMBER_ISLE_RIGHT;

/** Earth-local unit normal `right` and `north` metres from the island's middle. */
export function emberIsleNormal(right: number, north: number): Vec3 {
  const d = Math.hypot(right, north);
  if (d < 1e-9) return EMBER_ISLE_CENTRE;
  const t = [0, 1, 2].map((i) => (RIGHT[i] * right + EMBER_ISLE_NORTH[i] * north) / d) as Vec3;
  return travel(EMBER_ISLE_CENTRE, t, d);
}

/** Metres right of and north of the island's middle for a point of the plan. */
export function planMetres(p: PlanPoint): [number, number] {
  for (let i = 0; i < SPREAD.length; i++) {
    const [cx, cy, a, b] = SPREAD[i];
    const [x, y] = [p[0] - cx, p[1] - cy], d = Math.hypot(x / a, y / b);
    if (d >= outer[i]) continue;
    const [mx, mz] = over([cx, cy]), k = PLACE_METRES_PER_UNIT / Math.max(1, d);
    const edge: [number, number] = [mx + x * k, mz - y * k];
    if (d <= 1) return edge;
    // In the ring, straight out from the place's edge to where the open land begins.
    const [ox, oz] = over([cx + (x * outer[i]) / d, cy + (y * outer[i]) / d]), t = (d - 1) / (outer[i] - 1);
    return [edge[0] + (ox - edge[0]) * t, edge[1] + (oz - edge[1]) * t];
  }
  return over(p);
}
/** The point of the plan at these metres right of and north of the middle: found by halving, for the few that are laid out in metres. */
export function planPoint([right, north]: readonly [number, number]): PlanPoint {
  let best: PlanPoint = MIDDLE, off = Infinity;
  const near = (p: PlanPoint) => { const m = planMetres(p), d = Math.hypot(m[0] - right, m[1] - north); if (d < off) { off = d; best = p; return true; } return false; };
  // From where it would be without the places, which draw it in by less than their own ring.
  near([MIDDLE[0] + (right + LEFT_M) / ACROSS_M, MIDDLE[1] - north / DOWN_M]);
  for (let step = 32; step > 1e-8;) {
    const [x, y] = best;
    let better = false;
    for (let k = 0; k < 16; k++) if (near([x + Math.cos((k * Math.PI) / 8) * step, y + Math.sin((k * Math.PI) / 8) * step])) better = true;
    if (!better) step /= 2;
  }
  return best;
}

export const planNormal = (p: PlanPoint): Vec3 => emberIsleNormal(...planMetres(p));

/** The village's named places: a spot beside each, clear of the road. */
export const EMBER_PLACES: readonly EmberPlace[] = [
  { id: 'throne-road', label: "To Ember's Throne", at: [915, 140] },
  { id: 'tablet', label: 'Stone tablet', at: [988, 146] },
  { id: 'jill', label: "Jill's house", at: [889, 748] },
  { id: 'bar', label: 'Potions of Ale', at: [955, 662] },
  { id: 'bartender', label: "Bartender's grave", at: [1028, 726] },
  { id: 'lake', label: 'The lake', at: [860, 520] },
  { id: 'ship', label: "Cliff's ship", at: [1068, 706] },
  { id: 'ferry', label: 'The ferry', at: [255, 704] },
  { id: 'fishing-stand', label: 'Fishing stand', at: [752, 535] },
  { id: 'toad-bridge', label: "Toad's bridge", at: [735, 395] },
  { id: 'stump', label: 'The stump', at: [682, 419] },
  { id: 'pumpkins', label: 'Pumpkin patch', at: [587, 394] },
  { id: 'scarecrow', label: 'Scarecrow', at: [484, 368] },
  { id: 'well', label: 'Well of Souls', at: [462, 398] },
  { id: 'mansion', label: "Scarecrow's mansion", at: [425, 322] },
  { id: 'barn', label: 'Barn', at: [345, 303] },
  { id: 'ember-grave', label: "Little Ember's grave", at: [512, 335] },
  { id: 'sue', label: "Sue's hut", at: [668, 588] },
  { id: 'graves', label: 'Jack and Sue', at: [806, 588] },
  { id: 'blueberries', label: 'Blueberry patch', at: [609, 601] },
  { id: 'stand', label: "Nate's stand", at: [466, 612] },
  { id: 'farm', label: "Farmer Bill's farm", at: [438, 738] },
  { id: 'frog-bridge', label: "Frog's bridge", at: [325, 610] },
  { id: 'underworld', label: 'The underworld', at: [262, 612] },
  { id: 'forest-path', label: 'Forest path', at: [248, 590] },
  { id: 'chopped-tree', label: 'Chopped tree', at: [205, 603] },
  { id: 'still', label: 'The still', at: [132, 722] },
  { id: 'cane', label: "Cane's cottage", at: [122, 818] },
  { id: 'cane-grave', label: "Cane's grave", at: [103, 757] },
  { id: 'corn', label: 'Corn and wheat', at: [205, 775] },
  { id: 'cabin', label: "Poe and Rose's cabin", at: [214, 890] },
  { id: 'fruit-tree', label: 'The Tree of Fruit', at: [206, 548] },
  { id: 'pasture', label: "Jill's cows", at: [908, 788] },
  { id: 'rope-tree', label: 'The rope', at: [905, 521] },
  { id: 'bees', label: 'Honey bees', at: [766, 800] },
];

/** The scarecrow's own spot, and what it looks towards (`nature/scarecrowSite.ts`). */
export const EMBER_SCARECROW: { at: PlanPoint; watches: PlanPoint } = { at: [480, 386], watches: [605, 392] };

/** Where Cliff's ship lies, behind the bar and next to the grave, and how deep the water is there (m). */
export const EMBER_SHIP: PlanPoint = [1094, 690];
export const EMBER_SHIP_DEPTH_M = 1.9;

export type EmberPropKind = 'grave' | 'bigTree' | 'troll' | 'underworld' | 'fishingStand' | 'gateway' | 'tablet' | 'hive' | 'flower' | 'blueberry'
  | 'hatchStump' | 'stump' | 'well' | 'tradingStand' | 'choppedTree' | 'still' | 'frog' | 'toad' | 'cow' | 'wolf' | 'fruitTree' | 'ropeTree'
  | 'farmGate' | 'jugs' | 'blackFlower' | 'iceRose' | 'shards' | 'sword' | 'cane' | 'flask' | 'shovel' | 'ship' | 'ferry' | 'plug' | 'mailbox' | 'signpost';

/** What stands on the island (`components/brain/emberIsleProps.ts`). `turn` is from facing down the plan, anticlockwise (radians). */
export interface EmberProp {
  id: string; kind: EmberPropKind; at: PlanPoint; turn?: number; clearM: number;
  /** Whose mailbox it is; or who lies in a grave, and the words said over it in *Embers Brew* (MindsGaming's: never change them; the others have none there). */
  words?: readonly string[];
  name?: string;
}

/** The honey bees, up the trail from Farmer Bill's to the bar, and the flowers they fly to. */
export const EMBER_HIVE: PlanPoint = [742, 800];
export const EMBER_BEE_FLOWERS: readonly PlanPoint[] = Array.from({ length: 14 }, (_, i): PlanPoint => {
  // Behind and beside the hives, off the trail.
  const a = Math.PI * (0.95 + (1.1 * i) / 13), r = 11 + ((i * 7) % 5) * 2.4;
  return [EMBER_HIVE[0] + Math.cos(a) * r, EMBER_HIVE[1] + Math.sin(a) * r];
});

/** The blueberry patch, between Nate's stand and Sue's: its corners, and where its bushes stand in two rows of six. */
const BLUEBERRIES: readonly [PlanPoint, PlanPoint] = [[584, 590], [634, 612]];
const blueberryAt = (column: number, row: number): PlanPoint => {
  const [[x0, z1], [x1, z0]] = [planMetres(BLUEBERRIES[0]), planMetres(BLUEBERRIES[1])];
  return planPoint([x0 + ((x1 - x0) * (column + 0.5)) / 6, z1 + ((z0 - z1) * (row + 0.5)) / 2]);
};

/**
 * Where mushrooms grow: by the still, where the paths to the forest and the cabin start, and at the cabin's door.
 * They are living, evolved ones (`evolution/spores.ts`), so nothing is put there. Moving one founds another history.
 */
export const EMBER_MUSHROOMS: readonly PlanPoint[] = [[126, 724], [184, 647], [232, 615], [176, 712], [181, 893]];

export const EMBER_PROPS: readonly EmberProp[] = [
  // The bartender lies behind the bar, where the overgrown trail starts and the ship docks.
  { id: 'jack', kind: 'grave', at: [775, 584], clearM: 1.5, name: 'Jack',
    words: ['"A myth, a myth, here lies Jack,', 'The best craftsman, who had my back."'] },
  { id: 'sue', kind: 'grave', at: [785, 584], clearM: 1.5, name: 'Sue' },
  { id: 'bartender', kind: 'grave', at: [1044, 714], clearM: 1.5, name: 'The Bartender',
    words: ['"Here\'s to the bartender, who gave me a beer,', 'When all I needed was water near!"'] },
  { id: 'cane', kind: 'grave', at: [88, 768], clearM: 1.5, name: 'Cane',
    words: ['"A myth, a myth,', 'Here lies Cane with a stick,', 'His tea I never did sip."'] },
  { id: 'little-ember', kind: 'grave', at: [527, 335], clearM: 1.5, name: 'Little Ember' },
  { id: 'roses-father', kind: 'grave', at: [246, 918], turn: Math.PI, clearM: 1.5, name: "Rose's Father" },
  { id: 'cane-tree', kind: 'bigTree', at: [66, 760], clearM: 5 },
  { id: 'troll', kind: 'troll', at: [285, 636], clearM: 1.5 },
  // Under the bridge, behind the troll: the river comes out of it.
  { id: 'underworld', kind: 'underworld', at: [285, 617.5], clearM: 5 },
  // These three stand on the bed of their water (`emberBoats.ts`).
  { id: 'ship', kind: 'ship', at: EMBER_SHIP, turn: -0.156, clearM: 7 },
  { id: 'ferry', kind: 'ferry', at: [276.5, 704], turn: -0.2, clearM: 3 },
  { id: 'plug', kind: 'plug', at: [840, 478], clearM: 2 },
  { id: 'fishing-stand', kind: 'fishingStand', at: [775, 528], turn: Math.PI * 0.8, clearM: 4 },
  // At the island's end of the way to the throne: the dragons strike only round their mountain.
  { id: 'gateway', kind: 'gateway', at: [945, 116], clearM: 4 },
  // On the left as you come back out of the gate, with a place to sit next to it.
  { id: 'tablet', kind: 'tablet', at: [976, 130], clearM: 2 },
  { id: 'tablet-stump', kind: 'stump', at: [986, 134], clearM: 1.2 },
  { id: 'hive', kind: 'hive', at: EMBER_HIVE, clearM: 2.5 },
  ...EMBER_BEE_FLOWERS.map((at, i): EmberProp => ({ id: `bee-flower-${i}`, kind: 'flower', at, turn: i * 2.4, clearM: 0.5 })),
  // Where Ember hatched in the kettle, and the stump beside it: at the edge of the pumpkins, before Toad's bridge and the lake.
  { id: 'hatch-stump', kind: 'hatchStump', at: [692, 411], clearM: 2 },
  { id: 'second-stump', kind: 'stump', at: [702, 416], clearM: 1.5 },
  { id: 'well', kind: 'well', at: [483, 405], turn: 0.5, clearM: 2.5 },
  { id: 'black-flower', kind: 'blackFlower', at: [473, 379], clearM: 0.8 },
  { id: 'wolf', kind: 'wolf', at: [489, 379], turn: 0.9, clearM: 1 },
  { id: 'nates-stand', kind: 'tradingStand', at: [488, 614], clearM: 3 },
  { id: 'chopped-tree', kind: 'choppedTree', at: [196, 600], turn: 2.8, clearM: 4 },
  { id: 'still', kind: 'still', at: [116, 716], turn: 0.6, clearM: 3 },
  { id: 'fruit-tree', kind: 'fruitTree', at: [186, 536], clearM: 6 },
  { id: 'rope-tree', kind: 'ropeTree', at: [903, 512], turn: -Math.PI * 0.62, clearM: 3 },
  { id: 'frog', kind: 'frog', at: [306, 617], turn: 0.7, clearM: 1 },
  { id: 'toad', kind: 'toad', at: [742, 401], turn: -0.6, clearM: 1 },
  ...([[893, 812, 0.4], [921, 812, 2.2], [945, 815, -1.1], [908, 826, 1.5]] as const).map(([x, y, turn], i): EmberProp => ({ id: `cow-${i}`, kind: 'cow', at: [x, y], turn, clearM: 1.6 })),
  { id: 'farm-gate', kind: 'farmGate', at: [411, 722], clearM: 2.5 },
  { id: 'jugs', kind: 'jugs', at: [447, 770], clearM: 0.8 },
  { id: 'ice-rose', kind: 'iceRose', at: [228, 893], turn: Math.PI, clearM: 1.2 },
  { id: 'shovel', kind: 'shovel', at: [221, 905], clearM: 0.6 },
  { id: 'shards', kind: 'shards', at: [968, 134], clearM: 1.2 },
  { id: 'death-cane', kind: 'cane', at: [92, 767], clearM: 0.5 },
  { id: 'flask', kind: 'flask', at: [1047, 716], clearM: 0.5 },
  ...([[953, 176, 0.3], [974, 158, -0.4], [943, 150, 0.8], [929, 132, 2]] as const).map(([x, y, turn], i): EmberProp => ({ id: `sword-${i}`, kind: 'sword', at: [x, y], turn, clearM: 0.5 })),
  // One by the front door of each house, for whoever the story says lives there: nobody does in the shed and the barn.
  ...([
    ['bar', 981, 654, 'up', 'Potions of Ale'], ['jill', 936, 763, 'down', 'Jill'], ['farm', 438, 759, 'up', 'Farmer Bill'], ['sue', 703, 606, 'down', 'Sue'],
    ['mansion', 405, 382, 'down', 'The Scarecrow'], ['cane', 87, 795, 'up', 'Cane'], ['cabin', 205, 897, 'up', 'Poe & Rose'],
  ] as const).map(([id, x, y, faces, name]): EmberProp => ({ id: `mailbox-${id}`, kind: 'mailbox', at: [x, y], turn: faces === 'up' ? Math.PI : 0, clearM: 0.8, name })),
  // At the crossings: where each arm points and how far the books say it is are in `emberSigns.ts`.
  ...([['forest', 214, 645], ['farm', 386, 652], ['sue', 709, 627], ['bar', 937, 653], ['lake', 943, 441], ['stump', 680, 447], ['well', 456, 433]] as const)
    .map(([id, x, y]): EmberProp => ({ id: `signpost-${id}`, kind: 'signpost', at: [x, y], clearM: 1.4 })),
  // The last two bushes, beside the tobacco.
  ...([[456, 574], [469, 588]] as const).map(([x, y], i): EmberProp => ({ id: `last-bush-${i}`, kind: 'blueberry', at: [x, y], turn: i * 2, clearM: 0.9 })),
  // Two rows of bushes in the blueberry patch.
  ...Array.from({ length: 12 }, (_, i): EmberProp => ({ id: `blueberry-${i}`, kind: 'blueberry', at: blueberryAt(i % 6, Math.floor(i / 6)), turn: i * 1.9, clearM: 0.9 })),
];

export interface EmberBridge {
  id: string;
  look: 'stone' | 'wood';
  /** Its middle, over the water, and a point the way across leads towards. */
  at: PlanPoint;
  towards: PlanPoint;
  halfM: number;
  widthM: number;
  /** Height of the deck over the ground at the middle (m). */
  crownM: number;
}

export const EMBER_BRIDGES: readonly EmberBridge[] = [
  { id: 'frog-bridge', look: 'stone', at: [285, 633], towards: [430, 641], halfM: 8, widthM: 4.6, crownM: 2.7 },
  { id: 'toad-bridge', look: 'wood', at: [724, 420], towards: [800, 408], halfM: 4, widthM: 2.4, crownM: 0.9 },
];

/** Height of a bridge's deck over the ground, `along` metres from its middle. */
export const bridgeRise = (b: EmberBridge, along: number): number => b.crownM * (0.5 + 0.5 * Math.cos((Math.PI * along) / b.halfM));

/** The pumpkin patch, from the scarecrow to the stump: its corners, and the fence behind it and at its far end. */
const PUMPKINS: readonly [PlanPoint, PlanPoint] = [[462, 352], [622, 387]];
function pumpkinFence(): readonly PlanPoint[] {
  const [[, north], [east, south]] = PUMPKINS.map(planMetres), west = planMetres([511, 352])[0];
  return ([[west, north + 1.2], [east + 1, north + 1.2], [east + 1, south]] as const).map(planPoint);
}

/** Rail fences: posts and two rails along each line, open where the line is. */
export const EMBER_FENCES: readonly { id: string; points: readonly PlanPoint[] }[] = [
  { id: 'pasture', points: [[899, 797], [850, 806], [858, 846], [972, 830], [962, 784], [918, 793]] },
  { id: 'pumpkins', points: pumpkinFence() },
  { id: 'farm-west', points: [[402, 722], [338, 722], [338, 838], [396, 838]] },
  { id: 'farm-east', points: [[420, 722], [520, 722], [520, 800]] },
  { id: 'jack-and-sue', points: [[767, 594], [767, 575], [793, 575], [793, 594]] },
  { id: 'little-ember', points: [[518, 342], [518, 327], [536, 327], [536, 342]] },
];

/** Where Farmer Bill's hens live (`land/chickens.ts`). */
export const EMBER_FARM_NEST: PlanPoint = [365, 800];

const rect = (x: number, y: number, w: number, h: number): readonly PlanPoint[] =>
  [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
const ring = (x: number, y: number, rx: number, ry: number): readonly PlanPoint[] =>
  Array.from({ length: 12 }, (_, i): PlanPoint => [x + Math.cos((i * Math.PI) / 6) * rx, y + Math.sin((i * Math.PI) / 6) * ry]);
const building = (id: string, x: number, y: number, w: number, h: number): Trace =>
  ({ id, kind: 'building', points: rect(x, y, w, h), widthM: 0.5, closed: true, straight: true });
/** Square on the ground between two corners, top left and bottom right, wherever those lie. */
const field = (id: string, from: PlanPoint, to: PlanPoint): Trace => {
  const [[x0, z1], [x1, z0]] = [planMetres(from), planMetres(to)];
  return { id, kind: 'field', points: [[x0, z1], [x1, z1], [x1, z0], [x0, z0]].map((m) => planPoint([m[0], m[1]])), widthM: 0.6, closed: true, straight: true };
};

/** Drawn in this order, so a road lies over the water it crosses. */
export const EMBER_TRACES: readonly Trace[] = [
  // Out of the cave behind the troll, under Frog's bridge and down to the shore: above the cave it runs underground.
  { id: 'frog-stream', kind: 'water', widthM: 3.5, depthM: 0.95, points: [[285, 619], [285, 646], [272, 740], [300, 880], [285, 965], [180, 1015], [0, 1045], [-200, 1060], [-420, 1065]] },
  // It widens behind the bar, where Cliff's ship lies.
  { id: 'bar-stream', kind: 'water', widthM: 3.5, depthM: 0.95, pools: [{ at: planMetres(EMBER_SHIP), longM: 6, widthM: 8.4, depthM: EMBER_SHIP_DEPTH_M }], points: [[1070, 430], [1066, 520], [1086, 610], [1094, 690], [1080, 775], [1062, 860], [1090, 945], [1200, 1000], [1380, 1030], [1590, 1040]] },
  { id: 'lake', kind: 'water', widthM: 3, depthM: 4, closed: true, points: ring(840, 478, 78, 36) },
  { id: 'lake-stream', kind: 'water', widthM: 2.6, depthM: 0.8, points: [[764, 474], [736, 440], [712, 400], [690, 335], [610, 304], [520, 300], [440, 282], [330, 273], [200, 276], [100, 288], [20, 306], [-50, 324]] },
  field('corn-field', [152, 787], [240, 860]),
  // The scarecrow stands among them, and a few lie by the way up to the throne, where a left leads to the lake.
  field('pumpkin-field', ...PUMPKINS),
  field('road-pumpkins', [895, 377], [935, 397]),
  field('blueberry-field', BLUEBERRIES[0], BLUEBERRIES[1]),
  field('tobacco-field', [463, 531], [547, 581]),
  { id: 'main-road', kind: 'road', widthM: 4, points: [[60, 640], [180, 630], [285, 633], [430, 641], [560, 640], [760, 641], [955, 640], [990, 642]] },
  { id: 'throne-road', kind: 'road', widthM: 3, points: [[955, 640], [980, 530], [960, 440], [950, 392], [985, 350], [1022, 310], [985, 270], [945, 235], [965, 180], [945, 112]] },
  { id: 'farm-lane', kind: 'path', widthM: 2.4, points: [[400, 638], [400, 690], [430, 762]] },
  { id: 'mushroom-path', kind: 'path', widthM: 2, points: [[165, 632], [170, 700], [150, 745], [100, 795]] },
  { id: 'forest-path', kind: 'path', widthM: 2, points: [[225, 632], [224, 545], [290, 480], [360, 445], [445, 420]] },
  { id: 'lake-path', kind: 'path', widthM: 2, points: [[958, 430], [880, 408], [800, 408], [722, 420], [640, 446], [560, 446], [490, 436], [445, 420]] },
  { id: 'cabin-path', kind: 'path', widthM: 1.8, points: [[168, 706], [176, 765], [188, 800], [189, 850], [197, 894]] },
  { id: 'yellow-bricks', kind: 'gold', widthM: 2.2, points: [[966, 184], [958, 150], [945, 112], [936, 78]] },
  // From the gate over the empty land and up the mountain, as far as the bare rock under the throne.
  { id: 'golden-path', kind: 'gold', widthM: 2.2, points: [[936, 78], [900, 20], [850, -40], [790, -90], [740, -150], [690, -200], [658, -233]] },
  { id: 'sue-path', kind: 'path', widthM: 2, points: [[694, 638], [695, 603]] },
  { id: 'sons-trail', kind: 'path', widthM: 1.2, points: [[460, 800], [560, 850], [690, 838], [800, 800], [920, 775], [1012, 745], [1022, 714]] },
  building('bar-floor', 990, 683, 62, 40),
  building('farm-house', 430, 792, 50, 36),
  building('sue-hut', 695, 588, 30, 24),
  building('sue-shed', 745, 590, 20, 16),
  building('mansion-floor', 425, 356, 68, 40),
  building('jill-house', 925, 732, 44, 32),
  building('well-barn', 356, 334, 30, 24),
  building('cane-cottage', 88, 815, 36, 28),
  building('poe-cabin', 200, 919, 40, 30),
];

/** A trace as ground points about `stepM` apart, in metres right and north of the middle. */
export function traceLine(t: Trace, stepM = 2): [number, number][] {
  // A curve is drawn on the plan and laid on the ground point by point, so it keeps its shape at every place.
  const p = t.straight ? t.points.map(planMetres) : t.points;
  const lay = t.straight ? (q: PlanPoint): [number, number] => [q[0], q[1]] : planMetres;
  const n = p.length;
  const get = (i: number) => (t.closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  const out: [number, number][] = [];
  const legs = t.closed ? n : n - 1;
  for (let i = 0; i < legs; i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    // Catmull-Rom through the points, or the straight side of a building.
    const at = (u: number): [number, number] => {
      const mix = (j: 0 | 1) => t.straight
        ? b[j] + (c[j] - b[j]) * u
        : 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u);
      return lay([mix(0), mix(1)]);
    };
    // The ground stretches more in some spots than in others: a stretch that is still too long is halved.
    const steps = Math.max(1, Math.ceil((Math.hypot(c[0] - b[0], c[1] - b[1]) * (t.straight ? 1 : PLACE_METRES_PER_UNIT)) / stepM));
    const walk = (u: number, from: [number, number], v: number, to: [number, number]) => {
      if (v - u > 1e-4 && Math.hypot(to[0] - from[0], to[1] - from[1]) > stepM * 1.001) {
        const mid = at((u + v) / 2);
        walk(u, from, (u + v) / 2, mid);
        walk((u + v) / 2, mid, v, to);
      } else out.push(from);
    };
    for (let k = 0; k < steps; k++) walk(k / steps, at(k / steps), (k + 1) / steps, at((k + 1) / steps));
  }
  out.push(t.closed ? out[0] : lay(p[n - 1]));
  return out;
}

/** The lines to draw for a trace: a building's or field's sides one by one, so its corners stay square. */
export function traceRuns(t: Trace): [number, number][][] {
  if (!t.straight) return [traceLine(t)];
  return t.points.map((p, i) => traceLine({ ...t, closed: false, points: [p, t.points[(i + 1) % t.points.length]] }));
}

/** A fence's posts, at most 2 m apart, in metres right and north of the middle. */
export function fenceLine(points: readonly PlanPoint[]): [number, number][] {
  const p = points.map(planMetres);
  const out: [number, number][] = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Room (m) kept clear round a place's spot. */
const POST_CLEAR_M = 2.5;
const CELL_M = 4;
let clear: Map<string, [number, number, number][]> | null = null;

/** Every kept-clear disc, filed under the grid squares it could touch. */
function clearDiscs() {
  if (clear) return clear;
  clear = new Map();
  const add = (x: number, z: number, r: number) => {
    const key = `${Math.floor(x / CELL_M)}:${Math.floor(z / CELL_M)}`;
    const list = clear!.get(key);
    if (list) list.push([x, z, r]); else clear!.set(key, [[x, z, r]]);
  };
  for (const t of EMBER_TRACES) for (const [x, z] of traceLine(t)) add(x, z, t.widthM / 2 + (t.kind === 'water' ? 1.5 : 0.6));
  for (const t of EMBER_TRACES) {
    for (const p of t.pools ?? []) add(...p.at, p.longM + 4);
    // Nothing grows in the lake.
    if (t.kind !== 'water' || !t.closed) continue;
    const line = traceLine(t), xs = line.map((p) => p[0]), zs = line.map((p) => p[1]);
    const [cx, cz] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
    for (const [x, z] of line) for (const k of [0, 0.25, 0.5, 0.75]) add(cx + (x - cx) * k, cz + (z - cz) * k, 3);
  }
  for (const t of EMBER_TRACES) {
    if (t.kind !== 'building') continue;
    // Under the house too, and at its doors.
    const [[x0, z1], , [x1, z0]] = t.points.map(planMetres);
    for (let x = x0; x <= x1; x += 1.5) for (let z = z0 - 3; z <= z1 + 3; z += 1.5) add(x, z, 1.2);
  }
  for (const t of EMBER_TRACES) {
    // Nothing wild among the crops.
    if (t.kind !== 'field') continue;
    const [[x0, z1], , [x1, z0]] = t.points.map(planMetres);
    for (let x = x0; x <= x1; x += 2.5) for (let z = z0; z <= z1; z += 2.5) add(x, z, 1.9);
  }
  for (const f of EMBER_FENCES) for (const [x, z] of fenceLine(f.points)) add(x, z, 0.6);
  for (const p of EMBER_PROPS) add(...planMetres(p.at), p.clearM);
  for (const p of [...EMBER_PLACES.map((s) => s.at), EMBER_SCARECROW.at]) add(...planMetres(p), POST_CLEAR_M);
  return clear;
}

/** Metres right of and north of the island's middle for an Earth-local unit normal, or null far from the island. */
export function emberMetres(n: Vec3): [number, number] | null {
  const dot = (v: Vec3) => n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
  const up = dot(EMBER_ISLE_CENTRE);
  if (up < 0.8) return null; // About 1.1 km, past the end of the golden path.
  // Arc metres from the middle, as `emberIsleNormal` lays them out.
  const [r, f] = [dot(RIGHT), dot(EMBER_ISLE_NORTH)];
  const s = Math.hypot(r, f);
  const k = s < 1e-9 ? 0 : (Math.atan2(s, up) * EARTH_RADIUS) / s;
  return [r * k, f * k];
}

/** A bridge's unit direction across, in metres right and north. */
export function bridgeAxis(b: EmberBridge): [number, number] {
  const [a, t] = [planMetres(b.at), planMetres(b.towards)];
  const l = Math.hypot(t[0] - a[0], t[1] - a[1]);
  return [(t[0] - a[0]) / l, (t[1] - a[1]) / l];
}

/** Height of a bridge's deck over the ground under `n`, or null off it. */
export function bridgeRiseAt(b: EmberBridge, n: Vec3): number | null {
  const m = emberMetres(n);
  if (!m) return null;
  const [mid, axis] = [planMetres(b.at), bridgeAxis(b)];
  const [dx, dz] = [m[0] - mid[0], m[1] - mid[1]];
  const along = dx * axis[0] + dz * axis[1];
  if (Math.abs(along) > b.halfM || Math.abs(dx * axis[1] - dz * axis[0]) > b.widthM / 2) return null;
  return bridgeRise(b, along);
}

/** Is this Earth-local spot on a traced line or by a signpost, or within `marginM` of one? */
export function onEmberTrace(n: Vec3, marginM: number): boolean {
  const m = emberMetres(n);
  if (!m) return false;
  const [x, z] = m;
  const discs = clearDiscs();
  const reach = Math.ceil((marginM + 5) / CELL_M);
  const [i, j] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    for (const [dx, dz, dr] of discs.get(`${i + a}:${j + b}`) ?? []) if (Math.hypot(x - dx, z - dz) < dr + marginM) return true;
  }
  return false;
}
