/**
 * handRod — the Fishing Rod carried in the hand (`tool_fishing_rod`).
 *
 * Face any water within reach, the sea or the village pond, and cast: the
 * float lands there and the ordinary fishing engine (`fishing.ts`) runs the
 * wait, the bite and the fight, exactly as at a boat's rod holder. Only
 * one line is ever out, so taking a station on a boat winds this one in,
 * and so does walking off or putting the rod away.
 */
import {
  BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, getEarthLocalSiteFrame, getEarthPose, getEarthPoseTime,
  quatRotate, worldPosToLocalNormal, type Vec3,
} from '../earth';
import { FISHING_ROD_ID } from '../prefabHouseCatalog';
import { getBrainPhysics } from '../uqrcPhysics';
import { SWIM_FEET_DEPTH, groundElevationAt } from '../groundHeight';
import { POND_CENTRE, POND_RADIUS } from '../nature/pond';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { getCrewRole } from './crew';
import { castOrReel, getFishing, stopFishing, updateFishing } from './fishing';
import { schoolNear } from './seaLife';
import { hookableShark, sharkStillHookable } from './sharks';
import { travel } from './dockSite';

/** The float lands at most this far ahead (m). */
export const CAST_REACH_M = 8;
/** Water shallower than this (m) holds no float. Beaches slope gently, so
 *  a line cast from the water's edge lies in little more. */
export const MIN_CAST_DEPTH_M = 0.1;
/** Walk this far from where you cast (m) and the line comes in. */
export const LINE_SLACK_M = 1.5;
/** Water depth the village pond counts as. */
export const POND_DEPTH_M = 1.5;
/** Feet this far below the sea's surface (m) are swimming, not wading. */
const SWIM_M = SWIM_FEET_DEPTH - 0.1;

export interface CastSpot {
  /** Earth-local unit normal under the float. */
  n: Vec3;
  depth: number;
  pond: boolean;
}

export function isFishingRod(prefabId: string | null | undefined): boolean {
  return prefabId === FISHING_ROD_ID;
}

/** Metres from the middle of the village pond. */
function pondDistance(n: Vec3): number {
  const g = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const up = n[0] * g.normal[0] + n[1] * g.normal[1] + n[2] * g.normal[2];
  if (up < 0.9) return Infinity;
  const k = EARTH_RADIUS / up;
  const r = (n[0] * g.right[0] + n[1] * g.right[1] + n[2] * g.right[2]) * k;
  const f = (n[0] * g.forward[0] + n[1] * g.forward[1] + n[2] * g.forward[2]) * k;
  return Math.hypot(r - POND_CENTRE.right, f - POND_CENTRE.forward);
}

/** Water at a spot: how deep, and whether it is the pond's. Null on dry land. */
export function waterAt(n: Vec3): { depth: number; pond: boolean } | null {
  if (pondDistance(n) < POND_RADIUS - 0.4) return { depth: POND_DEPTH_M, pond: true };
  const depth = -groundElevationAt(n);
  return depth >= MIN_CAST_DEPTH_M ? { depth, pond: false } : null;
}

/**
 * Where a cast from `from` along `dir` (Earth-local) lands: as far
 * out over the first water that way as the reach allows. Null when there is
 * none.
 */
export function findCastSpot(from: Vec3, dir: Vec3): CastSpot | null {
  const along = dir[0] * from[0] + dir[1] * from[1] + dir[2] * from[2];
  const t: Vec3 = [dir[0] - from[0] * along, dir[1] - from[1] * along, dir[2] - from[2] * along];
  const l = Math.hypot(t[0], t[1], t[2]);
  if (!(l > 1e-6)) return null;
  const unit: Vec3 = [t[0] / l, t[1] / l, t[2] / l];
  let best: CastSpot | null = null;
  for (let m = 1; m <= CAST_REACH_M; m += 0.5) {
    const n = travel(from, unit, m);
    const w = waterAt(n);
    if (!w) { if (best) break; continue; }
    best = { n, ...w };
  }
  return best;
}

/** The float while this rod's line is out, and where its angler stood. */
let line: { spot: CastSpot; from: Vec3 } | null = null;

/** The float of the hand rod's line, or null while no line is out. */
export function handFloat(): CastSpot | null {
  const { phase } = getFishing();
  return line && (phase === 'waiting' || phase === 'bite' || phase === 'fight') ? line.spot : null;
}

function standing(selfId: string): { n: Vec3; facing: Vec3; feet: number } | null {
  const physics = getBrainPhysics();
  const body = physics.getBody(selfId);
  const facing = physics.getIntent(selfId)?.basis?.forward;
  if (!body || !facing) return null;
  const pose = getEarthPose();
  const p = body.pos;
  const r = Math.hypot(p[0] - pose.center[0], p[1] - pose.center[1], p[2] - pose.center[2]);
  return {
    n: worldPosToLocalNormal([p[0], p[1], p[2]], pose) as Vec3,
    facing: quatRotate(pose.invSpinQuat, [facing[0], facing[1], facing[2]]),
    feet: r - BODY_SHELL_RADIUS - FOOT_CUSHION,
  };
}

/** Why the rod can't cast from here, or the water it would reach. */
export function castSpotFor(selfId: string): { ok: true; spot: CastSpot } | { ok: false; reason: string } {
  if (getCrewRole()) return { ok: false, reason: 'You are busy aboard. Let go of your station first.' };
  const me = standing(selfId);
  if (!me) return { ok: false, reason: 'Stand still a moment, then cast.' };
  if (me.feet < -SWIM_M) return { ok: false, reason: 'You can\'t fish while you swim.' };
  const spot = findCastSpot(me.n, me.facing);
  return spot ? { ok: true, spot } : { ok: false, reason: 'Face some water and step closer to it.' };
}

/** The one press: cast, hook, strike or wind in. Returns why it could not, if so. */
export function handRodPress(selfId: string, now = Date.now()): string | null {
  const t = getEarthPoseTime();
  if (handFloat()) {
    castOrReel(t, line!.spot.depth);
    return null;
  }
  const at = castSpotFor(selfId);
  if (at.ok === false) return at.reason;
  const me = standing(selfId);
  if (!me) return null;
  const { n, depth, pond } = at.spot;
  if (getFishing().phase !== 'idle') stopFishing(t); // clear the last catch's note
  line = { spot: at.spot, from: me.n };
  castOrReel(t, depth, !pond && schoolNear(n, t), pond ? null : hookableShark(n, depth, t, now));
  return null;
}

/** Keep the line going; call a few times a second while the rod is held. */
export function tickHandRod(selfId: string): void {
  if (!line) return;
  const t = getEarthPoseTime();
  if (getCrewRole()) {
    // Only one line at a time: a station aboard winds this one in.
    line = null;
    stopFishing(t);
    return;
  }
  const me = standing(selfId);
  const d = me ? me.n[0] * line.from[0] + me.n[1] * line.from[1] + me.n[2] * line.from[2] : 1;
  if (Math.acos(Math.min(1, d)) * EARTH_RADIUS > LINE_SLACK_M) {
    putHandRodAway();
    return;
  }
  updateFishing(t, 0);
  if (getFishing().phase === 'idle') line = null;
}

/** Wind in and forget the line (rod dropped or swapped, or walked off). */
export function putHandRodAway(): void {
  if (!line) return;
  line = null;
  if (!getCrewRole()) stopFishing(getEarthPoseTime());
}

/** Is shark `id` still about where this rod's float lies? Null when no line is out. */
export function handRodSharkStillThere(id: string): boolean | null {
  const spot = handFloat();
  return spot ? sharkStillHookable(id, spot.n, spot.depth, getEarthPoseTime(), Date.now()) : null;
}

export function _resetHandRodForTest(): void {
  line = null;
}
