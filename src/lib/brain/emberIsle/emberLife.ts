/**
 * emberLife — how the people of Ember's Brew live, by the rules of the home
 * village (the owner, 1 January 2027). What each does follows from its needs
 * (`npc/villageNeeds.ts`): thirst, hunger and tiredness send it to its table
 * and its bed, daylight to the place the story gives it, twilight among
 * people. It walks between them by door and road (`emberPaths.ts`). Like the
 * village's founders, the people of the story do not age or die. Their
 * children do: each is born to a couple here, takes after both, grows up and
 * lives as long as a child of the village does.
 *
 * The hours are the island's own sun's. All of it is a pure function of names
 * and the shared clock; nothing is sent or stored, and none of it reaches the
 * home village's roster.
 */
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS, getEarthPoseTime } from '../earth';
import { hash01 } from '../npc/npcIdentity';
import { NPC_LIFESPAN_YEARS, type NpcDrive, type NpcSex, type PersonalitySeed } from '../npc/npcTypes';
import { mergeSeeds } from '../npc/personalitySeed';
import { dayNeeds } from '../npc/villageNeeds';
import { GROWN_SHARE, LIFE_MAX_H, LIFE_MIN_H } from '../npc/villageRoster';
import type { Act } from '../npc/rig/acts';
import type { NpcActivity } from '../npc/talk/activity';
import { solarHourAt } from '../nature/wildClock';
import { EMBER_ISLE_CENTRE } from './emberIsleSite';
import { EMBER_FOLK, FOLK_GROWN_M, folk, level, placeSpot, roundSeconds, standSpot, type EmberFolk, type FolkSpot, type Rest } from './emberFolk';
import { emberIsleNormal, emberMetres, planMetres } from './emberIslePlan';
import { emberHouseSites } from './emberHouses';
import { along, emberRoute, waypointAt, waypointIn, type Route, type Waypoint } from './emberPaths';

// ── The island's hours ─────────────────────────────────────────────────

/** Somebody's day begins up to this much sooner or later than another's (h). */
const SHIFT_H = 0.4;
let phase: number | null = null;
/** Days since the clock began, turning at the island's own midnight. */
function islandDays(name: string, seconds: number): number {
  phase ??= solarHourAt(EMBER_ISLE_CENTRE, 0) / 24;
  return seconds / GAME_DAY_SECONDS + phase + ((hash01(`${name}:ember-shift`) * 2 - 1) * SHIFT_H) / 24;
}
const secondsAt = (name: string, days: number): number => (days - islandDays(name, 0)) * GAME_DAY_SECONDS;

// ── A day ──────────────────────────────────────────────────────────────

type Where = 'bed' | 'breakfast' | 'table' | 'place' | 'evening';
/** From `from` (shared seconds) somebody is bound for `where`, to do `drive`. */
interface Stay { from: number; where: Where; drive: NpcDrive }

const WHERE: Partial<Record<NpcDrive, Where>> = { rest: 'bed', eat: 'table', drink: 'table', socialise: 'evening' };
/** Walking (m/s), for a grown body. */
const WALK_MPS = 1.35;
/** A stay must last this many times the walk to it, or it isn't worth the way. */
const WORTH = 1.5;

const leaderOf = (f: EmberFolk): EmberFolk => (f.company ? EMBER_FOLK.find((o) => o.npc.name === f.company)! : f);

function waypointOf(f: EmberFolk, where: Where): Waypoint {
  const p = where === 'place' || (where === 'evening' && !f.home.evening) ? null : f.home[where]!;
  if (p) return 'plan' in p ? waypointAt(planMetres(p.plan)) : waypointIn(p.house, p.x, p.z, p.level);
  const own = f.place;
  if ('along' in own) return waypointAt(emberMetres(placeSpot(f, 0).normal)!);
  const first = 'round' in own ? own.round[0] : own;
  if ('house' in first) return waypointIn(first.house, first.x, first.z);
  const second = 'round' in own ? own.round[1] : null;
  if (second && 'plan' in second && !second.forS) return { ...waypointAt(planMetres(first.plan)), by: planMetres(second.plan) };
  return waypointAt(planMetres(first.plan));
}
/** An evening without a place of its own is spent where the day was. */
const placeOf = (f: EmberFolk, w: Where): Where => (w === 'evening' && !f.home.evening ? 'place' : w);

const wayFor = (f: EmberFolk, a: Where, b: Where): Route | null => (a === b ? null : emberRoute(waypointOf(f, a), waypointOf(f, b)));
/** How long the walk takes (s), for whoever of its company has the longer way. */
function walkSeconds(f: EmberFolk, a: Where, b: Where): number {
  if (a === b) return 0;
  const all = EMBER_FOLK.filter((o) => o === f || o.company === f.npc.name || o.npc.name === f.company);
  return Math.max(...(all.length ? all : [f]).map((o) => (wayFor(o, a, b)?.total ?? 0) / WALK_MPS));
}

const days = new Map<string, Stay[]>();
const DAYS_KEPT = 200;
/** What `f` does on island day `day`, from its bed at midnight to its bed at midnight. */
export function folkDay(f: EmberFolk, day: number): readonly Stay[] {
  // What it does by day changes when a child grows up.
  const key = `${f.npc.id}:${f.act}:${day}`;
  const held = days.get(key);
  if (held) return held;
  const lead = leaderOf(f), name = lead.npc.name;
  const plan = dayNeeds(name, lead.npc.seed, day, []);
  const start = (i: number) => secondsAt(name, day + plan[i].start / 24);
  const out: Stay[] = [{ from: secondsAt(name, day), where: 'bed', drive: 'rest' }];
  plan.forEach((s, i) => {
    if (!i) return;
    const last = out[out.length - 1], to = placeOf(lead, WHERE[s.drive] ?? 'place');
    const where = to === 'table' && lead.home.breakfast && (last.where === 'bed' || last.where === 'breakfast') ? 'breakfast' : to;
    // The night's sleep runs on into the next day.
    const until = i + 1 < plan.length ? start(i + 1) : Infinity;
    if (where !== last.where && until - start(i) < WORTH * walkSeconds(f, last.where, where)) return;
    if (where === last.where && (where === 'place' || s.drive === last.drive)) return;
    out.push({ from: start(i), where, drive: s.drive });
  });
  if (days.size >= DAYS_KEPT) days.clear();
  days.set(key, out);
  return out;
}

/** What somebody is about at `seconds`: this stay, the one it came from, when it got there, and when it leaves again. */
function stayAt(f: EmberFolk, seconds: number): { stay: Stay; came: Where; there: number; until: number } {
  const name = leaderOf(f).npc.name, day = Math.floor(islandDays(name, seconds));
  const today = folkDay(f, day);
  let k = today.length - 1;
  while (k > 0 && today[k].from > seconds) k--;
  // Back to when it set off for where it is: a drink after a meal is no new walk.
  let first = k;
  while (first > 0 && today[first - 1].where === today[k].where) first--;
  const before = first > 0 ? today[first - 1] : null;
  const came = before?.where ?? 'bed';
  let next = k + 1;
  while (next < today.length && today[next].where === today[k].where) next++;
  return {
    stay: today[k], came, there: today[first].from + walkSeconds(f, came, today[k].where),
    until: next < today.length ? today[next].from : Infinity,
  };
}

/** What a body does at its table, and how it sleeps. */
const ACTS: Partial<Record<NpcDrive, Act>> = { rest: 'sleep', eat: 'eat', drink: 'sit', socialise: 'sit' };

const rests = new Map<string, FolkSpot>();
function restSpot(f: EmberFolk, p: Rest | Exclude<EmberFolk['home']['bed'], Rest>, act: Act): FolkSpot {
  const key = `${f.npc.id}:${act}:${'plan' in p ? p.plan.join() : `${p.house}:${p.x}:${p.z}`}`;
  let spot = rests.get(key);
  if (!spot) {
    if ('plan' in p) spot = { ...standSpot(p), act, seat: 0 };
    else {
      const storey = emberHouseSites().find((s) => s.house.id === p.house)!.house.storeyM;
      const at = standSpot({ house: p.house, x: p.x, z: p.z, turn: p.turn, up: (p.level ?? 0) * storey });
      // Asleep it sits on the bed itself (`rig/acts.ts`).
      spot = { ...at, elevation: at.elevation + (act === 'sleep' ? p.seat : 0), act, seat: act === 'sleep' ? 0 : p.seat };
    }
    rests.set(key, spot);
  }
  return spot;
}

/** Where `f` is at shared epoch `seconds`, and what its body does. */
export function folkSpot(f: EmberFolk, seconds: number): FolkSpot {
  const { stay, came, there, until } = stayAt(f, seconds);
  if (seconds < there) {
    const way = wayFor(f, came, stay.where);
    const left = there - walkSeconds(f, came, stay.where), gone = (seconds - left) * WALK_MPS;
    if (way && gone < way.total) {
      const { m, elevation, dir } = along(way, gone), normal = emberIsleNormal(m[0], m[1]);
      const ahead = emberIsleNormal(m[0] + dir[0], m[1] + dir[1]);
      return { normal, elevation, facing: level(normal, [ahead[0] - normal[0], ahead[1] - normal[1], ahead[2] - normal[2]]), pace: WALK_MPS, act: 'stand' };
    }
  }
  if (stay.where !== 'place') return restSpot(f, f.home[stay.where]!, ACTS[stay.drive] ?? 'sit');
  // Whole rounds only, so that it leaves from where it began.
  const round = roundSeconds(f), since = seconds - there;
  if (round && since >= 0 && since < Math.floor((until - there) / round) * round) return placeSpot(f, since);
  const spot = placeSpot(f, 0);
  return round ? { ...spot, pace: 0 } : { ...spot, seat: f.seat };
}

/** What it says it is doing. */
export function folkActivity(f: EmberFolk, seconds: number): NpcActivity {
  const { stay, there } = stayAt(f, seconds);
  const { key, doing, topics } = f.activity;
  if (seconds < there) return { key: `${key}:way`, doing: stay.where === 'bed' ? 'on the way to bed' : stay.where === 'table' || stay.where === 'breakfast' ? 'off to have something to eat' : stay.where === 'evening' ? 'on the way to Potions of Ale' : 'on the way back to my place', topics };
  switch (stay.where) {
    case 'bed': return { key: `${key}:bed`, doing: 'asleep', topics: ['sleep', 'night', 'rest'] };
    case 'breakfast':
    case 'table': return { key: `${key}:${stay.drive}`, doing: stay.drive === 'drink' ? 'having a drink' : 'having something to eat', topics: ['eat', 'food', 'drink', ...topics] };
    case 'evening': return { key: `${key}:evening`, doing: 'spending the evening at Potions of Ale', topics: ['bar', 'ale', 'friends', ...topics] };
    default: return f.activity;
  }
}

// ── Children ───────────────────────────────────────────────────────────

const HOUR_MS = 3_600_000;
/** The first child is born then (3 January 2027, 00:00 UTC): never move it once it has passed. */
export const EMBER_FIRST_BIRTH_MS = Date.UTC(2027, 0, 3);
/** One couple to begin with, where the home village has fifteen, so births are further apart (h). */
export const EMBER_BIRTH_EVERY_H = 96;
/**
 * Who of the story may have children. Poe and Rose have each other; the others only with somebody born here, so nobody the
 * story keeps apart becomes a couple. The children of the story, the troll, Jill, Hope, Magic and
 * the Traveler, who has a son, have none.
 */
const COUPLE = ['Rose', 'Poe'] as const;
const SINGLE = new Set(['Nate', 'Cliff', 'Courage', 'Dew']);

export interface EmberChild { name: string; sex: NpcSex; seed: PersonalitySeed; bornMs: number; diesMs: number; parents: readonly [string, string]; bed: number }
interface Parent { name: string; sex: NpcSex; seed: PersonalitySeed; parents: readonly string[]; born: boolean }

const children: EmberChild[] = [];
const livesAt = (c: EmberChild, ms: number) => c.bornMs <= ms && ms < c.diesMs;
const grownAt = (c: EmberChild, ms: number) => ms - c.bornMs >= (c.diesMs - c.bornMs) * GROWN_SHARE;
const closeKin = (a: Parent, b: Parent) => a.parents.includes(b.name) || b.parents.includes(a.name) || a.parents.some((p) => b.parents.includes(p));

function birth(n: number): EmberChild {
  const bornMs = EMBER_FIRST_BIRTH_MS + n * EMBER_BIRTH_EVERY_H * HOUR_MS, hour = bornMs / HOUR_MS;
  const living = children.filter((c) => livesAt(c, bornMs));
  const adults: Parent[] = [
    ...EMBER_FOLK.filter((f) => SINGLE.has(f.npc.name) || (COUPLE as readonly string[]).includes(f.npc.name)).map((f) => ({ name: f.npc.name, sex: f.npc.sex, seed: f.npc.seed, parents: [], born: false })),
    ...living.filter((c) => grownAt(c, bornMs)).map((c) => ({ ...c, born: true })),
  ];
  const couples = adults.filter((f) => f.sex === 'female').flatMap((f) => adults.filter((m) => m.sex === 'male').map((m) => ({ f, m })))
    .filter(({ f, m }) => (f.name === COUPLE[0] && m.name === COUPLE[1])
      || ((f.born || SINGLE.has(f.name)) && (m.born || SINGLE.has(m.name)) && (f.born || m.born) && !closeKin(f, m)))
    // Whose turn it is, with a little more for two warm hearts, as in the village.
    .map((c) => ({ ...c, draw: hash01(`${c.f.name}:${c.m.name}:${hour}:child`) + 0.2 * (c.f.seed.relationalWarmth + c.m.seed.relationalWarmth) }))
    .sort((a, b) => b.draw - a.draw);
  const { f, m } = couples[0];
  const name = `${f.name[0]}${m.name[0]}-${hour.toString(36)}`;
  const taken = new Set(living.map((c) => c.bed));
  return {
    name, sex: hash01(`${name}:sex`) < 0.5 ? 'female' : 'male', seed: mergeSeeds(f.seed, m.seed, `${f.name}:${m.name}:${hour}`),
    bornMs, diesMs: bornMs + Math.round((LIFE_MIN_H + hash01(`${name}:life`) * (LIFE_MAX_H - LIFE_MIN_H)) * HOUR_MS),
    parents: [f.name, m.name], bed: MATS.findIndex((_, i) => !taken.has(i)),
  };
}

/** Where the children sleep and eat: along the front wall of the cabin, near enough to the fire. */
const MATS: readonly (readonly [x: number, z: number])[] = [[-2.6, 2.6], [-1.5, 2.6], [2.4, 2.6], [3.4, 2.6], [2.6, 0.4], [1.6, 1.2]];

/** Every child living at epoch `ms`, oldest first. */
export function emberChildrenAt(ms: number): EmberChild[] {
  while (EMBER_FIRST_BIRTH_MS + children.length * EMBER_BIRTH_EVERY_H * HOUR_MS <= ms) children.push(birth(children.length));
  return children.filter((c) => livesAt(c, ms));
}

/** Newborn size against grown, and in how many steps it grows. */
const NEWBORN = 0.35, SIZES = 40;
const made = new Map<string, EmberFolk>();
/** A child as one of the people here, as big as it has grown by `ms`. */
function childFolk(c: EmberChild, ms: number): EmberFolk {
  const grown = Math.min(1, (ms - c.bornMs) / ((c.diesMs - c.bornMs) * GROWN_SHARE)), step = Math.floor(grown * SIZES);
  const key = `${c.name}:${step}`;
  const held = made.get(key);
  if (held) return held;
  const [x, z] = MATS[c.bed], mat: Rest = { house: 'poe-cabin', x, z, turn: Math.PI, seat: 0 };
  const k = hash01(`${c.name}:place`);
  const out = folk(c.name, c.sex,
    // The grown help in the fields; the little ones play before the cabin.
    step === SIZES
      ? { round: [{ plan: [192 + 6 * k, 868], turn: 0, act: 'pick', forS: 40 }, { plan: [191 + 6 * k, 878], turn: Math.PI, act: 'pick', forS: 30 }], legS: 14 }
      : { round: [{ plan: [186 + 8 * k, 880], turn: 0.4, act: 'play', forS: 16 }, { plan: [206 - 6 * k, 878], turn: -0.6, act: 'talk', forS: 12 }], legS: 12 },
    step === SIZES ? 'pick' : 'play', step === SIZES ? 'helping in the fields' : 'playing by the cabin',
    'corn wheat cabin rose poe family play', { bed: mat, table: mat },
    { size: FOLK_GROWN_M * (NEWBORN + (1 - NEWBORN) * (step / SIZES)), age: ((ms - c.bornMs) / (c.diesMs - c.bornMs)) * NPC_LIFESPAN_YEARS });
  const child: EmberFolk = { ...out, npc: { ...out.npc, seed: c.seed } };
  for (const old of made.keys()) if (old.startsWith(`${c.name}:`)) made.delete(old);
  made.set(key, child);
  return child;
}

/** Everybody of Ember's Brew at `seconds`: the story's people, and the children living then. */
export function emberPeopleAt(seconds: number): readonly EmberFolk[] {
  const ms = EARTH_EPOCH_MS + seconds * 1000;
  return [...EMBER_FOLK, ...emberChildrenAt(ms).map((c) => childFolk(c, ms))];
}
export const emberFolkOf = (id: string, seconds = getEarthPoseTime()): EmberFolk | null => !id.startsWith('ember-folk:') ? null : emberPeopleAt(seconds).find((f) => f.npc.id === id) ?? null;
