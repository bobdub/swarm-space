/**
 * standingStructures — the placed houses, bars and jetties that stand in
 * the active universe, joined to the pure rules in `structureRules.ts`.
 *
 * Every view, deck, boat berth and placement check reads the same list, so
 * a bar or jetty that lost its 800 m to an older one (two players building
 * while apart) is missing everywhere at once.
 */
import type { Vec3 } from '@/lib/brain/earth';
import { getEarthLocalSiteFrame } from '@/lib/brain/earth';
import type { LandWorldId } from '@/lib/brain/worldGround';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { isPeerMuted } from '@/lib/brain/mutedPeersStore';
import { placementLocalDir } from '@/lib/world/placementController';
import { isPlacementSuppressed, listPlacements, type PlacementRecord } from '@/lib/world/worldPlacementsStore';
import { checkStructure, crowdedOut, type StructureVerdict } from '@/lib/world/structureRules';
import { normalToSite, siteToNormal, structureFrame } from '@/lib/world/structureFrame';
import { buildingShape, isStructure } from '@/lib/world/structureShape';

type Located = PlacementRecord & { localNormal: Vec3 };

let cachedFor: PlacementRecord[] | null = null;
let cachedLost: ReadonlySet<string> = new Set();

function located(records: readonly PlacementRecord[]): Located[] {
  return records
    .filter((r) => isStructure(r.prefabId))
    .map((r) => ({ ...r, localNormal: placementLocalDir(r) }));
}

/** Ids of the bars and jetties in `records` that stand too close to an older one. */
export function crowdedPlacements(records: PlacementRecord[] = listPlacements()): ReadonlySet<string> {
  if (cachedFor !== records) {
    cachedLost = crowdedOut(located(records));
    cachedFor = records;
  }
  return cachedLost;
}

/** Placed structures that stand. `visibleOnly` leaves out what this device hides. */
export function standingStructures(opts: { visibleOnly?: boolean } = {}): Located[] {
  const records = listPlacements();
  const lost = crowdedPlacements(records);
  return located(records).filter((r) => !lost.has(r.placementId)
    && !(opts.visibleOnly && (isPeerMuted(r.actorId) || isPlacementSuppressed(r))));
}

/** Would this building stand over a tree bees live in? */
function coversHive(q: { prefabId: string; dir: Vec3; yaw: number; world?: LandWorldId }): boolean {
  if (q.world && q.world !== 'earth') return false;
  const s = buildingShape(q.prefabId);
  if (!s) return false;
  const frame = structureFrame(q.dir, q.yaw);
  return getBuilderBlockEngine().listBlocks((b) => b.kind === 'hive').some((hive) => {
    const meta = hive.meta as { trunkRight?: number; trunkForward?: number } | undefined;
    const tree = siteToNormal(getEarthLocalSiteFrame(hive.anchorPeerId), hive.rightOffset + (meta?.trunkRight ?? 0), hive.forwardOffset + (meta?.trunkForward ?? 0));
    const at = normalToSite(frame, tree);
    return !!at && Math.abs(at.r) < s.halfW + 2 && Math.abs(at.f) < s.halfD + 2;
  });
}

/** The placement rules against everything that stands now. */
export function checkStructureHere(q: {
  prefabId: string; dir: Vec3; yaw: number; actorId: string; ignoreId?: string; world?: LandWorldId;
}): StructureVerdict {
  if (!isStructure(q.prefabId)) return checkStructure({ ...q, others: [] });
  if (coversHive(q)) return { ok: false, reason: "The bees' tree stands here. Build a little way off." };
  return checkStructure({ ...q, others: standingStructures() });
}
