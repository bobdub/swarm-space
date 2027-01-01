/**
 * baseResources — the places on Earth the villagers work at, and what is left
 * to take at each.
 *
 * Every one is something that is really there to see: water's edges and trees
 * (`npc/villageFeatures.ts`), and the wild boulders and grass tufts
 * (`nature/wildLand.ts`), the same on every device and every Performance pick.
 * Each has a `tx, tz` on the village frame that any caller can resolve to a
 * live world position. Game is not here: the villagers hunt real hens
 * (`npc/huntingGrounds.ts`). Nor are clay and dirt, which are dug beside each
 * villager's own home (`npc/villageSchedule.ts`).
 *
 * Yields are kept per device and never decide where anybody stands.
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

import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { wildPatch, wildPatchesNear, WILD_PATCH_RADIUS_M } from '@/lib/brain/nature/wildLand';
import { VILLAGE_CENTRE, fromVillageCentre } from '@/lib/brain/npc/villageSite';
import { villageFeatures } from '@/lib/brain/npc/villageFeatures';
import { normalToTangent, tangentDirection } from './landGrid';

/** Yield of a water's edge and of a tree before it needs to recover. */
const WATER_SITE = { yieldMax: 12, regrowSeconds: 6 };
const WOOD_SITE = { yieldMax: 6, regrowSeconds: 25 };
/** Crafting yield of a wild boulder / grass tuft before it needs to regrow. */
const STONE_SITE = { yieldMax: 8, regrowSeconds: 30 };
const FIBER_SITE = { yieldMax: 4, regrowSeconds: 20 };
/** Crafters use the wild boulders and grass within this far of the village circle (m). */
const CRAFT_REACH_M = 70;

/**
 * The boulders (stone) and grass tufts (fiber) that grow wild round the
 * village (`wildLand.ts`): the same on every device.
 */
function listCraftSites(): ResourceSite[] {
  const out: ResourceSite[] = [];
  const centre = tangentDirection(VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz);
  for (const i of wildPatchesNear(centre, CRAFT_REACH_M + WILD_PATCH_RADIUS_M)) {
    const patch = wildPatch(i);
    for (const piece of patch?.pieces ?? []) {
      if (piece.kind !== 'stone' && piece.kind !== 'grass') continue;
      const { normal: n, right: r, forward: f } = patch!;
      const at = (k: 0 | 1 | 2) => n[k] * EARTH_RADIUS + r[k] * piece.x + f[k] * piece.z;
      const p: Vec3 = [at(0), at(1), at(2)];
      const l = Math.hypot(p[0], p[1], p[2]);
      const { tx, tz } = normalToTangent([p[0] / l, p[1] / l, p[2] / l]);
      if (fromVillageCentre(tx, tz) > CRAFT_REACH_M) continue;
      const stone = piece.kind === 'stone';
      const spec = stone ? STONE_SITE : FIBER_SITE;
      out.push({ id: piece.id, kind: stone ? 'stone' : 'fiber', tx, tz, yieldLeft: spec.yieldMax, lastHarvestedAt: 0, ...spec });
    }
  }
  return out;
}

let _sites: ResourceSite[] | null = null;

/** Every place the villagers work at (cached), with its live yield. */
export function listWorkSites(): ResourceSite[] {
  return (_sites ??= [
    ...listCraftSites(),
    ...villageFeatures().map(({ id, kind, tx, tz }): ResourceSite => {
      const spec = kind === 'wood' ? WOOD_SITE : WATER_SITE;
      return { id, kind: kind === 'wood' ? 'wood' : 'water', tx, tz, yieldLeft: spec.yieldMax, lastHarvestedAt: 0, ...spec };
    }),
  ]);
}

/** Consume one unit from a site. Returns true iff yield was available. */
export function harvestSite(siteId: string, now = Date.now()): boolean {
  const s = listWorkSites().find((x) => x.id === siteId);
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
  for (const s of _sites ?? []) {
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
