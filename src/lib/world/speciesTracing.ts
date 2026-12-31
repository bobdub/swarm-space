/**
 * speciesTracing — finding a discovered species again: the lineage that was
 * met, where it lived, and where it lives now.
 *
 * The wiki keeps a species' number, colour and day, not its looks. All evolved
 * life is a pure function of its place, the shared clock and what players killed there (`evolvedDeaths.ts`), so living every
 * place through again from its beginning meets the same species, with the
 * looks they had that day. Nothing is stored or sent, and the colonies on
 * screen are not touched. It takes a second or two of work, done in short
 * slices.
 *
 * A species from before a change to the rules of evolution is not met again;
 * its trace is null.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Color } from 'three';
import { getEarthLocalSiteFrame, getEarthPoseTime, SHARED_VILLAGE_ISLAND_ANCHOR } from '@/lib/brain/earth';
import { EMBER_ISLE_NAME } from '@/lib/brain/emberIsle/emberIsleSite';
import { getNorthFrame } from '@/lib/brain/mapProjection';
import { bearingTo, compassPoint, formatDistance } from '@/lib/brain/navigation';
import { EPOCH_SECONDS, FOUNDER_CELLS } from '@/lib/brain/evolution/constants';
import { ownColor, seaColor } from '@/lib/brain/evolution/display';
import { lifeClockAt } from '@/lib/brain/evolution/lifecycle';
import { EARTH_LIFE } from '@/lib/brain/evolution/lifeWorld';
import { founderQuotas, genesisCheckpoint, stepCheckpoint, type Lineage } from '@/lib/brain/evolution/lineage';
import { DERIVED, derive } from '@/lib/brain/evolution/model';
import { getNurseries, type Nursery } from '@/lib/brain/evolution/nurseries';
import { getAllPlanetLife } from '@/lib/brain/evolution/planetSites';
import { PLANETS } from '@/lib/brain/planets';
import { MUSHROOM_BED_PREFIX, getMeadows, getMushroomBeds, getNewcomerSites, getPondBed, getShores } from '@/lib/brain/evolution/shore';
import { keptIn } from '@/lib/world/evolvedDeaths';
import { poseTimeFromCreatedAt } from '@/lib/world/placementController';
import { listDiscoveries, speciesNamesVersion, subscribeSpeciesNames, type Discovery } from '@/lib/world/speciesNamesStore';

export interface SpeciesTrace {
  /** Where it was met, and the lineage that was met there, as it was then. */
  site: Nursery;
  epoch: number;
  lineage: Lineage;
  /** Every place where some of it can be seen now. */
  livesAt: Nursery[];
}

/** Epochs a meeting may be off, for a clock that was corrected in between. */
const SLACK_EPOCHS = 1;
/** Work done in one go (ms). */
const SLICE_MS = 6;
/** Colony ticks lived through between two looks at the clock. */
const SLICE_TICKS = 10;
/** How often an open tab looks whether a new epoch began, and with it who lives where. */
const EPOCH_CHECK_MS = 15_000;

const met = new Color();
const shown = new Color();
const own = new Color();
const row = new Float64Array(DERIVED);

/** How far a lineage's colour is from the one that was seen. */
function colourGap(l: Lineage, site: Nursery, swatch: string): number {
  ownColor(own, l.traits, 0);
  if (site.env.land) shown.copy(own);
  else {
    derive(l.genome, 0, site.env, row, 0);
    seaColor(shown, row, 0, own);
  }
  met.set(swatch);
  return Math.hypot(shown.r - met.r, shown.g - met.g, shown.b - met.b);
}

/**
 * Lives every place through up to `earthEpoch` (the Earth's; other worlds began later), yielding between steps, and
 * returns what became of each of `wanted`.
 */
export function* traceSpecies(
  wanted: readonly Discovery[], sites: readonly Nursery[], earthEpoch: number,
): Generator<void, Map<number, SpeciesTrace | null>> {
  const asked = new Map(wanted.map((d) => [d.speciesId, { d, epoch: lifeClockAt(poseTimeFromCreatedAt(d.discoveredAt)).epoch }]));
  const best = new Map<number, Omit<SpeciesTrace, 'livesAt'> & { off: number; gap: number }>();
  const alive = new Map<number, Nursery[]>();
  for (const site of sites) {
    // Every world's life began on an epoch of the Earth's.
    const later = Math.round(((site.env.world ?? EARTH_LIFE).genesisS - EARTH_LIFE.genesisS) / EPOCH_SECONDS);
    const nowEpoch = earthEpoch - later;
    let cp = genesisCheckpoint(site.env);
    if (cp.epoch > nowEpoch) continue;
    for (;;) {
      for (const lineage of cp.lineages) {
        const a = asked.get(lineage.speciesId);
        if (!a || a.d.rooted !== (site.env.rooted === true)) continue;
        const off = Math.abs(cp.epoch + later - a.epoch);
        const held = best.get(lineage.speciesId);
        if (off > SLACK_EPOCHS || (held && off > held.off)) continue;
        // Of several lines of one species, the one coloured like the body that was met.
        const gap = colourGap(lineage, site, a.d.swatch);
        if (!held || off < held.off || gap < held.gap) best.set(lineage.speciesId, { site, epoch: cp.epoch, lineage, off, gap });
      }
      if (cp.epoch >= nowEpoch) break;
      let kept = keptIn(site, cp, { ticks: SLICE_TICKS });
      while (kept === null) {
        yield;
        kept = keptIn(site, cp, { ticks: SLICE_TICKS });
      }
      cp = stepCheckpoint(cp, site.env, kept);
      yield;
    }
    // Only a line that founds a body this epoch can be seen.
    const bodies = founderQuotas(cp, FOUNDER_CELLS);
    const here = new Set(cp.lineages.filter((_l, i) => bodies[i] > 0).map((l) => l.speciesId));
    for (const id of here) if (asked.has(id)) alive.set(id, [...(alive.get(id) ?? []), site]);
  }
  return new Map([...asked.keys()].map((id) => {
    const b = best.get(id);
    return [id, b ? { site: b.site, epoch: b.epoch, lineage: b.lineage, livesAt: alive.get(id) ?? [] } : null];
  }));
}

/** Every place with evolved life. */
export function lifeSites(): Nursery[] {
  const pond = getPondBed();
  return [...getNurseries(), ...getShores(), ...getMeadows(), ...getNewcomerSites(), ...(pond ? [pond] : []), ...getMushroomBeds(), ...getAllPlanetLife()];
}

/** "in a meadow, 690 m NE of the village", or "in a pool on Verdane". */
export function placeOf(site: Nursery): string {
  const { env, on } = site;
  if (on) return `${env.rooted ? 'in a meadow' : env.land ? 'on a shore' : 'in a pool'} on ${PLANETS[on.id].name}`;
  if (env.wet) return 'in the village pond';
  if (site.id.startsWith(MUSHROOM_BED_PREFIX)) return `by a path of ${EMBER_ISLE_NAME}`;
  const village = getNorthFrame(getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal);
  const { bearing, distanceM } = bearingTo(village, site.home);
  const kind = env.rooted ? 'in a meadow' : env.land ? 'on a beach' : 'in the sea';
  return `${kind}, ${formatDistance(distanceM)} ${compassPoint(bearing)} of the village`;
}

// ── The traces of this account's discoveries ───────────────────────────

let traces = new Map<number, SpeciesTrace | null>();
/** The epoch `traces` were made in; where a species lives is only true for that one. */
let tracedEpoch = -1;
let timer: ReturnType<typeof setTimeout> | undefined;
let viewers = 0;
const listeners = new Set<() => void>();

function start(): void {
  if (timer !== undefined || viewers === 0) return;
  const wanted = listDiscoveries();
  const { epoch } = lifeClockAt(getEarthPoseTime());
  if (epoch === tracedEpoch && wanted.every((d) => traces.has(d.speciesId))) return;
  let work: ReturnType<typeof traceSpecies> | null = null;
  const slice = () => {
    timer = undefined;
    try {
      work ??= traceSpecies(wanted, lifeSites(), epoch);
      const until = performance.now() + SLICE_MS;
      let step = work.next();
      while (!step.done && performance.now() < until) step = work.next();
      if (!step.done) {
        timer = setTimeout(slice, 0);
        return;
      }
      traces = step.value as Map<number, SpeciesTrace | null>;
    } catch (err) {
      console.warn('[speciesTracing] could not trace', err);
      traces = new Map(wanted.map((d) => [d.speciesId, null]));
    }
    tracedEpoch = epoch;
    for (const fn of [...listeners]) fn();
    // What was discovered meanwhile.
    start();
  };
  timer = setTimeout(slice, 0);
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Trace what this account discovered while the caller is on screen. */
export function useSpeciesTracing(): void {
  const version = useSyncExternalStore(subscribeSpeciesNames, speciesNamesVersion);
  useEffect(() => {
    viewers++;
    const check = setInterval(start, EPOCH_CHECK_MS);
    return () => {
      clearInterval(check);
      if (--viewers > 0) return;
      clearTimeout(timer);
      timer = undefined;
    };
  }, []);
  useEffect(start, [version]);
}

/** The trace of a discovered species: undefined while it is being looked for, null when it can't be found. */
export function useSpeciesTrace(speciesId: number): SpeciesTrace | null | undefined {
  return useSyncExternalStore(subscribe, () => traces.get(speciesId));
}

export function _resetSpeciesTracingForTest(): void {
  clearTimeout(timer);
  timer = undefined;
  traces = new Map();
  tracedEpoch = -1;
}
