/**
 * villageHomes — each villager's home, from the shared clock alone.
 *
 * A villager builds its home in craft steps at the workshop and build
 * steps at home (`buildSteps` in `villageSchedule.ts`): a founder over
 * its first BUILD_EVENINGS evenings, a villager born here straight
 * through from its birth hour, before it first sleeps. How far the home
 * has got is the time spent in those build steps so far, so it is a
 * pure function of (name, epoch seconds): every device shows the same
 * huts at the same stage without a byte on the wire. The materials the
 * villager crafts and spends live in its per-device stores and never
 * gate the home, or devices would disagree.
 *
 *   stage 1  stone footing and wood frame   (stone, planks)
 *   stage 2  clay and dirt brick walls      (bricks)
 *   stage 3  fiber thatch roof              (thatch)
 *
 * The hut stands just outside the villager's home spot, door facing the
 * village centre, so the villager eats at its door and, once it is
 * finished, sleeps inside.
 */
import {
  BUILD_EVENINGS,
  buildSteps,
  homeSpot,
  villagerClock,
} from './villageSchedule';
import type { InventoryKind } from './npcChemistry';
import { HUT_SETBACK_M } from './villageHomeShape';

export { HUT_SETBACK_M };

/** 0 → 1 build progress of the villager's home at epoch `seconds`. */
export function homeProgress(name: string, seconds: number): number {
  const { day, hour } = villagerClock(name, seconds);
  const now = day * 24 + hour;
  let built = 0;
  let total = 0;
  for (const s of buildSteps(name)) {
    if (s.drive !== 'build') continue;
    total += s.to - s.from;
    built += Math.min(s.to - s.from, Math.max(0, now - s.from));
  }
  return Math.min(1, built / total);
}

/** True once the home is finished. */
export function homeFinished(name: string, seconds: number): boolean {
  return homeProgress(name, seconds) >= 1;
}

/** Stage being built (0: footing and frame, 1: walls, 2: roof) for a progress. */
export function buildStage(progress: number): number {
  return Math.min(BUILD_EVENINGS - 1, Math.floor(progress * BUILD_EVENINGS));
}

/** Materials each stage spends, first choice first. */
const STAGE_MATERIALS: readonly (readonly InventoryKind[])[] = [
  ['stone', 'planks', 'rock', 'wood'],
  ['bricks', 'clay', 'dirt'],
  ['thatch', 'fiber'],
];

/** What a piece of building work on a home at `progress` spends. */
export function stageMaterials(progress: number): readonly InventoryKind[] {
  return STAGE_MATERIALS[buildStage(progress)];
}

export interface HutPlacement {
  /** Tangent-plane centre of the hut (m from the village anchor). */
  tx: number;
  tz: number;
  /** Yaw (radians about local up) that turns the hut's door (+z) to the village centre. */
  yaw: number;
}

/** Where the villager's hut stands: just behind its home spot, door to the centre. */
export function hutPlacement(name: string): HutPlacement {
  const h = homeSpot(name);
  const r = Math.hypot(h.tx, h.tz) || 1;
  const ux = h.tx / r;
  const uz = h.tz / r;
  // Door faces -u (towards the centre). Local +z maps to (sin yaw, cos yaw)
  // in (right, forward), so yaw = atan2(-ux, -uz).
  return { tx: h.tx + ux * HUT_SETBACK_M, tz: h.tz + uz * HUT_SETBACK_M, yaw: Math.atan2(-ux, -uz) };
}
