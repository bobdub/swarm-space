/**
 * pondShoal — puts the pond's living fish (`evolution/pondFishLife.ts`) into
 * the world as blocks, so everything that needs a fish uses the same one.
 *
 * Who is in the pond follows from the shared clock and the shared
 * `fish-caught` events, so every peer agrees. Safe to call as often as you
 * like.
 */
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { D_PHENO } from '@/lib/brain/evolution/model';
import { hash32, u01 } from '@/lib/brain/evolution/operators';
import {
  ADULT_SPAWNS, POND_GENESIS_S, PondLife, SPAWN_SECONDS, presentFish, spawnAt, type PondFish,
} from '@/lib/brain/evolution/pondFishLife';
import { networkNow } from '@/lib/time/networkClock';
import { listNatureEvents, recordNatureEvent } from '@/lib/world/natureEventsStore';
import { NATURE_CATALOG } from './natureCatalog';
import { POND_CENTRE, POND_RADIUS } from './pond';
import { getPondCarve, pondDepthAt, pondNormal } from './pondCarve';

const BIOME_TAG = 'nature.biome.v1';
const BODY_PREFIX = 'fish:pond-';
/** Spawnings replayed per call while catching up (about 10 ms of work). */
const CATCH_UP_SPAWNS = 1000;

const life = new PondLife();
let shoal: PondFish[] = [];

export const fishBlockId = (id: number): string => `pond-${(id >>> 0).toString(16).padStart(8, '0')}`;

/** Fish id of a block body id, or undefined when it is not one of the pond's. */
export function fishIdOf(bodyId: string): number | undefined {
  if (!bodyId.startsWith(BODY_PREFIX)) return undefined;
  const id = parseInt(bodyId.slice(BODY_PREFIX.length), 16);
  return Number.isFinite(id) ? id : undefined;
}

/** Home spot of a fish in the village frame. */
export function fishHome(id: number): { x: number; z: number } {
  const a = u01(hash32(id, 0xa1)) * Math.PI * 2;
  const r = u01(hash32(id, 0xa2)) * (POND_RADIUS - 0.6);
  return { x: POND_CENTRE.right + Math.cos(a) * r, z: POND_CENTRE.forward + Math.sin(a) * r };
}

/** The shoal as last synced, and the history behind it. */
export const getShoal = (): { fish: readonly PondFish[]; life: PondLife } => ({ fish: shoal, life });

/** First catch of each fish, in pose seconds. */
function catches(anchorPeerId: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const e of listNatureEvents(anchorPeerId)) {
    if (e.kind !== 'fish-caught') continue;
    const id = fishIdOf(e.blockId);
    if (id !== undefined && !out.has(id)) out.set(id, (e.at - EARTH_EPOCH_MS) / 1000);
  }
  return out;
}

/** Bring the fish blocks in line. False while the pond's history is still being replayed. */
export function syncPondFish(anchorPeerId: string, now = networkNow()): boolean {
  if (!life.advanceTo(spawnAt((now - EARTH_EPOCH_MS) / 1000), CATCH_UP_SPAWNS)) return false;
  shoal = presentFish(life, catches(anchorPeerId));
  const engine = getBuilderBlockEngine();
  const want = new Set(shoal.map((f) => `fish:${fishBlockId(f.id)}`));
  for (const b of engine.listBlocks((x) => x.kind === 'fish' && x.anchorPeerId === anchorPeerId)) {
    if (b.bodyId.startsWith(BODY_PREFIX) && !want.has(b.bodyId)) engine.removeBlock(b.bodyId);
  }
  for (const f of shoal) {
    const id = fishBlockId(f.id);
    const meta = {
      biome: BIOME_TAG,
      species: 'fish',
      sex: f.sex,
      bornAtS: POND_GENESIS_S + f.born * SPAWN_SECONDS,
      growS: ADULT_SPAWNS * SPAWN_SECONDS,
      bodyMass: f.derived[D_PHENO + 5],
    };
    const old = engine.getBlock(`fish:${id}`);
    if (old) {
      // Hearing of an earlier catch late moves when its replacement was born, and to whom.
      if (old.meta.bornAtS !== meta.bornAtS || old.meta.bodyMass !== meta.bodyMass) engine.upgradeBlock(old.bodyId, { meta });
      continue;
    }
    const { x, z } = fishHome(f.id);
    engine.placeBlock({
      id,
      kind: 'fish',
      anchorPeerId,
      rightOffset: x,
      forwardOffset: z,
      upOffset: pondDepthAt(pondNormal(getPondCarve(), x - POND_CENTRE.right, z - POND_CENTRE.forward)) * 0.5,
      mass: NATURE_CATALOG.fish.mass,
      basin: NATURE_CATALOG.fish.basin,
      meta,
    });
  }
  return true;
}

/**
 * Tell everyone this fish was caught. For the fishing rod to come: nothing
 * catches pond fish yet, and a fry (`fishGrowth` below 1) should get away. Does nothing for a block that is not one of the pond's.
 */
export function recordFishCaught(bodyId: string, anchorPeerId: string): void {
  if (fishIdOf(bodyId) !== undefined) recordNatureEvent('fish-caught', bodyId, anchorPeerId, 0, 0, networkNow());
}
