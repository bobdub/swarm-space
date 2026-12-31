/**
 * emberRelics — the relics of Ember's Brew that can be read: where each one
 * lies, and which poems its scroll shows. The words are in `relicPoems.ts`.
 *
 * To add a poem's song, put its YouTube link in `SONGS` under the poem's
 * title. Until then its scroll shows no song.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { siteToNormal } from '@/lib/world/structureFrame';
import { EMBER_MUSHROOMS, EMBER_PROPS, emberIsleNormal, planMetres, planNormal, type PlanPoint } from './emberIslePlan';
import { emberHouseSites, type FurnitureKind } from './emberHouses';

export const RELIC_AUTHOR = 'MindsGaming';
const BOOKS = { relics: 'Embers Relics', adventures: 'Embers Adventures', brew: 'Embers Brew' } as const;

/** Each poem's own page on Wattpad: its book, and the number of its part. */
const PARTS: Readonly<Record<string, readonly [keyof typeof BOOKS, number]>> = {
  "Great Artifacts": ['relics', 1534597315],
  "The Kettle": ['relics', 1534597481],
  "Sticks and Stones": ['relics', 1534597656],
  "Thanatos' Hat": ['relics', 1534597869],
  "The Egg": ['relics', 1535007934],
  "The Song": ['relics', 1535027738],
  "A Tree's Cane": ['relics', 1535396686],
  "Metal Still Ash": ['relics', 1535576106],
  "Mother's Mushroom": ['relics', 1535576498],
  "A Piece from the Chess": ['relics', 1535655156],
  "A Simple Flask": ['relics', 1535668635],
  "Crafting Blueberry Bows": ['relics', 1535848547],
  "The Bar Stool": ['relics', 1535851389],
  "A Full Beer": ['relics', 1535994414],
  "A Fresh Stream": ['relics', 1536082029],
  "Two Trees' Stumped": ['relics', 1536083394],
  "The Scarecrow Knows Well": ['relics', 1536121143],
  "Tale with an Earring": ['relics', 1536153294],
  "The Locket's Momento": ['relics', 1536173909],
  "Eat A Worm": ['relics', 1536660397],
  "Well of Souls": ['relics', 1537251450],
  "Bridges, Lakes and Trolls": ['relics', 1540288054],
  "The Stone Tablet": ['relics', 1541417627],
  "A Watchful Throne": ['relics', 1545796258],
  "A Perfect Backpack": ['relics', 1548945618],
  "Grilled Cheese": ['relics', 1562129368],
  "Death Note": ['relics', 1627012791],
  "A Mundane Rope": ['relics', 1630000363],
  "A Literal Potion": ['relics', 1632142143],
  "Of Ice and Fire": ['relics', 1632387729],
  "Driftwood": ['relics', 1635928913],
  "Yellow Bricks": ['relics', 1636140522],
  "The Known Trail": ['relics', 1638524184],
  "Blueberry Rasp": ['relics', 1650624846],
  "Fears Plug": ['relics', 1652842253],
  "The Tree of Fruit": ['relics', 1653534917],
  "Mason Jars": ['relics', 1656926524],
  "A Bird Named Bat": ['adventures', 1577298322],
  "The Watering Hole": ['brew', 1476229002],
};

/** YouTube links by poem title, to be added when bobdub gives them. */
export const SONGS: Readonly<Record<string, string>> = {};

export interface PoemLinks { book: string; url: string; song: string | null }
export function poemLinks(title: string): PoemLinks {
  const [book, part] = PARTS[title];
  const song = SONGS[title];
  return { book: BOOKS[book], url: `https://www.wattpad.com/${part}`, song: song && isYouTube(song) ? song : null };
}

/** Only YouTube itself: a scroll never leads anywhere else for its song. */
export function isYouTube(link: string): boolean {
  try {
    const { protocol, hostname } = new URL(link);
    return protocol === 'https:' && /^((www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(hostname);
  } catch { return false; }
}

/** `at` is a prop's id with an offset in its own frame, a piece of furniture, or a spot on the plan; heights in metres. */
type Spot = { prop: string; x?: number; y: number; z?: number } | { house: string; kind: FurnitureKind; y: number } | { plan: PlanPoint; y: number };
export interface EmberRelic {
  id: string;
  /** What it is, as its scroll and its button call it. */
  name: string;
  poems: readonly string[];
  spot: Spot;
  /** Only once the sword is dug up. */
  buried?: true;
}

export const EMBER_RELICS: readonly EmberRelic[] = [
  { id: 'kettle', name: 'The kettle', poems: ['The Kettle', 'Sticks and Stones', 'The Egg'], spot: { prop: 'hatch-stump', y: 0.95 } },
  { id: 'stumps', name: 'The second stump', poems: ["Two Trees' Stumped", 'The Known Trail'], spot: { prop: 'second-stump', y: 0.6 } },
  { id: 'well', name: 'The Well of Souls', poems: ['Well of Souls', 'The Scarecrow Knows Well'], spot: { prop: 'well', y: 0.7, z: 0.4 } },
  { id: 'locket', name: 'The locket and the earring', poems: ["The Locket's Momento", 'Tale with an Earring'], spot: { prop: 'well', y: 1.45, z: 0.1 } },
  { id: 'black-flower', name: 'The black flower', poems: ['A Bird Named Bat'], spot: { prop: 'black-flower', y: 0.75 } },
  { id: 'death-note', name: 'The half-burnt note', poems: ['Death Note'], spot: { prop: 'nates-stand', x: 0.95, y: 1.05, z: 0.88 } },
  { id: 'tobacco', name: 'The last blueberry bushes', poems: ['Blueberry Rasp'], spot: { prop: 'last-bush-0', y: 0.5 } },
  { id: 'chopped-egg', name: 'The egg in the chopped tree', poems: ['The Egg'], spot: { prop: 'chopped-tree', x: 4.6, y: 0.95, z: 1 } },
  { id: 'fruit-tree', name: 'The Tree of Fruit', poems: ['The Tree of Fruit'], spot: { prop: 'fruit-tree', y: 1.5, z: 0.9 } },
  { id: 'worm', name: 'The bitten fruit', poems: ['Eat A Worm'], spot: { prop: 'fruit-tree', x: 0.42, y: 0.2, z: 1.6 } },
  { id: 'still', name: 'The burnt still', poems: ['Metal Still Ash'], spot: { prop: 'still', y: 1.2 } },
  { id: 'cane', name: "Death's cane", poems: ["A Tree's Cane"], spot: { prop: 'death-cane', y: 0.6 } },
  { id: 'mushroom', name: "Mother's mushroom", poems: ["Mother's Mushroom"], spot: { plan: EMBER_MUSHROOMS[3], y: 0.35 } },
  { id: 'ice-rose', name: 'The frozen rose', poems: ['Of Ice and Fire'], spot: { prop: 'ice-rose', y: 0.75, z: 0.18 } },
  { id: 'rope', name: "The boy's rope", poems: ['A Mundane Rope'], spot: { prop: 'rope-tree', y: 0.95, z: 0.4 } },
  { id: 'lake', name: 'The lake', poems: ['Fears Plug'], spot: { plan: [880, 516], y: 0.6 } },
  { id: 'chart', name: "The troll's piece of chart", poems: ['Bridges, Lakes and Trolls'], spot: { prop: 'underworld', x: -3.7, y: 2.1, z: 1.75 } },
  { id: 'jars', name: 'The mason jars', poems: ['Mason Jars'], spot: { prop: 'underworld', x: 4.2, y: 1.9, z: 1.7 } },
  { id: 'ferry', name: 'The way across', poems: ['Driftwood'], spot: { prop: 'ferry', y: 1.6 } },
  { id: 'tablet', name: 'The stone tablet', poems: ['The Stone Tablet'], spot: { prop: 'shards', y: 0.3 } },
  { id: 'bricks', name: 'The yellow bricks', poems: ['Yellow Bricks', 'A Watchful Throne'], spot: { prop: 'gateway', y: 0.5 } },
  { id: 'flask', name: 'The flask', poems: ['A Simple Flask'], spot: { prop: 'flask', y: 0.15 } },
  { id: 'sword', name: "The barkeeper's sword", poems: ['The Watering Hole'], spot: { prop: 'bartender', y: 0.8, z: 1.1 }, buried: true },
  { id: 'stream', name: 'The fresh stream', poems: ['A Fresh Stream'], spot: { plan: [1072, 690], y: 0.6 } },
  { id: 'chess', name: 'The chess board', poems: ['A Piece from the Chess', 'The Bar Stool'], spot: { house: 'bar-floor', kind: 'chess', y: 0.85 } },
  { id: 'beer', name: 'The full beer', poems: ['A Full Beer'], spot: { house: 'bar-floor', kind: 'beer', y: 1.22 } },
  { id: 'sandwich', name: 'The grilled cheese', poems: ['Grilled Cheese'], spot: { house: 'bar-floor', kind: 'sandwich', y: 1.17 } },
  { id: 'recipe', name: 'The recipe', poems: ['A Literal Potion'], spot: { house: 'bar-floor', kind: 'recipe', y: 1.6 } },
  { id: 'notes', name: 'The notes on the wall', poems: ['The Song'], spot: { house: 'bar-floor', kind: 'notes', y: 1.6 } },
  { id: 'hat', name: "Thanatos' hat", poems: ["Thanatos' Hat"], spot: { house: 'bar-floor', kind: 'hat', y: 1.85 } },
  { id: 'bow', name: "Jack's bow", poems: ['Crafting Blueberry Bows'], spot: { house: 'sue-shed', kind: 'bow', y: 1.3 } },
  { id: 'spellbook', name: 'The book of spells', poems: ['Great Artifacts'], spot: { house: 'sue-shed', kind: 'spellbook', y: 0.98 } },
  { id: 'backpack', name: 'The perfect backpack', poems: ['A Perfect Backpack'], spot: { house: 'sue-shed', kind: 'backpack', y: 0.35 } },
];

export const relicOf = (id: string): EmberRelic | null => EMBER_RELICS.find((r) => r.id === id) ?? null;

/** Where a relic is: Earth-local up, and its elevation (m). */
export interface RelicPlace { normal: Vec3; elevation: number }
let places: ReadonlyMap<string, RelicPlace> | null = null;
export function relicPlaces(): ReadonlyMap<string, RelicPlace> {
  return places ??= new Map(EMBER_RELICS.map((r) => [r.id, placeOf(r.spot)]));
}

function placeOf(s: Spot): RelicPlace {
  if ('house' in s) {
    const { house, frame, floor } = emberHouseSites().find((h) => h.house.id === s.house)!;
    const f = house.furniture.find((q) => q.kind === s.kind)!;
    return { normal: siteToNormal(frame, f.x, -f.z), elevation: floor + (f.level ?? 0) * house.storeyM + s.y };
  }
  if ('plan' in s) {
    const normal = planNormal(s.plan);
    return { normal, elevation: groundElevationAt(normal) + s.y };
  }
  const p = EMBER_PROPS.find((q) => q.id === s.prop)!;
  const [x, z] = planMetres(p.at), turn = p.turn ?? 0, [r, f] = [s.x ?? 0, s.z ?? 0];
  // As `emberSolids.ts`: its own right and front, laid on the plan.
  const normal = emberIsleNormal(x + r * Math.cos(turn) + f * Math.sin(turn), z + r * Math.sin(turn) - f * Math.cos(turn));
  return { normal, elevation: groundElevationAt(planNormal(p.at)) + s.y };
}

/** How near (m) you must be to read one. */
export const RELIC_REACH_M = 3.2;

/** Metres from somebody whose feet are at `elevation` over `normal`; Infinity on another floor. */
export function metresToRelic(id: string, normal: Vec3, elevation: number): number {
  const p = relicPlaces().get(id)!;
  if (Math.abs(p.elevation - elevation) > 2.4) return Infinity;
  return EARTH_RADIUS * Math.hypot(p.normal[0] - normal[0], p.normal[1] - normal[1], p.normal[2] - normal[2]);
}
