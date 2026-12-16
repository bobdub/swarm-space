/**
 * villageHomeBlocks — keeps one builder block per villager home in step
 * with the shared clock (`villageHomes.ts`).
 *
 * Homes go through `BuilderBlockEngine` like every other world object, so
 * the renderer only reads blocks. A home appears once building starts,
 * its `meta.progress` (rounded, so a block isn't re-stamped every beat)
 * drives the three stages in the renderer, `meta.occupied` lights the
 * hearth while its owner sleeps inside, and it is taken down when the
 * villager dies or leaves the roster.
 */
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import type { Npc } from './npcTypes';
import { homeProgress, hutPlacement } from './villageHomes';
import { craftStations } from './villageCraftYard';

export const HOME_BLOCK_KIND = 'npc-home';
/** The craft yard's stations (`villageCraftYard.ts`). */
export const STATION_BLOCK_KIND = 'npc-station';
let _yardAnchor: string | null = null;

/** Progress steps the block is stamped at (1 % each). */
const PROGRESS_STEPS = 100;

/** npc id → anchor of a home block this module placed. */
const _placed = new Map<string, string>();

/** Body id the renderer subscribes to for `npcId`'s home. */
export function homeBodyId(npcId: string): string {
  return `${HOME_BLOCK_KIND}:${homeBlockId(npcId)}`;
}

/** Bare block id of `npcId`'s home (distinct from its body slot ids). */
function homeBlockId(npcId: string): string {
  return `${npcId}:home`;
}

/** Place, update or remove every villager's home block for epoch `seconds`. */
export function syncVillageHomes(roster: readonly Npc[], seconds: number): void {
  const engine = getBuilderBlockEngine();
  const alive = new Set<string>();
  for (const npc of roster) {
    const progress = Math.round(homeProgress(npc.name, seconds) * PROGRESS_STEPS) / PROGRESS_STEPS;
    if (progress <= 0) continue;
    alive.add(npc.id);
    const occupied = npc.indoors === true;
    const prevAnchor = _placed.get(npc.id);
    const current = engine.getBlock(homeBodyId(npc.id));
    if (current && prevAnchor === npc.anchorPeerId) {
      if (current.meta.progress === progress && current.meta.occupied === occupied) continue;
      engine.upgradeBlock(homeBodyId(npc.id), { meta: { ...current.meta, progress, occupied } });
      continue;
    }
    if (current) engine.removeBlock(homeBodyId(npc.id));
    const spot = hutPlacement(npc.name);
    engine.placeBlock({
      id: homeBlockId(npc.id),
      kind: HOME_BLOCK_KIND,
      anchorPeerId: npc.anchorPeerId,
      rightOffset: spot.tx,
      forwardOffset: spot.tz,
      upOffset: 0,
      yaw: spot.yaw,
      mass: 40,
      basin: 0.6,
      meta: { npcId: npc.id, npcName: npc.name, progress, occupied },
    });
    _placed.set(npc.id, npc.anchorPeerId);
  }
  for (const npcId of [..._placed.keys()]) {
    if (alive.has(npcId)) continue;
    engine.removeBlock(homeBodyId(npcId));
    _placed.delete(npcId);
  }
}

/** Place the craft yard's stations on `anchorPeerId`, once (again only if the anchor moves). */
export function syncCraftYard(anchorPeerId: string): void {
  if (_yardAnchor === anchorPeerId) return;
  const engine = getBuilderBlockEngine();
  for (const st of craftStations()) {
    if (_yardAnchor !== null) engine.removeBlock(`${STATION_BLOCK_KIND}:${st.id}`);
    engine.placeBlock({
      id: st.id,
      kind: STATION_BLOCK_KIND,
      anchorPeerId,
      rightOffset: st.tx,
      forwardOffset: st.tz,
      upOffset: 0,
      yaw: st.yaw,
      mass: 40,
      basin: 0.6,
      meta: { stationId: st.id, label: st.label },
    });
  }
  _yardAnchor = anchorPeerId;
}

/** Ids of the homes currently placed (renderer + tests). */
export function placedHomeIds(): string[] {
  return [..._placed.keys()];
}

/** Test seam. */
export function _resetVillageHomesForTest(): void {
  _placed.clear();
  _yardAnchor = null;
}
