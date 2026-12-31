/**
 * villageRoster — who lives in the village, from the shared clock alone.
 *
 * The eight founders have lived here from the start and stay for good: the
 * bar, the Trading Stand and the founders' evenings all count on them. One
 * child is born each real day (`BIRTH_EVERY_H`), to two grown villagers who
 * aren't close kin, and lives for `LIFE_MIN_H` to `LIFE_MAX_H`, after which
 * its home comes down and its plot falls free. So the village grows by a
 * hut a day until it is full, and then renews itself.
 *
 * Names, parents, personalities, home plots and lifetimes are all rolled
 * forward birth by birth from the founding, using only names and the epoch
 * hour, with + − × ÷, square roots and comparisons, which every browser
 * rounds alike. So every device has the same villagers with nothing sent.
 * Never feed it anything kept per device (stores, time spent watching, the
 * live field) or chance. Changing any number here rewrites who has ever
 * lived in the village.
 */
import { hash01 } from './npcIdentity';
import { INITIAL_NPCS } from './seedCommunity';
import { mergeSeeds, reseedUntilUnique, seedFromString, vectorDistance } from './personalitySeed';
import { VILLAGE_FOUNDED_MS } from './villageArrival';
import { pickPlot, starterPlot } from './villageHomeSlots';
import { NPC_LIFESPAN_YEARS, PERSONALITY_UNIQUENESS_EPS, type NpcSex, type PersonalitySeed } from './npcTypes';

const HOUR_MS = 60 * 60 * 1000;
/** Real hours between two births. */
export const BIRTH_EVERY_H = 24;
/**
 * Shortest and longest life of a village-born villager, in real hours. With a
 * birth a day at most 17 of them live here at once, which with the founders
 * is a full village (`NPC_CAP`).
 */
export const LIFE_MIN_H = 14 * 24;
export const LIFE_MAX_H = 17 * 24;
/** Share of its life after which a villager is grown (6 of 30 brain-years) and may have children. */
export const GROWN_SHARE = 0.2;
/** The founders came as adults and don't age (brain-years). */
export const FOUNDER_AGE_YEARS = 12;
/** Epoch hour the first child is born in. */
const FIRST_BIRTH_H = Math.floor(VILLAGE_FOUNDED_MS / HOUR_MS) + BIRTH_EVERY_H;

export interface Villager {
  name: string;
  sex: NpcSex;
  seed: PersonalitySeed;
  /** Index into `homePlots()`. */
  homePlot: number;
  /** Epoch ms it was born, or came to the village. */
  bornMs: number;
  /** Epoch ms it dies. `Infinity` for a founder. */
  diesMs: number;
  /** Names of its mother and father. None for a founder. */
  parents: readonly string[];
}

const FOUNDERS: readonly Villager[] = INITIAL_NPCS.map((spec) => ({
  name: spec.name,
  sex: spec.sex,
  // The same personality the bar and the Trading Stand work with.
  seed: seedFromString(spec.baseString),
  homePlot: starterPlot(spec.name),
  bornMs: VILLAGE_FOUNDED_MS,
  diesMs: Infinity,
  parents: [],
}));

/** Every child born so far, oldest first. Only ever grows. */
const _children: Villager[] = [];

const livesAt = (v: Villager, ms: number) => v.bornMs <= ms && ms < v.diesMs;

function grownAt(v: Villager, ms: number): boolean {
  return v.diesMs === Infinity || ms - v.bornMs >= (v.diesMs - v.bornMs) * GROWN_SHARE;
}

/** Parent and child, or brother and sister. */
function closeKin(a: Villager, b: Villager): boolean {
  return a.parents.includes(b.name) || b.parents.includes(a.name) || a.parents.some((p) => b.parents.includes(p));
}

/** The child of the `n`th birth, given everybody born before it. */
function birth(n: number): Villager {
  const hour = FIRST_BIRTH_H + n * BIRTH_EVERY_H;
  const bornMs = hour * HOUR_MS;
  const living = [...FOUNDERS, ..._children.filter((v) => livesAt(v, bornMs))];
  const unique = (seed: PersonalitySeed) => living.every((v) => vectorDistance(seed, v.seed) >= PERSONALITY_UNIQUENESS_EPS);

  const grown = living.filter((v) => grownAt(v, bornMs));
  const couples = grown.filter((v) => v.sex === 'female')
    .flatMap((f) => grown.filter((m) => m.sex === 'male' && !closeKin(f, m)).map((m) => ({
      f, m,
      // Whose turn it is, with a little more for two warm hearts.
      draw: hash01(`${f.name}:${m.name}:${hour}:child`) + 0.2 * (f.seed.relationalWarmth + m.seed.relationalWarmth),
    })))
    .sort((a, b) => b.draw - a.draw);

  // The founders alone make fifteen couples, so there is always one. The
  // first whose child would be like nobody living here has it.
  const seedOf = ({ f, m }: { f: Villager; m: Villager }) => mergeSeeds(f.seed, m.seed, `${f.name}:${m.name}:${hour}`);
  const couple = couples.find((c) => unique(seedOf(c)));
  const { f, m } = couple ?? couples[0];
  const name = `${f.name[0]}${m.name[0]}-${hour.toString(36)}`;
  const lifeH = LIFE_MIN_H + hash01(`${name}:life`) * (LIFE_MAX_H - LIFE_MIN_H);
  return {
    name,
    sex: hash01(`${name}:sex`) < 0.5 ? 'female' : 'male',
    seed: couple ? seedOf(couple) : reseedUntilUnique(`npc:${name}`, unique),
    homePlot: pickPlot(name, new Set(living.map((v) => v.homePlot))),
    bornMs,
    diesMs: bornMs + Math.round(lifeH * HOUR_MS),
    parents: [f.name, m.name],
  };
}

/** Everybody living in the village at epoch `ms`, oldest first. */
export function villagersAt(ms: number): Villager[] {
  while ((FIRST_BIRTH_H + _children.length * BIRTH_EVERY_H) * HOUR_MS <= ms) _children.push(birth(_children.length));
  return [...FOUNDERS, ..._children.filter((v) => livesAt(v, ms))];
}

/** The villager born here at epoch `bornMs` under this name, living or dead. */
export function childNamed(name: string, bornMs: number): Villager | undefined {
  return villagersAt(bornMs).find((v) => v.name === name && v.parents.length > 0);
}

/** A villager's age in brain-years at epoch `ms`: a life is `NPC_LIFESPAN_YEARS` long. */
export function ageYearsAt(v: Villager, ms: number): number {
  if (v.diesMs === Infinity) return FOUNDER_AGE_YEARS;
  return Math.max(0, (ms - v.bornMs) / (v.diesMs - v.bornMs)) * NPC_LIFESPAN_YEARS;
}
