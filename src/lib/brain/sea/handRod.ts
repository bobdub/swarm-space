/**
 * handRod — the Fishing Rod carried in the hand (`tool_fishing_rod`).
 *
 * Stand anywhere near water, the sea or the village pond, on a beach, a
 * jetty or a deck, and cast roughly towards it: the float lands there and the ordinary fishing engine (`fishing.ts`) runs the
 * wait, the bite and the fight, exactly as at a boat's rod holder. What
 * bites in the pond is one of its own grown fish (`nature/pondShoal.ts`), so
 * landing it takes that fish out for everyone; fry are left alone. Only
 * one line is ever out, so taking a station on a boat winds this one in,
 * and so does walking off or putting the rod away.
 *
 * Evolved life (`lib/world/evolvedHarvest.ts`) closest to fish or shark is
 * caught the same way, in its own waters or, once it has gone ashore, by
 * casting right at it.
 *
 * A rod drawn in the Lab (`rodCraft.ts`) is held and cast the same way. The
 * one in hand also counts at a boat's rod holder (`heldRod`).
 */
import {
  BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, getEarthLocalSiteFrame, getEarthPose, getEarthPoseTime,
  quatRotate, worldPosToLocalNormal, type Vec3,
} from '../earth';
import { FISHING_ROD_ID } from '../prefabHouseCatalog';
import { getToolAny } from '../toolCatalog';
import { getHeldTool } from '@/lib/world/heldToolStore';
import { facingForward } from '../facing';
import { getBrainPhysics } from '../uqrcPhysics';
import { SWIM_FEET_DEPTH, seaFloorAt } from '../groundHeight';
import { waterLevelAt } from '../waterLevel';
import { footingAt, worldToEarthLocal } from '../footing';
import { isOverDeck } from './deckSupport';
import { seaLevelAt } from './seaSurface';
import { getBuilderBlockEngine, type BuilderBlock } from '../builderBlockEngine';
import { pondDepthAt } from '../nature/pondCarve';
import { fishGrowth, pondFishAt } from '../nature/pondFish';
import { fishIdOf, recordFishCaught } from '../nature/pondShoal';
import { normalToSite } from '@/lib/world/structureFrame';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { getCrewRole } from './crew';
import { getNorthFrame } from '../mapProjection';
import { bearingTo, compassPoint } from '../navigation';
import { castOrReel, getFishing, stopFishing, updateFishing, type NearShark } from './fishing';
import { getFleet } from './fleet';
import { readRodMix, rodHandling, type RodHandling } from './rodCraft';
import { SHARK_INSHORE_DEPTH, schoolNear } from './seaLife';
import { hookableShark, sharkGone, sharkNearest, sharkStillHookable } from './sharks';
import { starboardOf, travel } from './dockSite';
import {
  evolvedFishNear, evolvedStillThere, hookableEvolvedShark, isEvolvedRef, landEvolvedFish, nearestEvolvedShark, strandedCatch,
} from '@/lib/world/evolvedHarvest';
import { discoverEvolved } from '@/lib/world/speciesDiscovery';

/** With water close by, the float lands at most this far ahead (m). */
export const CAST_REACH_M = 8;
/** With none that close, a long cast still reaches water this far off (m). */
export const LONG_CAST_M = 28;
/** A long cast lands this far past the water's edge (m), if the water goes on. */
const LONG_CAST_IN_M = 3;
/** Not facing the water squarely, the cast turns towards it by up to the last of these (rad). */
const CAST_TURNS = [15, 30, 45, 60].map((d) => (d * Math.PI) / 180);
/** Water shallower than this (m) holds no float. Beaches slope gently, so
 *  a line cast from the water's edge lies in little more. */
export const MIN_CAST_DEPTH_M = 0.1;
/** Walk this far from where you cast (m) and the line comes in. */
export const LINE_SLACK_M = 1.5;
/** On a deck the boat drifts under the angler, so the line pays out this far (m). */
export const LINE_SLACK_ABOARD_M = 12;
/** A shark of the sea won't come into water shallower than this (m) at the float. */
export const SHARK_LURE_DEPTH_M = SHARK_INSHORE_DEPTH;
/** A grown pond fish this close to the float (m) takes the bait sooner, like a school at sea. */
const POND_NEAR_M = 2;
/** Feet this far below the sea's surface (m) are swimming, not wading. */
const SWIM_M = SWIM_FEET_DEPTH - 0.1;

export interface CastSpot {
  /** Earth-local unit normal under the float. */
  n: Vec3;
  depth: number;
  pond: boolean;
  /** Cast on dry land at fish-kin or shark-kin that live there. */
  ashore?: { ref: string; kin: 'fish' | 'shark' };
}

export function isFishingRod(prefabId: string | null | undefined): boolean {
  return prefabId === FISHING_ROD_ID || (!!prefabId && getToolAny(prefabId)?.actionKind === 'fish');
}

/** How the Lab rod in hand fishes, or null with none (or an ordinary one) there. */
export function heldRod(): RodHandling | null {
  const id = getHeldTool()?.prefabId;
  const mix = id ? readRodMix(getToolAny(id)?.rod) : null;
  return mix && rodHandling(mix);
}

/** The shark of the sea nearest `n`. A shark rod knows of one however far off, and which way it lies. */
function seaShark(n: Vec3, t: number, now: number, rod: RodHandling | null): NearShark | null {
  const hit = sharkNearest(n, t, now, rod?.forSharks ? Infinity : undefined);
  if (!hit) return null;
  const near = { id: hit.id, metres: hit.metres };
  return rod?.forSharks ? { ...near, toward: compassPoint(bearingTo(getNorthFrame(n), hit.n).bearing) } : near;
}

/** The shark nearest a float at `n` over `depth` m: one of the sea's, or shark-kin in their own water. */
export function sharkNearFloat(n: Vec3, depth: number, t: number, now = Date.now()): NearShark | null {
  const sea = depth >= SHARK_LURE_DEPTH_M ? seaShark(n, t, now, getFishing().rod) : null;
  const kin = nearestEvolvedShark(n);
  return kin && (!sea || kin.metres < sea.metres) ? kin : sea;
}

/**
 * Before a cast: the shark of the sea nearest where the Lab rod in hand would
 * drop its float. Shark-kin may be hooked too, but are never announced.
 */
export function sharkAhead(selfId: string): NearShark | null {
  const rod = heldRod();
  const at = rod ? castSpotFor(selfId) : null;
  if (!at || at.ok === false || at.spot.pond || at.spot.ashore) return null;
  return at.spot.depth >= SHARK_LURE_DEPTH_M ? seaShark(at.spot.n, getEarthPoseTime(), Date.now(), rod) : null;
}

/** Water at a spot: how deep, and whether it is the pond's. Null on dry land. */
export function waterAt(n: Vec3): { depth: number; pond: boolean } | null {
  const inPond = pondDepthAt(n);
  if (inPond > 0) return inPond >= MIN_CAST_DEPTH_M ? { depth: inPond, pond: true } : null;
  const depth = waterLevelAt(n) - seaFloorAt(n);
  return depth >= MIN_CAST_DEPTH_M ? { depth, pond: false } : null;
}

/** The pond's grown fish, nearest the float first, as where they swim now (m from it). */
function pondFishNear(n: Vec3, t: number): { block: BuilderBlock; metres: number }[] {
  const grid = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const at = normalToSite(grid, n);
  if (!at) return [];
  return getBuilderBlockEngine()
    .listBlocks((b) => b.kind === 'fish' && fishIdOf(b.bodyId) !== undefined && fishGrowth(b.meta, t) >= 1)
    .map((block) => {
      const p = pondFishAt(block.id, block.rightOffset, block.forwardOffset, t);
      return { block, metres: Math.hypot(p.x - at.r, p.z - at.f) };
    })
    .sort((a, b) => a.metres - b.metres);
}

/** The fish landed from the pond is one that lived there: it is gone for everyone. */
function takePondFish(n: Vec3, t: number): void {
  const caught = pondFishNear(n, t)[0]?.block;
  if (!caught) return;
  recordFishCaught(caught.bodyId, caught.anchorPeerId);
  getBuilderBlockEngine().removeBlock(caught.bodyId);
}

/** The direction `dir` along the ground at `from`, or null when it points straight up or down. */
function level(from: Vec3, dir: Vec3): Vec3 | null {
  const along = dir[0] * from[0] + dir[1] * from[1] + dir[2] * from[2];
  const t: Vec3 = [dir[0] - from[0] * along, dir[1] - from[1] * along, dir[2] - from[2] * along];
  const l = Math.hypot(t[0], t[1], t[2]);
  return l > 1e-6 ? [t[0] / l, t[1] / l, t[2] / l] : null;
}

/**
 * Where a cast from `from` along `dir` (Earth-local) lands: as far out over
 * the first water that way as `CAST_REACH_M` allows or, when the water starts
 * farther off than that, just past its edge, when that is within `reach` m. The
 * line flies over a jetty or a boat, never under it. Null when there is no water.
 */
export function findCastSpot(from: Vec3, dir: Vec3, reach = CAST_REACH_M): CastSpot | null {
  const unit = level(from, dir);
  if (!unit) return null;
  let best: CastSpot | null = null;
  let end = CAST_REACH_M;
  for (let m = 1; m <= Math.max(end, best ? 0 : reach); m += best || m < CAST_REACH_M ? 0.5 : 1) {
    const n = travel(from, unit, m);
    const w = waterAt(n);
    if (!w) { if (best) break; continue; }
    if (isOverDeck(n)) continue;
    if (!best && m > end) end = m + LONG_CAST_IN_M;
    best = { n, ...w };
  }
  return best;
}

/** Water off to either side of `dir`, or farther than an ordinary cast: the least turn that finds some. */
function findCastSpotAround(from: Vec3, dir: Vec3): CastSpot | null {
  const ahead = level(from, dir);
  if (!ahead) return null;
  const far = findCastSpot(from, ahead, LONG_CAST_M);
  if (far) return far;
  const side = starboardOf(from, ahead);
  for (const turn of CAST_TURNS) {
    const c = Math.cos(turn);
    for (const q of [Math.sin(turn), -Math.sin(turn)]) {
      const way: Vec3 = [ahead[0] * c + side[0] * q, ahead[1] * c + side[1] * q, ahead[2] * c + side[2] * q];
      const spot = findCastSpot(from, way, LONG_CAST_M);
      if (spot) return spot;
    }
  }
  return null;
}

/** The float while this rod's line is out, and where its angler stood. */
let line: { spot: CastSpot; from: Vec3 } | null = null;

/** The float of the hand rod's line, or null while no line is out. */
export function handFloat(): CastSpot | null {
  const { phase } = getFishing();
  return line && (phase === 'waiting' || phase === 'bite' || phase === 'fight') ? line.spot : null;
}

/** Where the angler stands. `away` is off the Earth: in space, or on another world. */
function standing(selfId: string): { n: Vec3; facing: Vec3; feet: number; away: boolean } | null {
  const physics = getBrainPhysics();
  const body = physics.getBody(selfId);
  const facing = facingForward(physics.getIntent(selfId));
  if (!body || !facing) return null;
  const pose = getEarthPose();
  const p = body.pos;
  const r = Math.hypot(p[0] - pose.center[0], p[1] - pose.center[1], p[2] - pose.center[2]);
  return {
    n: worldPosToLocalNormal([p[0], p[1], p[2]], pose) as Vec3,
    facing: quatRotate(pose.invSpinQuat, [facing[0], facing[1], facing[2]]),
    feet: r - BODY_SHELL_RADIUS - FOOT_CUSHION,
    away: footingAt(worldToEarthLocal(p, pose), pose) !== null,
  };
}

/** Why the rod can't cast from here, or the water it would reach. */
export function castSpotFor(selfId: string): { ok: true; spot: CastSpot } | { ok: false; reason: string } {
  if (getCrewRole()) return { ok: false, reason: 'You are busy aboard. Let go of your station first.' };
  const me = standing(selfId);
  if (!me) return { ok: false, reason: 'Stand still a moment, then cast.' };
  if (me.away) return { ok: false, reason: 'There is no water to fish out here.' };
  if (me.feet < seaLevelAt(me.n) - SWIM_M) return { ok: false, reason: 'You can\'t fish while you swim.' };
  const spot = findCastSpot(me.n, me.facing);
  if (spot) return { ok: true, spot };
  const beast = strandedCatch(me.n, me.facing, CAST_REACH_M);
  if (beast) return { ok: true, spot: { n: beast.n, depth: 0, pond: false, ashore: beast } };
  const around = findCastSpotAround(me.n, me.facing);
  return around ? { ok: true, spot: around } : { ok: false, reason: 'Turn towards some water, or step closer to it.' };
}

/** The one press: cast, hook, strike or wind in. Returns why it could not, if so. */
export function handRodPress(selfId: string, now = Date.now()): string | null {
  const t = getEarthPoseTime();
  if (handFloat()) {
    const { n, depth, pond, ashore } = line!.spot;
    // The engine pays out as it lands a fish, so make sure one is still there:
    // another player may have caught the last grown one meanwhile.
    if (pond && getFishing().phase !== 'waiting' && !pondFishNear(n, t).length) {
      putHandRodAway();
      return 'It got away: only fry are left in the pond just now.';
    }
    if (ashore && getFishing().phase !== 'waiting' && !evolvedStillThere(ashore.ref, n)) {
      putHandRodAway();
      return 'It got away.';
    }
    castOrReel(t, depth);
    if (getFishing().phase === 'caught' && getFishing().on === 'fish') {
      if (pond) takePondFish(n, t);
      else {
        const caught = landEvolvedFish(n, ashore?.ref);
        if (caught) discoverEvolved(caught);
      }
    }
    return null;
  }
  const at = castSpotFor(selfId);
  if (at.ok === false) return at.reason;
  const me = standing(selfId);
  if (!me) return null;
  const { n, depth, pond, ashore } = at.spot;
  const shoal = pond ? pondFishNear(n, t) : [];
  if (pond && !shoal.length) return 'Only fry in the pond just now. Let them grow and come back.';
  if (getFishing().phase !== 'idle') stopFishing(t); // clear the last catch's note
  line = { spot: at.spot, from: me.n };
  const rod = heldRod();
  if (ashore) castOrReel(t, depth, true, ashore.kin === 'shark' ? ashore.ref : null, ashore.kin === 'shark', rod);
  else if (pond) castOrReel(t, depth, shoal[0].metres < POND_NEAR_M, null, false, rod);
  else if (rod) castOrReel(t, depth, schoolNear(n, t) || evolvedFishNear(n), null, false, rod);
  else castOrReel(t, depth, schoolNear(n, t) || evolvedFishNear(n), hookableShark(n, depth, t, now) ?? hookableEvolvedShark(n));
  return null;
}

function aboard(selfId: string): boolean {
  const pos = getBrainPhysics().getBody(selfId)?.pos;
  return !!pos && getFleet().boatUnder([pos[0], pos[1], pos[2]]) !== null;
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
  const moved = Math.acos(Math.min(1, d)) * EARTH_RADIUS;
  if (moved > LINE_SLACK_M && (moved > LINE_SLACK_ABOARD_M || !aboard(selfId))) {
    putHandRodAway();
    return;
  }
  const { n, depth, pond, ashore } = line.spot;
  updateFishing(t, 0, pond || ashore ? undefined : () => sharkNearFloat(n, depth, t));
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
  if (spot && isEvolvedRef(id)) return evolvedStillThere(id, spot.n);
  // On a Lab rod's hook it stays there, unless someone else landed it.
  if (spot && getFishing().rod) return !sharkGone(id, Date.now());
  return spot ? sharkStillHookable(id, spot.n, spot.depth, getEarthPoseTime(), Date.now()) : null;
}

export function _resetHandRodForTest(): void {
  line = null;
}
