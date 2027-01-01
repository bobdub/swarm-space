/**
 * npcTravel — how a villager gets to a dropped tool anywhere on the Earth,
 * over land and sea, and home again.
 *
 * The routine (`villageSchedule.ts`) keeps villagers on the home island. Only
 * a tool takes one further (`npcTools.ts`). A flat plane can't hold the whole
 * planet, so a spot far off is measured on the plane of the land-grid face it
 * is on (`landGrid.ts`); `face` names it, and is left out for face 0, which is
 * the village's own plane. Near home a walk goes round the village's
 * buildings; further out it is the shortest way over the ball. Nobody walks
 * into the volcano's vent, and in water deeper than it can stand in a villager
 * swims.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame, registerLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR, type SiteFrame, type Vec3 } from '@/lib/brain/earth';
import { craterArcAt, getCraterCarve } from '@/lib/brain/craterCarve';
import { groundElevationAt, seaFloorAt } from '@/lib/brain/groundHeight';
import { travel } from '@/lib/brain/sea/greatCircle';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { landFaceAt, landFaces } from '@/lib/world/landGrid';
import { stepToward } from './villagePaths';
import { fromVillageCentre } from './villageSite';

/** A spot on the Earth: metres on the village plane, or on the plane of another `face`. */
export interface EarthSpot { tx: number; tz: number; face?: number }

/** Round the village circle this far (m) villagers go round buildings; it takes in the whole home island. */
export const HOME_WATERS_M = 350;
/** How far a swimmer's feet hang below the surface (m): a villager is about a metre tall, and keeps its head out. */
export const VILLAGER_SWIM_M = 0.7;
/** How much of the way ahead is laid on the village plane when setting out (m). */
const AHEAD_M = 1000;
/** Kept between a walker and the edge of the vent (m). */
const VENT_CLEAR_M = 0.5;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Block anchor of a villager's body while it is on another face. */
export function faceAnchor(face: number): string {
  const id = `npc-face:${face}`;
  const { normal, forward, right } = landFaces()[face];
  registerLocalSiteFrame(id, normal, forward, right);
  return id;
}

const frameOf = (face: number | undefined): SiteFrame =>
  face ? landFaces()[face] : getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);

/** Earth-local unit normal of a spot. */
export function spotNormal({ tx, tz, face }: EarthSpot): Vec3 {
  const f = frameOf(face);
  const v = [0, 1, 2].map((k) => f.normal[k] * EARTH_RADIUS + f.right[k] * tx + f.forward[k] * tz);
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function onPlane(n: Vec3, face: number | undefined): EarthSpot {
  const f = frameOf(face);
  const k = EARTH_RADIUS / dot(n, f.normal);
  return { tx: dot(n, f.right) * k, tz: dot(n, f.forward) * k, face };
}

/** The spot of an Earth-local unit normal, on the face it belongs to. */
export const spotAt = (n: Vec3): EarthSpot => onPlane(n, landFaceAt(n) || undefined);

function arc(a: Vec3, b: Vec3): number {
  return 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) * EARTH_RADIUS;
}

/** Metres over the ground between two spots. */
export const metresBetween = (a: EarthSpot, b: EarthSpot): number => arc(spotNormal(a), spotNormal(b));

/** Is this spot past the home island and the water round it? */
export const isFarOff = (s: EarthSpot): boolean => !!s.face || fromVillageCentre(s.tx, s.tz) > HOME_WATERS_M;

/** Is this spot down the volcano, or so near the edge that nobody goes there? */
export const isInVent = (n: Vec3): boolean => craterArcAt(n) < getCraterCarve().neckR + VENT_CLEAR_M;

/** Unit tangent at `from` along the shortest way to `to`. */
function towards(from: Vec3, to: Vec3): Vec3 {
  let d = dot(from, to);
  // Right across the planet every way is as short: take any.
  if (d < -1 + 1e-9) { to = [from[1], from[2], from[0]]; d = dot(from, to); }
  const t = to.map((v, k) => v - from[k] * d);
  const l = Math.hypot(...t) || 1;
  return [t[0] / l, t[1] / l, t[2] / l];
}

/** Where a villager is `step` metres on from `from` towards `to`. */
export function travelToward(from: EarthSpot, to: EarthSpot, step: number): EarthSpot {
  const a = spotNormal(from);
  const b = spotNormal(to);
  const left = arc(a, b);
  const way = towards(a, b);
  if (!isFarOff(from)) {
    // The shortest way over the ball is a straight line on the plane, too.
    const ahead = isFarOff(to) ? onPlane(travel(a, way, Math.min(left, AHEAD_M)), undefined) : to;
    return stepToward(from, ahead, step);
  }
  if (left <= step) return { tx: to.tx, tz: to.tz, face: to.face };
  const next = travel(a, way, step);
  if (!isInVent(next)) return spotAt(next);
  // Round the edge of the vent, always the same way, until the line is clear.
  const c = getCraterCarve().center;
  const out = towards(a, c).map((v) => -v) as Vec3;
  const side: Vec3 = [a[1] * out[2] - a[2] * out[1], a[2] * out[0] - a[0] * out[2], a[0] * out[1] - a[1] * out[0]];
  return spotAt(travel(a, side, step));
}

/** How far a villager's feet are over the ground at a spot (m): 0 where it can stand, more where it swims. */
export function swimLift(s: EarthSpot): number {
  const n = spotNormal(s);
  return Math.max(0, Math.max(seaFloorAt(n), waterLevelAt(n) - VILLAGER_SWIM_M) - groundElevationAt(n));
}
