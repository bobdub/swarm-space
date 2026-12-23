/**
 * Deterministic starter biome — Phase 2.
 *
 * `seedDefaultBiome(anchorPeerId)` places the static nature pieces via
 * `builderBlockEngine.placeBlock`. Same anchor → identical layout
 * (golden-angle scatter, hashed by anchor). No behavior, no motion.
 *
 * Biome composition:
 *   - 1 pond: its bed and water are ground (`pondCarve.ts`); 12 water
 *     blocks at its surface are what a bucket scoops
 *   - 18 flowers
 *   - 30 grass blades
 *   - 10 tree seeds (rendered as mature trees in Phase 2)
 *   - 10 fish (7 ♀ + 3 ♂) swimming in the pond (`pondFish.ts`)
 *   - 1 hive hanging from a branch of the tree nearest the meadow's
 *     north-east corner, + 1 queen + 8 worker bees that forage the flowers
 *   - 8 granite boulders (gatherable stone), kept off the pond and hive
 */
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { buildGrowthLayout, registerGrowthLayout } from '@/lib/brain/nature/natureGrowth';
import { NATURE_CATALOG } from './natureCatalog';
import { homeHutSpots } from '@/lib/brain/npc/villageHomeSlots';
import { workshopSite } from '@/lib/brain/npc/villageCraftYard';
import { defaultBiomeLayout, type PlaceArgs } from './biomeLayout';
import { getPondCarve, pondDepthAt, pondNormal } from './pondCarve';
import { POND_CENTRE } from './pond';

export { biomeTreeSpots, defaultBiomeLayout, STONE_COUNT, WORKER_BEES, type BiomeLayout, type PlaceArgs } from './biomeLayout';

/** Sentinel meta tag so we can tell biome-placed blocks apart from one-offs. */
const BIOME_TAG = 'nature.biome.v1';

/**
 * Height over the bed (m) that puts a pond piece in the water: the scoops
 * of water at its surface, the fish at home halfway down.
 */
function pondUpOffset({ kind, rightOffset, forwardOffset }: PlaceArgs): number {
  if (kind !== 'water' && kind !== 'fish') return 0;
  const n = pondNormal(getPondCarve(), rightOffset - POND_CENTRE.right, forwardOffset - POND_CENTRE.forward);
  return pondDepthAt(n) * (kind === 'water' ? 1 : 0.5);
}

function placeBlock(args: PlaceArgs) {
  const { anchorPeerId, kind, id, rightOffset, forwardOffset, meta } = args;
  const spec = NATURE_CATALOG[kind];
  return getBuilderBlockEngine().placeBlock({
    id,
    kind,
    anchorPeerId,
    rightOffset,
    forwardOffset,
    upOffset: pondUpOffset(args),
    mass: spec.mass,
    basin: spec.basin,
    meta: { ...(meta ?? {}), biome: BIOME_TAG, species: kind },
  });
}

export interface SeededBiome {
  anchorPeerId: string;
  blockIds: string[];
}

/**
 * Place the default biome. Idempotent — re-calling with the same anchor
 * is a no-op because BuilderBlockEngine.placeBlock returns the existing
 * handle when the body id is already registered.
 */
export function seedDefaultBiome(anchorPeerId: string): SeededBiome {
  const { places, ids, trees, flowerSpots, stoneSpots, hostId, pond } = defaultBiomeLayout(anchorPeerId);
  for (const args of places) placeBlock(args);

  // ── Growth: seed spots around the starter trees and flowers, where new
  // trees and flowers come and go on the shared clock (see natureGrowth).
  // Kept off the pond, the boulders and the village centre. ──
  registerGrowthLayout(anchorPeerId, {
    ...buildGrowthLayout(
      anchorPeerId,
      trees,
      flowerSpots,
      [
        { c: { x: pond.x, z: pond.z }, r: pond.r + 1.5 },
        { c: { x: 0, z: 0 }, r: 8 },
        ...stoneSpots.map((c) => ({ c, r: 1.8 })),
        // Villager home plots (huts stand there once built).
        ...homeHutSpots().map((c) => ({ c, r: 4.2 })),
        // The shared workshop.
        { c: { x: workshopSite().tx, z: workshopSite().tz }, r: 6 },
      ],
    ),
    starters: trees.map((t) => ({ id: `tree:${t.id}`, x: t.x, z: t.z })),
    hiveHost: `tree:${hostId}`,
  });

  return { anchorPeerId, blockIds: ids };
}

/** How far out along its branch the hive hangs from the trunk (m). */
export { HIVE_REACH } from '@/lib/brain/nature/hiveRehome';
