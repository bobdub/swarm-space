/**
 * baseResources — deterministic resource clusters on Earth surface.
 *
 * Phase 7 scaffolding: water / wood / animal sites are seeded once per
 * session from a string seed (no Math.random — uses a simple FNV hash
 * fanout). They expose `tx, tz` Earth-tangent offsets that any caller
 * can resolve to a live world position via `anchorOnEarth(...)`.
 *
 * Read-only — never writes the field, never touches builderBlockEngine.
 * Consumed by NPC verbs (gather/hunt/drink) and the NpcSwarmLayer
 * presentation layer.
 */

/**
 * water / wood / animal feed the village. stone and fiber are where
 * crafters make home-building materials;
 * clay and dirt are dug beside each villager's own home, so they have no
 * shared site (see `villageSchedule.ts`).
 */
export type ResourceKind = 'water' | 'wood' | 'animal' | 'stone' | 'fiber';

export interface ResourceSite {
  id: string;
  kind: ResourceKind;
  /** Tangent-plane offset from the shared village anchor (metres). */
  tx: number;
  tz: number;
  /** Remaining yield (units). When 0 the site is depleted until regrowth. */
  yieldLeft: number;
  /** Max yield — restored by regrowth tick. */
  yieldMax: number;
  /** Wall-ms timestamp of last successful harvest, or 0 if untouched. */
  lastHarvestedAt: number;
  /** Wall-seconds between regrowth +1 ticks. */
  regrowSeconds: number;
}

import { VILLAGE_CENTRE } from '@/lib/brain/npc/villageSite';

const SEED_DEFAULT = 'swarm-shared-village/base-resources/v1';

function fnv1a(input: string): number {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function unitFrom(hash: number): number {
  return (hash >>> 0) / 0x100000000;
}

interface ClusterSpec {
  kind: ResourceKind;
  count: number;
  /** Inner / outer radius band, metres from the village circle: outside its homes. */
  rMin: number;
  rMax: number;
  yieldMax: number;
  regrowSeconds: number;
}

const CLUSTERS: ClusterSpec[] = [
  { kind: 'water',  count: 3, rMin: 42, rMax: 48, yieldMax: 12, regrowSeconds: 6 },
  { kind: 'wood',   count: 5, rMin: 42, rMax: 52, yieldMax: 6,  regrowSeconds: 25 },
  { kind: 'animal', count: 4, rMin: 43, rMax: 52, yieldMax: 3,  regrowSeconds: 40 },
  { kind: 'stone',  count: 5, rMin: 42, rMax: 52, yieldMax: 8,  regrowSeconds: 30 },
  { kind: 'fiber',  count: 8, rMin: 42, rMax: 52, yieldMax: 4,  regrowSeconds: 20 },
];

/**
 * The village stands on the shore, so its sites lie on the island side of
 * it: within this arc (radians) round the way inland (south-west).
 */
const INLAND_ANGLE = (5 * Math.PI) / 4;
const INLAND_ARC = (170 * Math.PI) / 180;

let _sites: ResourceSite[] | null = null;

/**
 * The village's springs, woods, game, rock and fiber, in a band just
 * outside its homes on the dry side: a pure function of the seed.
 */
export function listClusterSites(seed: string = SEED_DEFAULT): ResourceSite[] {
  const out: ResourceSite[] = [];
  for (const spec of CLUSTERS) {
    for (let i = 0; i < spec.count; i++) {
      const h1 = fnv1a(`${seed}:${spec.kind}:${i}:angle`);
      const h2 = fnv1a(`${seed}:${spec.kind}:${i}:radius`);
      const angle = INLAND_ANGLE + (unitFrom(h1) - 0.5) * INLAND_ARC;
      const radius = spec.rMin + unitFrom(h2) * (spec.rMax - spec.rMin);
      out.push({
        id: `${spec.kind}-${i}`,
        kind: spec.kind,
        tx: VILLAGE_CENTRE.tx + Math.cos(angle) * radius,
        tz: VILLAGE_CENTRE.tz + Math.sin(angle) * radius,
        yieldLeft: spec.yieldMax,
        yieldMax: spec.yieldMax,
        lastHarvestedAt: 0,
        regrowSeconds: spec.regrowSeconds,
      });
    }
  }
  return out;
}

/** Deterministic resource site list (cached), with each site's live yield. */
export function listResourceSites(seed: string = SEED_DEFAULT): ResourceSite[] {
  return (_sites ??= listClusterSites(seed));
}

/** Consume one unit from a site. Returns true iff yield was available. */
export function harvestSite(siteId: string, now = Date.now()): boolean {
  const sites = listResourceSites();
  const s = sites.find((x) => x.id === siteId);
  if (!s || s.yieldLeft <= 0) return false;
  s.yieldLeft -= 1;
  s.lastHarvestedAt = now;
  return true;
}

/**
 * Restore yield based on elapsed wall-time. Called by the NPC tick;
 * cheap, idempotent, runs over every site each call.
 */
export function tickRegrowth(now = Date.now()): void {
  if (!_sites) return;
  for (const s of _sites) {
    if (s.yieldLeft >= s.yieldMax) continue;
    const ref = s.lastHarvestedAt || now;
    const elapsed = (now - ref) / 1000;
    const gained = Math.floor(elapsed / s.regrowSeconds);
    if (gained <= 0) continue;
    s.yieldLeft = Math.min(s.yieldMax, s.yieldLeft + gained);
    s.lastHarvestedAt = ref + gained * s.regrowSeconds * 1000;
  }
}

/** Test seam. */
export function _resetResourceSitesForTest(): void {
  _sites = null;
}