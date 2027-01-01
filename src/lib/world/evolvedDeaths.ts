/**
 * evolvedDeaths — the creatures and plants of evolved life that players killed,
 * shared by every peer: a body someone killed is dead for everyone, and its
 * lineage goes on only from those that were left.
 *
 * One record per place, epoch and lineage: the bodies that died, and how much
 * of the lineage was still alive after the last of them (`kept`, in
 * thousandths). Two copies join by the lower `kept` and all the dead of both,
 * so it does not matter in which order, or how often, peers hear of them. Two
 * players who hunted without hearing of each other each know only their own
 * dead, so whoever lives an epoch through counts again who survived them all
 * (`keptIn`). Once an epoch is well past, only `kept` still counts and the
 * list of dead is let go. `kept` is what `evolution/lineage.ts` steps the lineage on with.
 *
 * Epochs here are the Earth's, whatever world a place is on: life on each world
 * counts from its own beginning, always a whole number of epochs after the
 * Earth's (`earthEpoch`), so one clock serves every record.
 *
 * Records are never dropped by age, because the history of a place is worked
 * out from its beginning: only the size cap applies, oldest first.
 */
import { getEarthPoseTime } from '@/lib/brain/earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S } from '@/lib/brain/evolution/constants';
import type { NurseryEnv } from '@/lib/brain/evolution/environment';
import { EARTH_LIFE, type LifeWorld } from '@/lib/brain/evolution/lifeWorld';
import { SurvivorCount } from '@/lib/brain/evolution/lifecycle';
import type { Checkpoint } from '@/lib/brain/evolution/lineage';

/** Deaths count from here on (31 December 2026, 19:00 UTC). Nothing may change what evolved before. Never move it. */
export const FIRST_DEATH_EPOCH = 4296;
const KEPT_ALL = 1000;
/** Epochs the list of dead is held for: two hours for hunters out of touch to find each other. */
const DEAD_LISTED_EPOCHS = 12;
const MAX_RECORDS = 10_000;
/** More than a place can bear of one lineage in an epoch. */
const MAX_DEAD = 1000;
/** A page of records stays well under the 48 KB relay limit. */
const PAGE_CHARS = 30_000;
const STORAGE_KEY = 'brain.evolvedDeaths.v1';

export interface Deaths {
  site: string;
  epoch: number;
  lineage: number;
  /** Thousandths of the lineage still alive; 0 when all of it was killed. */
  kept: number;
  dead: number[];
  /** Set once lists of dead were joined that knew nothing of each other: `kept` then has to be counted. */
  apart?: true;
}

type Gossip = (records: Deaths[]) => void;
type Listener = (site: string, epoch: number) => void;

let records: Map<string, Deaths> | null = null;
/** `kept` by place and epoch, for the evolution. */
const tolls = new Map<string, Map<number, number>>();
const listeners = new Set<Listener>();
let gossip: Gossip | null = null;
let version = 0;

const keyOf = (r: Pick<Deaths, 'site' | 'epoch' | 'lineage'>) => `${r.site}:${r.epoch}:${r.lineage}`;
const tollKey = (site: string, epoch: number) => `${site}:${epoch}`;
/** An epoch of a world's own life, by the Earth's count. */
export const earthEpoch = (epoch: number, { genesisS }: LifeWorld = EARTH_LIFE): number =>
  epoch + Math.round((genesisS - LIFE_GENESIS_S) / EPOCH_SECONDS);
const epochNow = () => Math.floor((getEarthPoseTime() - LIFE_GENESIS_S) / EPOCH_SECONDS);
const isPast = (epoch: number) => epoch < epochNow() - DEAD_LISTED_EPOCHS;
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff;

function readDeaths(raw: unknown): Deaths | null {
  const r = raw as Deaths | null;
  if (!r || typeof r !== 'object' || typeof r.site !== 'string' || !/^[a-z0-9-]{1,40}$/.test(r.site)) return null;
  if (!Number.isInteger(r.epoch) || r.epoch < FIRST_DEATH_EPOCH || r.epoch > epochNow() + 1 || !isId(r.lineage)) return null;
  if (!Number.isInteger(r.kept) || r.kept < 0 || r.kept > KEPT_ALL) return null;
  if (!Array.isArray(r.dead) || r.dead.length > MAX_DEAD || !r.dead.every(isId)) return null;
  return { site: r.site, epoch: r.epoch, lineage: r.lineage, kept: r.kept, dead: r.dead, ...(r.apart === true && { apart: true }) };
}

/** Join one record in. The joined record when it told anything new, else null. */
function join(all: Map<string, Deaths>, r: Deaths, own = false): Deaths | null {
  const key = keyOf(r);
  const held = all.get(key);
  const dead = isPast(r.epoch) ? [] : [...new Set([...held?.dead ?? [], ...r.dead])].sort((a, b) => a - b);
  const kept = Math.min(held?.kept ?? KEPT_ALL, r.kept);
  // More dead than either knew of. A player's own next kill counted the ones before it.
  const apart = r.apart || held?.apart || (!own && dead.length > Math.max(held?.dead.length ?? 0, new Set(r.dead).size));
  if (held && held.kept === kept && dead.length <= held.dead.length && !apart === !held.apart) return null;
  if (dead.length > MAX_DEAD) return null;
  const joined: Deaths = { site: r.site, epoch: r.epoch, lineage: r.lineage, kept, dead, ...(apart && { apart: true }) };
  all.set(key, joined);
  let toll = tolls.get(tollKey(r.site, r.epoch));
  if (!toll) tolls.set(tollKey(r.site, r.epoch), toll = new Map());
  toll.set(r.lineage, kept);
  return joined;
}

function load(): Map<string, Deaths> {
  if (records) return records;
  records = new Map();
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(raw)) for (const v of raw) { const r = readDeaths(v); if (r) join(records, r); }
  } catch { /* storage blocked or corrupt */ }
  return records;
}

/** What was counted at places where hunters were out of touch, or is being: for which dead of which life. */
const counts = new Map<string, { of: string; count: SurvivorCount | null }>();

function add(more: readonly Deaths[], own = false): Deaths[] {
  const all = load();
  const fresh = more.map((r) => join(all, r, own)).filter((r): r is Deaths => r !== null);
  if (!fresh.length) return fresh;
  for (const [key, r] of all) if (r.dead.length && isPast(r.epoch)) all.set(key, { ...r, dead: [] });
  if (all.size > MAX_RECORDS) {
    for (const r of [...all.values()].sort((a, b) => a.epoch - b.epoch).slice(0, all.size - MAX_RECORDS)) {
      all.delete(keyOf(r));
      const toll = tolls.get(tollKey(r.site, r.epoch));
      toll?.delete(r.lineage);
      if (!toll?.size) tolls.delete(tollKey(r.site, r.epoch));
    }
  }
  try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...all.values()])); } catch { /* storage blocked */ }
  version++;
  for (const r of fresh) for (const fn of listeners) fn(r.site, r.epoch);
  try { gossip?.(fresh); } catch { /* no mesh */ }
  return fresh;
}

/** Only the last of them ends a lineage, however many there were. */
const keptOf = (alive: number, total: number) => (alive <= 0 ? 0 : Math.max(1, Math.floor((KEPT_ALL * alive) / total)));

/** This player killed a body: `alive` of the `total` of its lineage at that place live on. */
export function recordDeath(site: string, epoch: number, lineage: number, id: number, alive: number, total: number): void {
  if (epoch < FIRST_DEATH_EPOCH) return;
  add([{ site, epoch, lineage, kept: keptOf(alive, total), dead: [id] }], true);
}

/** What another peer knows. What was new here is passed on. Returns how many records were. */
export function acceptDeaths(payload: unknown): number {
  if (!Array.isArray(payload)) return 0;
  return add(payload.slice(0, MAX_RECORDS).map(readDeaths).filter((r): r is Deaths => r !== null)).length;
}

export function listDeaths(): Deaths[] { return [...load().values()]; }

/** Records in messages small enough for every relay. */
export function deathPages(all: readonly Deaths[]): Deaths[][] {
  const pages: Deaths[][] = [];
  let room = 0;
  for (const r of all) {
    const size = JSON.stringify(r).length + 1;
    if (size > room) { pages.push([]); room = PAGE_CHARS; }
    pages[pages.length - 1].push(r);
    room -= size;
  }
  return pages;
}

/** The same number on two devices that know the same, so they need not send each other everything. */
export function deathsDigest(): number {
  let sum = 0;
  for (const r of load().values()) {
    let h = 0x811c9dc5;
    for (const c of `${keyOf(r)}:${r.kept}:${r.dead.join()}:${r.apart ?? ''}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    sum = (sum + (h >>> 0)) >>> 0;
  }
  return sum;
}

/** Thousandths of each hunted lineage that lived through `epoch` at a place; undefined when nobody hunted there. */
export function keptAt(site: string, epoch: number): ReadonlyMap<number, number> | undefined {
  load();
  return tolls.get(tollKey(site, epoch));
}

/**
 * The same for the epoch a checkpoint begins. Where hunters were out of touch,
 * who survived them all is counted first: null while that takes more ticks
 * than `budget` has.
 */
export function keptIn(site: { id: string; env: NurseryEnv }, cp: Checkpoint, budget: { ticks: number }): ReadonlyMap<number, number> | null | undefined {
  const epoch = earthEpoch(cp.epoch, site.env.world);
  const toll = keptAt(site.id, epoch);
  if (!toll) return undefined;
  const here = [...toll.keys()].map((lineage) => load().get(keyOf({ site: site.id, epoch, lineage }))!);
  const dead = here.flatMap((r) => r.dead);
  if (dead.length > 0 && here.some((r) => r.apart)) {
    const key = tollKey(site.id, epoch);
    // Deaths heard of later, here or in an epoch before, make it another count.
    const of = `${[...dead].sort((a, b) => a - b).join()}|${cp.lineages.map((l) => `${l.id}:${l.share}`).join()}`;
    let held = counts.get(key);
    if (held?.of !== of) counts.set(key, held = { of, count: new SurvivorCount(cp, site.env, dead) });
    if (held.count) {
      const left = held.count.advance(budget);
      if (!left) return null;
      held.count = null;
      add(here.flatMap((r) => {
        const n = left.get(r.lineage);
        return n ? [{ ...r, kept: keptOf(n.alive, n.total) }] : [];
      }));
    }
  }
  return keptAt(site.id, epoch);
}

/** Everything that died in `epoch`. */
export function deadIn(epoch: number): Deaths[] { return listDeaths().filter((r) => r.epoch === epoch); }

/** Changes whenever anything new is known. */
export function deathsVersion(): number { load(); return version; }

export function onDeaths(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function attachDeathsGossip(fn: Gossip | null): void { gossip = fn; }

export function _resetEvolvedDeathsForTest(forgetStored = true): void {
  records = null;
  tolls.clear();
  counts.clear();
  version++;
  if (forgetStored) try { globalThis.localStorage?.removeItem(STORAGE_KEY); } catch { /* storage blocked */ }
}
