/**
 * saltScoops — the shallow marks a salt scoop leaves in beach sand. The
 * next high tide on the shared clock washes each one away. Local to this
 * device and never saved.
 */
import { getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { tideAt } from '@/lib/brain/sea/seaSurface';

export const SCOOP_RADIUS_M = 0.35;
export const SCOOP_DEPTH_M = 0.15;
const MAX_SCOOPS = 24;
/** Sampling step and longest wait (shared-clock s) when looking for high water. */
const STEP_S = 60;
const MAX_WAIT_S = 30_000;

export interface SaltScoop {
  id: number;
  normal: Vec3;
  /** Shared-clock time of the high water that smooths it over (s). */
  until: number;
}

let scoops: SaltScoop[] = [];
let nextId = 1;

/** Shared-clock time of the first high water at a spot after `from`. */
export function nextHighWater(normal: Vec3, from: number): number {
  let prev = tideAt(normal, from);
  let rising = false;
  for (let t = from + STEP_S; t <= from + MAX_WAIT_S; t += STEP_S) {
    const now = tideAt(normal, t);
    if (rising && now <= prev) return t - STEP_S;
    rising = now > prev;
    prev = now;
  }
  return from + MAX_WAIT_S;
}

export function addSaltScoop(normal: Vec3, now: number = getEarthPoseTime()): SaltScoop {
  const scoop: SaltScoop = { id: nextId++, normal, until: nextHighWater(normal, now) };
  scoops = [...scoops, scoop].slice(-MAX_SCOOPS);
  return scoop;
}

/** The marks still in the sand. */
export function listSaltScoops(now: number = getEarthPoseTime()): SaltScoop[] {
  if (scoops.some((s) => s.until <= now)) scoops = scoops.filter((s) => s.until > now);
  return scoops;
}

export function _resetSaltScoopsForTest(): void {
  scoops = [];
}
