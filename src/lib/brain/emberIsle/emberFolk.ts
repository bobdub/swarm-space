/**
 * emberFolk — who lives on the island of Ember's Brew, and where each one is.
 *
 * They are the story's own people, apart from the home village: never put one
 * in the shared roster, the registry or the block engine, which would give
 * every player another home village. Here is who they are and the place the
 * story gives each (`EMBER_FOLK`), with its bed and its table; how they live,
 * and their children, is `emberLife.ts`. All of it runs on the shared clock,
 * so every device shows them on the same spot. Drawn by
 * `components/brain/EmberFolkLayer.tsx`; talked to like any villager
 * (`npc/talk/talkers.ts`).
 */
import type { Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import type { DeckSurface } from '../sea/deckSupport';
import { buildNpcBodyGraph } from '../npc/npcBody';
import type { Npc, NpcDrive, NpcSex } from '../npc/npcTypes';
import { seedFromString } from '../npc/personalitySeed';
import type { Act } from '../npc/rig/acts';
import type { HairStyle } from '../npc/rig/bodyPlan';
import type { NpcActivity } from '../npc/talk/activity';
import { siteToNormal } from '@/lib/world/structureFrame';
import { EMBER_ISLE_NORTH, EMBER_TRACES, emberIsleNormal, emberMetres, planMetres, planNormal, traceLine, type PlanPoint } from './emberIslePlan';
import { emberHouseDecks, emberHouseSites } from './emberHouses';

/** Villagers are drawn about a metre tall; these houses are built for people. */
const GROWN = 1.72, CHILD = 1.2;
const STOOL_M = 0.69, CHAIR_M = 0.5;

/** `turn` is anticlockwise from facing out of the front door, or down the plan (radians). */
export type FolkPlace =
  /** In or before a house, in the house's own frame (`emberHouses.ts`), `up` over its ground floor. */
  | { house: string; x: number; z: number; up?: number; turn: number }
  | { plan: PlanPoint; turn: number }
  /** Up and down a trace between two shares of its length, `side` metres off its middle, at `speed` (m/s). */
  | { along: string; from: number; to: number; side: number; speed: number }
  /** From stop to stop and back to the first, `legS` seconds on the way between two of them. */
  | { round: readonly Stop[]; legS: number };

/** `forS` seconds at a spot of the plan or a house, or straight on through it when left out. */
export type Stop = ({ plan: PlanPoint } | { house: string; x: number; z: number }) & { turn?: number; act?: Act; forS?: number };

/** A bed, a chair or a stool in a house, on one of its floors; `seat` is its top over that floor (m). */
export interface Rest { house: string; x: number; z: number; turn: number; level?: number; seat: number }
/** Where somebody sleeps, eats and drinks, and is of an evening (its own place when left out). */
export interface FolkHome { bed: Rest | { plan: PlanPoint; turn: number }; table: Rest | { plan: PlanPoint; turn: number }; evening?: Rest; /** Where it eats when it gets up, if that is far from its table. */ breakfast?: Rest }

export interface EmberFolk {
  npc: Npc;
  size: number;
  place: FolkPlace;
  act: Act;
  /** Top of its seat over its feet (m). */
  seat: number;
  /** What it says it is doing, and what that makes it speak of. */
  activity: NpcActivity;
  /** What the story says of its looks; the rest comes from `villagerPlan`. */
  looks: { hair?: HairStyle; hairColor?: string; tunic?: string; beard?: boolean };
  drink?: string;
  home: FolkHome;
  /** Keeps the hours of this one, and goes where it goes. */
  company?: string;
  /** Already standing there as one of the island's props (`emberIsleProps.ts`). */
  drawn: boolean;
}

type Told = Partial<Pick<EmberFolk, 'size' | 'seat' | 'looks' | 'drink' | 'drawn' | 'company'>> & { drive?: NpcDrive; age?: number };

export const FOLK_GROWN_M = GROWN;

export function folk(name: string, sex: NpcSex, place: FolkPlace, act: Act, doing: string, topics: string, home: FolkHome, told: Told = {}): EmberFolk {
  const { drive = 'socialise', age = 12, ...rest } = told;
  const seed = seedFromString(`ember-folk:${name}`);
  const id = `ember-folk:${name.toLowerCase().replace(/\W+/g, '-')}`;
  return {
    npc: { id, name, sex, seed, anchorPeerId: '', tx: 0, tz: 0, body: buildNpcBodyGraph(seed), skills: {}, ageYears: age, bornAt: '', currentDrive: drive },
    size: GROWN, seat: 0, looks: {}, drawn: true, home, place, act, activity: { key: id, doing, topics: topics.split(' ') }, ...rest,
  };
}

const LEFT = Math.PI / 2, BACK = Math.PI;
const BED_M = 0.55;
const bed = (house: string, x: number, z: number, level = 0, turn = 0): Rest => ({ house, x, z, level, turn, seat: BED_M });
/** The two chairs of a table (`chairs` in `emberHouses.ts`): left of it facing right, or right of it facing left. */
const chair = (house: string, tableX: number, z: number, side: -1 | 1): Rest => ({ house, x: tableX + side, z, turn: -side * LEFT, seat: CHAIR_M });
const stool = (x: number): Rest => ({ house: 'bar-floor', x, z: 0, turn: BACK, seat: STOOL_M });
const hay = (x: number): Rest => ({ house: 'well-barn', x, z: -0.4, turn: 0, seat: 0 });

export const EMBER_FOLK: readonly EmberFolk[] = [
  folk('Jill', 'female', { round: [{ house: 'bar-floor', x: 0.6, z: -1.7, turn: 0, act: 'serve', forS: 40 }, { house: 'bar-floor', x: 2.9, z: -1.7, turn: 0, act: 'talk', forS: 25 }, { house: 'bar-floor', x: -1, z: -1.7, turn: 0, act: 'serve', forS: 30 }], legS: 4 }, 'serve', 'minding the bar at Potions of Ale', 'bar ale drink beer potion brew story stories', { bed: bed('jill-house', 4.2, 1.9, 1), table: chair('bar-floor', 4.4, 2.9, 1) }, { size: 1.85, looks: { hair: 'long' }, drive: 'craft' }),
  folk('Courage', 'male', { house: 'bar-floor', x: 3.4, z: 0, turn: BACK }, 'sit', 'having an ale at the counter', 'bar ale brave dragon dragons mountain friends', { bed: bed('jill-house', 0, 1.9, 1), table: stool(3.4) }, { seat: STOOL_M, drink: 'green-cat-ale' }),
  folk('Dew', 'male', { house: 'bar-floor', x: -5.6, z: 3, turn: LEFT }, 'sit', 'resting after the climb', 'mountain snow river brother rest friends', { bed: bed('jill-house', 2.1, 1.9, 1), table: chair('bar-floor', -4.6, 3, -1) }, { seat: CHAIR_M, drink: 'orchard-cider' }),
  folk('Dot', 'female', { house: 'jill-house', x: -2.6, z: 2.5, turn: 0 }, 'stand', 'looking out of the window', 'window wolf friends small cheese fire', { bed: bed('jill-house', -4.2, 1.9, 1), table: chair('jill-house', 3.2, 1.2, -1) }, { size: CHILD }),
  folk('Bell', 'female', { round: [{ house: 'jill-house', x: 3.2, z: 5.6, turn: 0.4, act: 'talk', forS: 14 }, { house: 'jill-house', x: 0, z: 8.6 }, { house: 'jill-house', x: -3.4, z: 6.2, turn: 0.6, act: 'play', forS: 9 }, { house: 'jill-house', x: -2.6, z: 5.2, turn: BACK, act: 'talk', forS: 12 }], legS: 5 }, 'talk', 'looking for somebody to play with', 'play dragon dragons egg birthday friends trail', { bed: bed('jill-house', -2.1, 1.9, 1), table: chair('jill-house', 3.2, 1.2, 1) }, { size: CHILD, looks: { hair: 'long', hairColor: '#d9b04a' } }),
  folk('The Traveler', 'male', { house: 'farm-house', x: 2.1, z: 4.32 + 0.8, turn: 0 }, 'sit', 'sitting on the porch, looking at the mountain', 'mountain travel road farm pipe son egg story', { bed: bed('farm-house', -4.8, -2.8), table: chair('farm-house', 2.6, 1.9, -1) }, { seat: CHAIR_M, age: 27, looks: { beard: true }, drive: 'rest' }),
  folk('The Boy', 'male', { round: [{ plan: [385, 806], turn: -LEFT, act: 'pick', forS: 22 }, { plan: [357, 819], turn: 0.5, act: 'pick', forS: 18 }, { plan: [350, 780], turn: LEFT, act: 'stand', forS: 14 }], legS: 9 }, 'pick', 'feeding the hens', 'hens chickens farm dragon dragons egg corn', { bed: bed('farm-house', -2.6, -2.8), table: chair('farm-house', 2.6, 1.9, 1) }, { size: CHILD, drive: 'grow' }),
  folk('Nate', 'male', { round: [{ plan: [488, 615], turn: 0, act: 'talk', forS: 70 }, { plan: [476, 611] }, { plan: [479, 592], turn: BACK, act: 'pick', forS: 40 }, { plan: [476, 611] }], legS: 6 }, 'talk', "minding the stand, where nobody may spit", 'stand trade tobacco blueberry pipe egg bow jack sue', { bed: bed('sue-hut', 2.5, -1.5), table: { house: 'sue-hut', x: -1.6, z: -0.4, turn: -LEFT, seat: CHAIR_M }, evening: stool(-1.4) }, { age: 26, looks: { beard: true }, drive: 'socialise' }),
  folk('Cliff', 'male', { round: [{ plan: [775, 528], turn: Math.PI * 0.8, act: 'stand', forS: 80 }, { plan: [785, 535] }, { plan: [799, 524] }, { plan: [795, 516], turn: Math.PI * 0.85, act: 'stand', forS: 45 }, { plan: [799, 524] }, { plan: [785, 535] }], legS: 4 }, 'stand', 'minding the fishing stand', 'fish fishing rod rods boat sea lake sail', { bed: bed('bar-floor', 3.2, -3.8, 0, LEFT), table: { plan: [783, 532], turn: Math.PI * 0.8 }, evening: stool(1.8) }, { size: 1.95, looks: { hair: 'bald' }, drive: 'fish' }),
  // Not a soul lives in the scarecrow's mansion, so these two sleep in the hay of the old barn beside it.
  folk('Hope', 'female', { round: [{ house: 'mansion-floor', x: -1.9, z: 6.4, turn: LEFT, act: 'talk', forS: 60 }, { plan: [463, 382], turn: LEFT, act: 'talk', forS: 50 }], legS: 16 }, 'talk', 'talking with Magic', 'hope flowers black mansion scarecrow friend', { bed: hay(-0.9), table: hay(-0.9) }, { looks: { hairColor: '#a8341c', tunic: '#d9772c' } }),
  folk('Magic', 'female', { round: [{ house: 'mansion-floor', x: -0.7, z: 6.4, turn: -LEFT, act: 'talk', forS: 60 }, { plan: [468, 382], turn: -LEFT, act: 'talk', forS: 50 }], legS: 16 }, 'talk', 'talking with Hope', 'magic stone tablet words read friend spell', { bed: hay(0.9), table: hay(0.9) }, { company: 'Hope' }),
  // Their cabin is far off past the corn: by day they walk near the bar, and eat there.
  folk('Poe', 'male', { along: 'main-road', from: 0.72, to: 0.94, side: 0.42, speed: 1 }, 'stand', 'out for a walk with Rose', 'rose love walk road snow together', { bed: bed('poe-cabin', -3.95, -2.2), breakfast: chair('poe-cabin', -0.4, -1.6, -1), table: chair('bar-floor', -4.8, 0.6, -1) }, { drive: 'explore' }),
  folk('Rose', 'female', { along: 'main-road', from: 0.72, to: 0.94, side: -0.42, speed: 1 }, 'stand', 'out for a walk with Poe', 'poe love walk road flowers together', { bed: bed('poe-cabin', -3.25, -2.2), breakfast: chair('poe-cabin', -0.4, -1.6, 1), table: chair('bar-floor', -4.8, 0.6, 1) }, { company: 'Poe', drive: 'explore', looks: { tunic: '#b8324a' } }),
  // Under Frog's Bridge, where the island's own troll stands.
  folk('The Troll', 'male', { plan: [285, 636], turn: 0 }, 'stand', 'keeping the way into the underworld', 'bridge underworld dark troll stone sword gold', { bed: { plan: [285, 636], turn: 0 }, table: { plan: [285, 636], turn: 0 } }, { size: 2, drawn: false }),
];

/** Where somebody is: Earth-local up, elevation of the feet (m), and the way it faces. `pace` is 0 standing still. */
export interface FolkSpot { normal: Vec3; elevation: number; facing: Vec3; pace: number; act?: Act; seat?: number }

/** `d` laid flat on the ground at `up`, one unit long. */
export function level(up: Vec3, d: Vec3): Vec3 {
  const dot = up[0] * d[0] + up[1] * d[1] + up[2] * d[2];
  const flat = d.map((v, k) => v - up[k] * dot) as Vec3;
  const l = Math.hypot(...flat);
  return flat.map((v) => v / l) as Vec3;
}

/** A direction turned by `turn` about `up`, anticlockwise from above. */
function turned(up: Vec3, towards: Vec3, turn: number): Vec3 {
  const d = level(up, towards);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const x: Vec3 = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
  return [d[0] * c + x[0] * s, d[1] * c + x[1] * s, d[2] * c + x[2] * s];
}
const DOWN_PLAN = EMBER_ISLE_NORTH.map((v) => -v) as Vec3;

interface Walk { line: [number, number][]; lengths: number[]; total: number }
const walks = new Map<string, Walk>();
function walkOf(id: string, from: number, to: number): Walk {
  const key = `${id}:${from}:${to}`;
  const held = walks.get(key);
  if (held) return held;
  const all = traceLine(EMBER_TRACES.find((t) => t.id === id)!);
  const line = all.slice(Math.floor(all.length * from), Math.ceil(all.length * to));
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const made = { line, lengths, total: lengths[lengths.length - 1] };
  walks.set(key, made);
  return made;
}

/** How long walkers stand at each end before they turn back (s). */
const PAUSE_S = 12;
const spots = new Map<string, FolkSpot>();

/** How long one time round (or up and down) somebody's own place takes (s); 0 when it stays on one spot. */
export function roundSeconds(f: EmberFolk): number {
  const p = f.place;
  if ('along' in p) return 2 * (walkOf(p.along, p.from, p.to).total / p.speed + PAUSE_S);
  return 'round' in p ? roundOf(p).total : 0;
}

/** Where `f` is at its own place, `seconds` after it began there. */
export function placeSpot(f: EmberFolk, seconds: number): FolkSpot {
  const p = f.place;
  if ('along' in p) return walkSpot(p, seconds);
  if ('round' in p) return roundSpot(p, seconds);
  let spot = spots.get(f.npc.id);
  if (!spot) spots.set(f.npc.id, spot = standSpot(p));
  return spot;
}

export function standSpot(p: Exclude<FolkPlace, { along: string } | { round: readonly Stop[] }>): FolkSpot {
  if ('plan' in p) {
    const normal = planNormal(p.plan);
    return { normal, elevation: groundElevationAt(normal), facing: turned(normal, DOWN_PLAN, p.turn), pace: 0 };
  }
  const { frame, floor, house } = emberHouseSites().find((s) => s.house.id === p.house)!;
  const normal = siteToNormal(frame, p.x, -p.z);
  const porch = house.porch;
  const under = Math.abs(p.z) <= house.halfD || (porch && p.z > 0 && p.z <= house.halfD + porch.depth && Math.abs(p.x - porch.x) <= porch.half);
  return { normal, elevation: under ? floor + (p.up ?? 0) : groundElevationAt(normal), facing: turned(normal, frame.forward.map((v) => -v) as Vec3, p.turn), pace: 0 };
}

function walkSpot(p: Extract<FolkPlace, { along: string }>, seconds: number): FolkSpot {
  const { line, lengths, total } = walkOf(p.along, p.from, p.to);
  const leg = total / p.speed + PAUSE_S;
  const t = seconds - Math.floor(seconds / (2 * leg)) * 2 * leg;
  const back = t >= leg;
  const gone = Math.min(total, (back ? t - leg : t) * p.speed);
  const s = back ? total - gone : gone;
  let i = 1;
  while (i < line.length - 1 && lengths[i] < s) i++;
  const [a, b] = [line[i - 1], line[i]];
  const l = lengths[i] - lengths[i - 1] || 1, u = (s - lengths[i - 1]) / l;
  const [dx, dz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  // Each keeps to one side of the road both ways.
  const x = a[0] + (b[0] - a[0]) * u + dz * p.side, z = a[1] + (b[1] - a[1]) * u - dx * p.side;
  const normal = emberIsleNormal(x, z), way = back ? -1 : 1;
  const ahead = emberIsleNormal(x + dx * way, z + dz * way);
  const facing = level(normal, ahead.map((v, k) => v - normal[k]) as Vec3);
  return { normal, elevation: groundElevationAt(normal), facing, pace: gone < total ? p.speed : 0 };
}

interface Round { stops: { stop: Stop; m: [number, number]; facing: Vec3 | null }[]; total: number; floor: DeckSurface | null }
/** By the place itself: a child that has grown up goes a new one under the same name. */
const rounds = new WeakMap<object, Round>();
function roundOf(p: Extract<FolkPlace, { round: readonly Stop[] }>): Round {
  const held = rounds.get(p);
  if (held) return held;
  const inHouse = p.round.find((s) => 'house' in s);
  const made: Round = {
    stops: p.round.map((stop) => {
      const spot = standSpot({ ...stop, turn: stop.turn ?? 0 });
      return { stop, m: emberMetres(spot.normal)!, facing: stop.forS ? spot.facing : null };
    }),
    total: p.round.reduce((t, s) => t + (s.forS ?? 0) + p.legS, 0),
    floor: inHouse && 'house' in inHouse ? emberHouseDecks().find((d) => d.id === `ember-house:${inHouse.house}`)! : null,
  };
  rounds.set(p, made);
  return made;
}

function roundSpot(p: Extract<FolkPlace, { round: readonly Stop[] }>, seconds: number): FolkSpot {
  const { stops, total, floor } = roundOf(p);
  let t = seconds - Math.floor(seconds / total) * total, i = 0;
  while (i < stops.length - 1 && t >= (stops[i].stop.forS ?? 0) + p.legS) t -= (stops[i++].stop.forS ?? 0) + p.legS;
  const here = stops[i], next = stops[(i + 1) % stops.length], wait = here.stop.forS ?? 0;
  const [dx, dz] = [next.m[0] - here.m[0], next.m[1] - here.m[1]];
  const u = Math.max(0, (t - wait) / p.legS);
  const normal = emberIsleNormal(here.m[0] + dx * u, here.m[1] + dz * u);
  const elevation = Math.max(groundElevationAt(normal), floor?.elevationAt(normal) ?? -Infinity);
  if (t < wait) return { normal, elevation, facing: here.facing!, pace: 0, act: here.stop.act };
  const ahead = emberIsleNormal(here.m[0] + dx * (u + 1), here.m[1] + dz * (u + 1));
  return { normal, elevation, facing: level(normal, ahead.map((v, k) => v - normal[k]) as Vec3), pace: Math.hypot(dx, dz) / p.legS };
}
