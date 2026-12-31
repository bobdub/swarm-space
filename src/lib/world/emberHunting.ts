/**
 * emberHunting — a knife swung near a cow, a wolf, a frog or a toad of
 * Ember's Brew catches it, by the rules of the land's hens (`henHunting.ts`).
 * It is gone for everyone, a young one is born in its place, and the Food
 * goes to the hunter.
 */
import { networkNow } from '@/lib/time/networkClock';
import { EARTH_RADIUS, getEarthPose, getEarthPoseTime, quatRotate, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { ANIMAL_BACK_MS, ANIMAL_BIRTH_MS, ANIMAL_EVENT_ANCHOR, EMBER_ANIMAL_KINDS, nearestEmberAnimal } from '@/lib/brain/emberIsle/emberAnimals';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { recordNatureEvent } from '@/lib/world/natureEventsStore';
import { recordPlayerHarvest } from '@/lib/world/playerHarvest';
import { swingSuccess } from '@/lib/world/swingFeedback';
import { emitImpactFx, emitSwingFx } from '@/lib/world/swingFxBus';

/** How close a knife has to get (m). A cow is long. */
export const ANIMAL_REACH_M = 2.2;

export function tryCatchEmberAnimal(toolPrefabId: string, selfId?: string, now = networkNow()): boolean {
  if (!selfId || !toolPrefabId.startsWith('tool_knife')) return false;
  const body = getBrainPhysics().getBody(selfId);
  if (!body) return false;
  const pose = getEarthPose(), selfN = worldPosToLocalNormal(body.pos, pose);
  const up = Math.hypot(...body.pos.map((v, i) => v - pose.center[i])) - EARTH_RADIUS - groundElevationAt(selfN);
  if (up > 2.5) return false;
  const found = nearestEmberAnimal(selfN, ANIMAL_REACH_M, getEarthPoseTime(), now);
  if (!found) return false;
  const kind = EMBER_ANIMAL_KINDS[found.animal.kind];
  recordNatureEvent('hen-caught', found.animal.id, ANIMAL_EVENT_ANCHOR, 0, 0, now);
  recordPlayerHarvest('food', kind.food);

  const { normal, elevation } = found.pose, r = EARTH_RADIUS + elevation + 0.4;
  const point = quatRotate(pose.spinQuat, normal.map((v) => v * r) as Vec3).map((v, i) => v + pose.center[i]) as Vec3;
  const out = quatRotate(pose.spinQuat, normal), prefab = getPrefab(toolPrefabId);
  emitSwingFx({ variant: 'swing', point, up: out, color: prefab?.color ?? '#b8b2a7', radius: 1.1, intensity: 0.4 });
  emitImpactFx({ point, up: out, color: '#f4efe4', radius: 0.9, intensity: 0.4, label: 'caught', success: true, material: 'flora' });
  swingSuccess(toolPrefabId, prefab?.label ?? 'Stone Knife',
    `Caught a ${kind.name} · +${kind.food} Food. A ${kind.young} is born here in ${ANIMAL_BIRTH_MS / 60_000} minutes and grown in about ${ANIMAL_BACK_MS / 60_000}.`);
  return true;
}
