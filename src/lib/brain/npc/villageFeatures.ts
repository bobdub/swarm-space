/**
 * villageFeatures — the real water and trees the villagers work at, on every
 * Performance pick.
 *
 * Every place is something a player can walk up to: the low-water line of the
 * sea, where they fish, the edge of the pond, where they drink (the sea is
 * salt, and the pond's fish are counted one by one), and the trunks of wild
 * trees (`wildLand.ts`). They are read from the baked terrain and the wild
 * patches every peer shares, so each device lists the same places in the same
 * order.
 *
 * The search for shore and trees starts within `VILLAGE_RANGE_M` of the circle
 * and widens only while it has found nothing. There is one pond, wherever it is.
 */
import { POND_CENTRE, POND_RIM_M } from '@/lib/brain/nature/pond';
import { WILD_PATCH_RADIUS_M, wildPatch, wildPatchesNear, wildPieceNormal } from '@/lib/brain/nature/wildLand';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { TIDE_MIN_M } from '@/lib/brain/sea/seaSurface';
import { normalToTangent, tangentDirection } from '@/lib/world/landGrid';
import { onHomeIsland, villageNormal } from './homeIsland';
import { isClear, type PathPoint } from './villagePaths';
import { VILLAGE_CENTRE, VILLAGE_HALF_M, VILLAGE_RANGE_M, fromVillageCentre } from './villageSite';

export interface VillageFeature {
  id: string;
  kind: 'sea' | 'pond' | 'wood';
  /** The thing itself: water just off the edge, or the middle of a trunk (m on the village frame). */
  tx: number;
  tz: number;
  /** Unit direction from the thing to where a villager stands. Trees are worked from any side. */
  side?: { x: number; z: number };
}

/** The shore is looked for along rays this far apart (degrees). */
const RAY_DEG = 5;
const RAY_STEP_M = 0.5;
/** Places round the pond's edge: room for a whole village at sunrise. */
const POND_PLACES = 24;
/** How far off the edge a water place lies (m): within a villager's reach. */
const OFF_EDGE_M = 0.9;
/** They stand this far outside the pond's rim (m), so no walk from there starts inside it. */
const POND_CLEAR_M = 0.1;
/** How much farther each new search looks, and where it gives up (m). */
const WIDEN = 1.5;
const FARTHEST_M = 600;

/** Where a ray out of the village first meets water that no low tide uncovers. */
function shoreOn(deg: number, reach: number): VillageFeature | null {
  const a = (deg * Math.PI) / 180;
  const x = Math.cos(a);
  const z = Math.sin(a);
  for (let r = VILLAGE_HALF_M; r + OFF_EDGE_M <= reach; r += RAY_STEP_M) {
    const at = { tx: VILLAGE_CENTRE.tx + x * r, tz: VILLAGE_CENTRE.tz + z * r };
    if (groundElevationAt(villageNormal(at.tx, at.tz)) > TIDE_MIN_M) continue;
    if (!isClear(at)) return null;
    return { id: `shore-${deg}`, kind: 'sea', tx: at.tx + x * OFF_EDGE_M, tz: at.tz + z * OFF_EDGE_M, side: { x: -x, z: -z } };
  }
  return null;
}

function shoreWithin(reach: number): VillageFeature[] {
  const out: VillageFeature[] = [];
  for (let deg = 0; deg < 360; deg += RAY_DEG) {
    const shore = shoreOn(deg, reach);
    if (shore) out.push(shore);
  }
  return out;
}

function pondPlaces(): VillageFeature[] {
  const out: VillageFeature[] = [];
  for (let i = 0; i < POND_PLACES; i++) {
    const a = (i / POND_PLACES) * Math.PI * 2;
    const side = { x: Math.cos(a), z: Math.sin(a) };
    const r = POND_RIM_M + POND_CLEAR_M - OFF_EDGE_M;
    out.push({ id: `pond-${i}`, kind: 'pond', tx: POND_CENTRE.right + side.x * r, tz: POND_CENTRE.forward + side.z * r, side });
  }
  return out;
}

function treesWithin(reach: number): VillageFeature[] {
  const out: VillageFeature[] = [];
  const centre = tangentDirection(VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz);
  for (const i of wildPatchesNear(centre, reach + WILD_PATCH_RADIUS_M)) {
    const patch = wildPatch(i);
    for (const piece of patch?.pieces ?? []) {
      if (piece.kind !== 'tree') continue;
      const { tx, tz } = normalToTangent(wildPieceNormal(patch!, piece));
      if (fromVillageCentre(tx, tz) > reach || !isClear({ tx, tz }) || !onHomeIsland(tx, tz)) continue;
      out.push({ id: piece.id, kind: 'wood', tx, tz });
    }
  }
  return out;
}

function widening(find: (reach: number) => VillageFeature[]): VillageFeature[] {
  for (let reach = VILLAGE_RANGE_M; reach <= FARTHEST_M; reach *= WIDEN) {
    const found = find(reach);
    if (found.length > 0) return found;
  }
  return [];
}

let _features: VillageFeature[] | null = null;

/** Every real water edge and tree the villagers can walk to. */
export function villageFeatures(): readonly VillageFeature[] {
  return (_features ??= [...widening(shoreWithin), ...pondPlaces(), ...widening(treesWithin)]);
}

/** Metres from the trunk a villager stands to cut it. */
const TREE_REACH_M = 0.9;
/** How far along the water's edge the standing spots spread to either side (m). */
const EDGE_SPREAD_M = 0.7;

/** Where a villager stands at a feature. `pick` in [0, 1) is its own place there. */
export function featureStand(f: VillageFeature, pick: number): PathPoint {
  if (!f.side) {
    const a = pick * Math.PI * 2;
    return { tx: f.tx + Math.cos(a) * TREE_REACH_M, tz: f.tz + Math.sin(a) * TREE_REACH_M };
  }
  const along = (pick * 2 - 1) * EDGE_SPREAD_M;
  return { tx: f.tx + f.side.x * OFF_EDGE_M - f.side.z * along, tz: f.tz + f.side.z * OFF_EDGE_M + f.side.x * along };
}

/** The `count` features of `kind` nearest to `from` (all of them if left out), nearest first. */
export function nearestFeatures(kind: VillageFeature['kind'], from: { tx: number; tz: number }, count = Infinity): VillageFeature[] {
  const far = (f: VillageFeature) => Math.hypot(f.tx - from.tx, f.tz - from.tz);
  return villageFeatures()
    .filter((f) => f.kind === kind)
    .sort((a, b) => far(a) - far(b) || (a.id < b.id ? -1 : 1))
    .slice(0, count);
}

/** Test seam. */
export function _resetVillageFeaturesForTest(): void {
  _features = null;
}
