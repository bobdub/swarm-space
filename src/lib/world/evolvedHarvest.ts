/**
 * evolvedHarvest — gathering, fishing and hunting among evolved life.
 *
 * `CellLifeLayer` hands over the colonies it draws (`publishLife`); this
 * module finds the body in reach (`evolution/kin.ts`). There is no quota, and
 * what a player kills is dead for everyone (`evolvedDeaths.ts`): it and all
 * that would have come of it are drawn and offered nowhere again, and the next
 * epoch (10 minutes) founds its lineage only from what was left of it.
 * What grows back rests for this player alone until that epoch: the fruit of a
 * tree that was picked, the honey of a home that was emptied, and bees whose
 * home was broken. That memory is the account's
 * (`accountKept.ts`), so neither a reload nor another of the player's devices
 * refills a beach; other players are never sent it.
 *
 * Dragon-kin are never prey. They leave their usual spot to come at a player
 * in sight, on that player's device only, like a shark backing off
 * (`sea/sharks.ts`), and strike in reach.
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { deckElevationAt } from '@/lib/brain/sea/deckSupport';
import { worldRadius, type LandWorldId } from '@/lib/brain/worldGround';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { pondDepthAt } from '@/lib/brain/nature/pondCarve';
import { isGroundCleared } from '@/lib/brain/nature/clearedGround';
import { Color } from 'three';
import { CHEM_COUNT, SPROUT_TICKS } from '@/lib/brain/evolution/constants';
import { displayRadius, ownColor, seaColor } from '@/lib/brain/evolution/display';
import { bodyKin, settledKin, type KinKey } from '@/lib/brain/evolution/kin';
import type { CellBuffers, LifeTrace } from '@/lib/brain/evolution/lifecycle';
import { D_PHENO, DERIVED } from '@/lib/brain/evolution/model';
import type { Nursery } from '@/lib/brain/evolution/nurseries';
import type { Realized } from '@/lib/brain/evolution/runtime';
import { pondGrowth, pondHabit, pondPlantHeight, pondPlantReach } from '@/lib/brain/evolution/pondHabit';
import { TRAITS, T_EARS, T_LEG_LENGTH, T_NECK } from '@/lib/brain/evolution/traits';
import { deadIn, deathsVersion, earthEpoch, recordDeath, _resetEvolvedDeathsForTest } from '@/lib/world/evolvedDeaths';
import { evolvedTakes, liveEpoch, showEpoch, shownEpoch, type Takes } from '@/lib/world/evolvedTakes';
import type { SpeciesTraits } from '@/lib/world/speciesNamesStore';

/** Reach (m, over the ground) of a tool to a body, and most it may be above or below the feet. */
export const EVOLVED_REACH_M = 2.8;
const REACH_HEIGHT_M = 3.5;
/** A line reaches fish-kin and shark-kin this far from the float (m): about a nursery's width. */
export const EVOLVED_HOOK_M = 20;
/** How far dragon-kin see a player, how far they leave their spot, and how fast they run (m, m/s). */
export const DRAGON_SIGHT_M = 14;
export const DRAGON_LEASH_M = 12;
export const DRAGON_RUN_MPS = 3.2;
export const DRAGON_STRIKE_M = 1.4;
/** Seconds all dragon-kin leave a player alone after one of them strikes. */
export const DRAGON_KIN_REST_S = 20;

export interface EvolvedBody {
  siteId: string;
  id: number;
  lineage: number;
  /** Its species, the same number on every device. */
  speciesId: number;
  kin: KinKey;
  /** Unit normal where it stands, in its world's frame, and its height over mean sea level or the planet's radius (m). */
  n: Vec3;
  height: number;
  /** Grown enough to bear fruit. */
  grown: boolean;
}

interface Lean { x: number; z: number; vx: number; vz: number }
/** `dead` is what any player killed, `gone` that and what left for this player alone. */
interface Taken { gone: Set<string>; rest: Set<string>; dead: Set<string> }

let list: ReadonlyArray<Realized<Nursery>> = [];
let fraction = 0;
let cap = 0;
/** What was taken in the epoch on screen, ready to look up, and the stored value it was made from. */
let taken: (Taken & { from: Takes; epoch: number; deaths: number }) | null = null;
/** Who came of whom, in the order they were born: this epoch's, and the last one's in case it is still being caught up on. */
let births = new Map<string, readonly string[]>();
let olderBirths: typeof births = new Map();
/** Cuts landed on each tree-kin body, this session. */
const cuts = new Map<string, number>();
/** How far each dragon-kin has left its spot, in its site's metres. */
const leans = new Map<string, Lean>();
let prey: { n: Vec3; swimming: boolean; height: number } | null = null;
let dragonsRestUntil = -Infinity;

const bodyKey = (siteId: string, id: number) => `${siteId}:${id}`;
/** A tree whose fruit was picked. */
const pickedKey = (body: string) => `${body}:picked`;
/** Bees of a lineage share one home at a place, so its honey is taken from all of them at once. */
const combKey = (b: Pick<EvolvedBody, 'siteId' | 'lineage'>) => `${b.siteId}:${b.lineage}:comb`;

/** What was taken stays taken in all that comes of it. A picked tree stays picked, but its seedling bears its own fruit. */
function inherit({ gone, rest, dead }: Taken, from: string, born: readonly string[]): void {
  if (dead.has(from)) for (const key of born) dead.add(key);
  if (gone.has(from)) for (const key of born) gone.add(key);
  if (rest.has(pickedKey(from))) rest.add(pickedKey(born[0]));
}

function load(): Taken {
  const from = evolvedTakes.now();
  const epoch = liveEpoch();
  const deaths = deathsVersion();
  if (taken?.from !== from || taken.epoch !== epoch || taken.deaths !== deaths) {
    const now = from[epoch];
    const dead = new Set(deadIn(epoch).flatMap((r) => r.dead.map((id) => bodyKey(r.site, id))));
    taken = { from, epoch, deaths, dead, gone: new Set([...now?.gone ?? [], ...dead]), rest: new Set(now?.rest) };
    // It may have been taken on another device, before births this one has already seen.
    for (const seen of [olderBirths, births]) for (const [parent, born] of seen) inherit(taken, parent, born);
  }
  return taken;
}

function take(gone: string[], rest: string[]): void {
  evolvedTakes.add({ [liveEpoch()]: { gone, rest } });
}

/** The colonies on screen now, and how many bodies of them are drawn at most. */
export function publishLife(realized: ReadonlyArray<Realized<Nursery>>, epoch: number, tickFraction: number, drawn: number): void {
  list = realized;
  fraction = tickFraction;
  cap = drawn;
  if (!realized.length || shownEpoch() === epoch) return;
  // A new epoch founds every place again: all that was taken has grown back.
  showEpoch(epoch);
  cuts.clear();
  leans.clear();
  olderBirths = births;
  births = new Map();
}

/** Is the body dead, or gone for this player? Then it is not drawn. */
export function isTaken(siteId: string, id: number): boolean {
  return load().gone.has(bodyKey(siteId, id));
}

/** Follow a body through its divisions, so what was taken stays taken and a hunter keeps its place. */
export function followLife(siteId: string, e: Parameters<LifeTrace>[0]): void {
  if (e.type !== 'fission') return;
  const from = bodyKey(siteId, e.parentId);
  const lean = leans.get(from);
  const cut = cuts.get(from);
  const born = e.daughters.map((id) => bodyKey(siteId, id));
  births.set(from, born);
  inherit(load(), from, born);
  for (const key of born) {
    if (lean) leans.set(key, { ...lean });
    if (cut) cuts.set(key, cut);
  }
  leans.delete(from);
  cuts.delete(from);
}

/** How far a dragon-kin body stands from its usual spot on this device. */
export function leanOf(siteId: string, id: number): Readonly<Lean> | undefined {
  return leans.size ? leans.get(bodyKey(siteId, id)) : undefined;
}

function arc(a: Vec3, b: Vec3, radius = EARTH_RADIUS): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * radius;
}

/** Is there a floor on the ground at `n`, that nothing rooted grows through? */
export function isSiteCleared({ on }: Pick<Nursery, 'on'>, n: Vec3): boolean {
  return on ? deckElevationAt(n, on.groundAt(n) + 1, undefined, on.id) > -Infinity : isGroundCleared(n, 'flower');
}

/**
 * Every body on screen near `near`, where it is drawn now.
 * Only the Earth's unless another world is named: no line is cast and no dragon-kin hunts elsewhere yet.
 */
function* bodies(near: Vec3, withinM: number, world: LandWorldId = 'earth'): Generator<{ body: EvolvedBody; site: Nursery; x: number; z: number; cells: CellBuffers; i: number }> {
  let k = 0;
  for (const r of list) {
    if (!r.ready) continue;
    const { nursery: site, life } = r;
    if ((site.on?.id ?? 'earth') !== world) continue;
    const radius = site.on?.radius ?? EARTH_RADIUS;
    const { cells: c, count } = life.colony;
    for (let i = 0; i < count && k < cap; i++, k++) {
      if (isTaken(site.id, c.id[i])) continue;
      const lean = leanOf(site.id, c.id[i]);
      const x = c.x[i] - c.vx[i] * (1 - fraction) + (lean?.x ?? 0);
      const z = c.z[i] - c.vz[i] * (1 - fraction) + (lean?.z ?? 0);
      const v: Vec3 = [0, 1, 2].map((a) => site.home[a] + (site.e1[a] * x + site.e2[a] * z) / radius) as Vec3;
      const l = Math.hypot(v[0], v[1], v[2]);
      const n: Vec3 = [v[0] / l, v[1] / l, v[2] / l];
      if (arc(n, near, radius) > withinM) continue;
      if (site.env.rooted && isSiteCleared(site, n)) continue;
      yield {
        site, x, z, cells: c, i,
        body: {
          siteId: site.id, id: c.id[i], lineage: c.lineage[i], speciesId: c.species[i],
          kin: bodyKin(life.checkpoint, site.env, c.lineage[i], c.derived, i), n,
          height: site.env.land ? (site.on?.groundAt ?? groundElevationAt)(n) : (site.on?.water ?? 0) - 0.5,
          grown: c.age[i] >= SPROUT_TICKS,
        },
      };
    }
  }
}

/** What each way of working takes. Everything but a bucket breaks a bees' home. */
export type EvolvedWork = 'gather' | 'chop' | 'hunt' | 'other';
const WORKS: Record<EvolvedWork, readonly KinKey[]> = {
  gather: ['mushroom', 'tree', 'flower', 'fruit', 'bee', 'egg'],
  chop: ['tree', 'bee'],
  hunt: ['chicken', 'bee'],
  other: ['bee'],
};

/** Is there nothing on it to gather until it has grown back? */
function bare(b: EvolvedBody): boolean {
  const { rest } = load();
  return b.kin === 'tree' ? rest.has(pickedKey(bodyKey(b.siteId, b.id))) : b.kin === 'bee' && rest.has(combKey(b));
}

/**
 * The nearest body within reach of feet at `n` of `world`, `height` m above its mean sea level or radius, that `work`
 * applies to. `spent` is the kin in reach whose fruit or honey has all been gathered, when there is nothing else.
 */
export function findEvolved(n: Vec3, height: number, work: EvolvedWork, world: LandWorldId = 'earth'): { body: EvolvedBody | null; spent: KinKey | null } {
  let best: EvolvedBody | null = null;
  let bestD = Infinity;
  let spent: KinKey | null = null;
  for (const { body } of bodies(n, EVOLVED_REACH_M, world)) {
    if (!WORKS[work].includes(body.kin) || Math.abs(body.height - height) > REACH_HEIGHT_M) continue;
    if (work === 'gather' && bare(body)) { spent = body.kin; continue; }
    const d = arc(body.n, n, worldRadius(world));
    if (d < bestD) { best = body; bestD = d; }
  }
  return { body: best, spent: best ? null : spent };
}

/** What stands nearest within reach of a tool that found nothing to do: its kin. */
export function evolvedInReach(n: Vec3, height: number, world: LandWorldId = 'earth'): KinKey | null {
  let what: KinKey | null = null;
  let bestD = Infinity;
  for (const { body } of bodies(n, EVOLVED_REACH_M, world)) {
    const d = arc(body.n, n, worldRadius(world));
    if (d >= bestD || Math.abs(body.height - height) > REACH_HEIGHT_M) continue;
    bestD = d;
    what = body.kin;
  }
  return what;
}

/** Farthest (m) a body can be clicked, and how far a click may miss: this much, and more with distance. */
export const EVOLVED_CLICK_M = 30;
const CLICK_SLACK_M = 0.12;
const CLICK_SLACK_PER_M = 0.012;

/**
 * The body a click ray meets first, and how far along the ray
 * (m). `origin` is in metres from the middle of `world` and `dir` a unit vector,
 * both in that world's own frame.
 */
export function evolvedOnRay(origin: Vec3, dir: Vec3, world: LandWorldId = 'earth'): { body: EvolvedBody; distance: number; land: boolean } | null {
  let best: { body: EvolvedBody; distance: number; land: boolean } | null = null;
  const r0 = Math.hypot(origin[0], origin[1], origin[2]);
  if (!(r0 > 0)) return null;
  const from: Vec3 = [origin[0] / r0, origin[1] / r0, origin[2] / r0];
  for (const { body, site, cells, i } of bodies(from, EVOLVED_CLICK_M, world)) {
    const { env } = site;
    const water = site.on?.water ?? 0;
    const radius = displayRadius(cells.derived[i * DERIVED + D_PHENO + 5], 1);
    // The drawn body stands between `low` and `high` over the sea: a stalk from the
    // ground (in the pond with the top of a water plant, `crown` m wide), a walker on its legs, a swimmer just under water.
    let low = water - 1.4, high = water - 0.2, crown = radius;
    if (env.rooted) {
      low = body.height;
      const neck = cells.traits[i * TRAITS + T_NECK];
      high = low + radius * (1.6 + 3.2 * neck);
      if (env.wet) {
        const deep = pondDepthAt(body.n);
        const habit = pondHabit(deep, cells.derived[i * DERIVED + D_PHENO + 1], cells.x[i], cells.z[i]);
        high = low + pondPlantHeight(habit, deep, neck, pondGrowth(cells.age[i]));
        crown = pondPlantReach(habit, cells.traits[i * TRAITS + T_EARS]);
      }
    } else if (env.land) {
      low = body.height;
      high = low + radius * (2.2 + 1.3 * cells.traits[i * TRAITS + T_LEG_LENGTH]);
    }
    const steps = Math.max(1, Math.ceil((high - low) / radius));
    for (let s = 0; s <= steps; s++) {
      const r = (site.on?.radius ?? EARTH_RADIUS) + low + ((high - low) * s) / steps;
      const to = [0, 1, 2].map((a) => body.n[a] * r - origin[a]);
      const along = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2];
      if (along <= 0 || along > EVOLVED_CLICK_M || (best && along >= best.distance)) continue;
      const miss = Math.sqrt(Math.max(0, to[0] * to[0] + to[1] * to[1] + to[2] * to[2] - along * along));
      if (miss <= (s === steps ? crown : radius) + CLICK_SLACK_M + CLICK_SLACK_PER_M * along) best = { body, distance: along, land: env.land === true && !env.wet };
    }
  }
  return best;
}

const own = new Color();
const shown = new Color();

/** What can be seen of a body, for the Discovered wiki. Null once its colony is off screen. */
export function traitsOfEvolved(b: Pick<EvolvedBody, 'siteId' | 'id'>): SpeciesTraits | null {
  for (const { nursery, life } of list) {
    if (nursery.id !== b.siteId) continue;
    const { cells: c, count } = life.colony;
    for (let i = 0; i < count; i++) {
      if (c.id[i] !== b.id) continue;
      ownColor(own, c.traits, i * TRAITS);
      const colour = nursery.env.land ? own : seaColor(shown, c.derived, i * DERIVED, own);
      return {
        swatch: `#${colour.getHexString()}`,
        rooted: nursery.env.rooted === true,
        elements: Array.from(c.comp.subarray(i * CHEM_COUNT, (i + 1) * CHEM_COUNT)),
      };
    }
  }
  return null;
}

/** The body is dead, for every player and for good: its lineage goes on from those that are left (`evolvedDeaths.ts`). */
export function takeEvolved(b: EvolvedBody): void {
  take([bodyKey(b.siteId, b.id)], []);
  const place = list.find((r) => r.nursery.id === b.siteId);
  if (!place) return;
  const { life, nursery } = place;
  const { dead } = load();
  const { cells, count } = life.colony;
  let total = 0, alive = 0;
  for (let i = 0; i < count; i++) {
    if (cells.lineage[i] !== b.lineage) continue;
    total++;
    if (cells.id[i] !== b.id && !dead.has(bodyKey(b.siteId, cells.id[i]))) alive++;
  }
  recordDeath(b.siteId, earthEpoch(life.checkpoint.epoch, nursery.env.world), b.lineage, b.id, alive, total);
}

/** Fruit or honey: the body stays, and that tree or that home has no more until the next epoch. */
export function pickEvolved(b: EvolvedBody): void {
  take([], [b.kin === 'bee' ? combKey(b) : pickedKey(bodyKey(b.siteId, b.id))]);
}

/** The bees' home is broken: all the bees of that lineage leave, and settle elsewhere next epoch. */
export function scatterEvolved(b: EvolvedBody): void {
  const gone: string[] = [];
  for (const r of list) {
    if (r.nursery.id !== b.siteId) continue;
    const { colony: { cells, count }, checkpoint } = r.life;
    // Those of the lineage that grew into something else don't live in it.
    const isBee = (i: number) => bodyKin(checkpoint, r.nursery.env, b.lineage, cells.derived, i) === 'bee';
    for (let i = 0; i < count; i++) if (cells.lineage[i] === b.lineage && isBee(i)) gone.push(bodyKey(b.siteId, cells.id[i]));
  }
  take(gone, []);
}

/** One more cut on a tree-kin body; returns how many it has. */
export function cutEvolved(b: EvolvedBody): number {
  const key = bodyKey(b.siteId, b.id);
  const n = (cuts.get(key) ?? 0) + 1;
  cuts.set(key, n);
  return n;
}

// ── Fishing ────────────────────────────────────────────────────────────

const REF = 'evolved:';

/** Is this shark id of the fishing engine an evolved lineage's? */
export function isEvolvedRef(id: string): boolean {
  return id.startsWith(REF);
}

const refOf = (b: EvolvedBody) => `${REF}${b.siteId}:${b.lineage}`;

function nearestCatch(n: Vec3, kin: 'fish' | 'shark', withinM: number, ref?: string, land?: boolean): EvolvedBody | null {
  let best: EvolvedBody | null = null;
  let bestD = Infinity;
  for (const { body, site } of bodies(n, withinM)) {
    if (body.kin !== kin || (ref && refOf(body) !== ref)) continue;
    if (land !== undefined && land !== (site.env.land === true)) continue;
    const d = arc(body.n, n);
    if (d < bestD) { best = body; bestD = d; }
  }
  return best;
}

/** True when fish-kin swim by the float: the bite comes as soon as over a school. */
export function evolvedFishNear(n: Vec3): boolean {
  return nearestCatch(n, 'fish', EVOLVED_HOOK_M, undefined, false) !== null;
}

/** Shark-kin that could take a bait at `n`, as a shark id for the fishing engine. */
export function hookableEvolvedShark(n: Vec3): string | null {
  const b = nearestCatch(n, 'shark', EVOLVED_HOOK_M, undefined, false);
  return b && refOf(b);
}

/** The shark-kin nearest `n`, as a shark id, and how far off it is (m). */
export function nearestEvolvedShark(n: Vec3): { id: string; metres: number } | null {
  const b = nearestCatch(n, 'shark', EVOLVED_HOOK_M, undefined, false);
  return b && { id: refOf(b), metres: arc(b.n, n) };
}

/** Is a body of that lineage still about `n`? */
export function evolvedStillThere(ref: string, n: Vec3): boolean {
  return nearestCatch(n, 'fish', EVOLVED_HOOK_M, ref) !== null || nearestCatch(n, 'shark', EVOLVED_HOOK_M, ref) !== null;
}

/** A fish came up at `n`: when fish-kin swim there it was one of them, which is returned. */
export function landEvolvedFish(n: Vec3, ref?: string): EvolvedBody | null {
  const b = nearestCatch(n, 'fish', EVOLVED_HOOK_M, ref, ref ? undefined : false);
  if (b) takeEvolved(b);
  return b;
}

/** A shark-kin was landed near `n`: that body. */
export function landEvolvedShark(ref: string, n: Vec3): EvolvedBody | null {
  const b = nearestCatch(n, 'shark', EVOLVED_HOOK_M, ref);
  if (b) takeEvolved(b);
  return b;
}

/** Fish-kin or shark-kin that went ashore, ahead of an angler at `n` facing `dir` (Earth-local). */
export function strandedCatch(n: Vec3, dir: Vec3, reachM: number): { n: Vec3; ref: string; kin: 'fish' | 'shark' } | null {
  let best: EvolvedBody | null = null;
  let bestD = Infinity;
  for (const { body, site } of bodies(n, reachM)) {
    if (!site.env.land || (body.kin !== 'fish' && body.kin !== 'shark')) continue;
    const d = arc(body.n, n);
    const ahead = ((body.n[0] - n[0]) * dir[0] + (body.n[1] - n[1]) * dir[1] + (body.n[2] - n[2]) * dir[2]) * EARTH_RADIUS;
    if (ahead < d * 0.7 || d >= bestD) continue;
    best = body;
    bestD = d;
  }
  return best && { n: best.n, ref: refOf(best), kin: best.kin as 'fish' | 'shark' };
}

// ── Dragon-kin ─────────────────────────────────────────────────────────

/** Where the player is, for dragon-kin to hunt; null when there is no one to hunt (a ghost, or away). */
export function setPrey(p: { n: Vec3; swimming: boolean; height: number } | null): void {
  prey = p;
}

/** Can dragon-kin of this place get at the player? Those of the sea at swimmers, those ashore at walkers. */
function withinGrasp(site: Nursery, b: EvolvedBody): boolean {
  if (!prey) return false;
  return site.env.land ? !prey.swimming && Math.abs(prey.height - b.height) <= 2.5 : prey.swimming;
}

/** Is there any dragon-kin on screen? Hardly ever, so ask this first. */
function dragonsAbout(): boolean {
  return list.some((r) => r.ready && [...settledKin(r.life.checkpoint, r.nursery.env).values()].includes('dragon'));
}

/** One frame of the hunt: dragon-kin in sight run at the player, the rest go back to their spots. */
export function stepHunt(dt: number, t: number): void {
  if (leans.size === 0 && (!prey || !dragonsAbout())) return;
  const near = prey?.n ?? list[0]?.nursery.home;
  if (!near || !(dt > 0)) return;
  const step = DRAGON_RUN_MPS * Math.min(dt, 0.25);
  const seen = new Set<string>();
  for (const { body, site, x, z } of bodies(near, DRAGON_SIGHT_M + DRAGON_LEASH_M)) {
    if (body.kin !== 'dragon' || site.env.rooted) continue;
    const key = bodyKey(body.siteId, body.id);
    seen.add(key);
    const lean = leans.get(key) ?? { x: 0, z: 0, vx: 0, vz: 0 };
    let wx = -lean.x, wz = -lean.z;
    if (prey && t >= dragonsRestUntil && withinGrasp(site, body) && arc(body.n, prey.n) <= DRAGON_SIGHT_M) {
      const d = [0, 1, 2].map((a) => (prey!.n[a] - site.home[a]) * EARTH_RADIUS);
      const px = d[0] * site.e1[0] + d[1] * site.e1[1] + d[2] * site.e1[2];
      const pz = d[0] * site.e2[0] + d[1] * site.e2[1] + d[2] * site.e2[2];
      wx = px - x;
      wz = pz - z;
    }
    const w = Math.hypot(wx, wz);
    const go = w > 1e-6 ? Math.min(1, step / w) : 0;
    let nx = lean.x + wx * go, nz = lean.z + wz * go;
    const far = Math.hypot(nx, nz);
    if (far > DRAGON_LEASH_M) { nx *= DRAGON_LEASH_M / far; nz *= DRAGON_LEASH_M / far; }
    if (Math.hypot(nx, nz) < 1e-3) leans.delete(key);
    else leans.set(key, { x: nx, z: nz, vx: (nx - lean.x) / dt, vz: (nz - lean.z) / dt });
  }
  for (const key of leans.keys()) if (!seen.has(key)) leans.delete(key);
}

/** Does a dragon-kin body strike the player now (shared time `t`)? All of them then rest a while. */
export function tryDragonKinStrike(t: number): boolean {
  if (!prey || t < dragonsRestUntil || !dragonsAbout()) return false;
  for (const { body, site } of bodies(prey.n, DRAGON_STRIKE_M)) {
    if (body.kin !== 'dragon' || !withinGrasp(site, body)) continue;
    dragonsRestUntil = t + DRAGON_KIN_REST_S;
    return true;
  }
  return false;
}

export function _resetEvolvedHarvestForTest(forgetStored = true): void {
  list = [];
  fraction = 0;
  cap = 0;
  taken = null;
  births = new Map();
  olderBirths = new Map();
  showEpoch(-1);
  evolvedTakes.forget();
  _resetEvolvedDeathsForTest(forgetStored);
  cuts.clear();
  leans.clear();
  prey = null;
  dragonsRestUntil = -Infinity;
  if (forgetStored) try { globalThis.localStorage?.removeItem(evolvedTakes.kind.key); } catch { /* storage blocked */ }
}
