/**
 * shipDeck — The Raven as walkable ground with walls, on the same surface
 * registry as the jetty, the boats and the pub's upstairs. The physics
 * floor, every avatar's feet and the camera read her from here.
 *
 * While she carries her own gravity she is not part of the Earth's ground at
 * all: `shipFooting` holds everyone aboard to her own floor, whichever way
 * she points.
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import type { DeckSurface } from '@/lib/brain/sea/deckSupport';
import { BODY_LIFT_M, type Footing, type Frame } from '@/lib/brain/footing';
import { earthToShip, originOf, shipToEarth, type Berth, type ShipPose } from './berth';
import { ROPE_FOOTING, type RavenFlight } from './flight';
import { inRopeReach } from './spacewalk';
import { confineInShip, deckHeightAt, isInside, shipCameraReach, STERN_Z } from './shipLayout';

/** Cheap reject: nothing of the ship lies further than this (m) from her origin. */
const REACH_M = 45;

export function ravenDeck(berth: () => Berth): DeckSurface {
  const minDot = Math.cos(REACH_M / EARTH_RADIUS);
  /** Ship-frame position of feet at `feet` metres above sea level, or null when nowhere near. */
  const at = (n: Vec3, feet: number) => {
    const { pose } = berth();
    const { up } = pose;
    if (pose.origin) return null;
    if (n[0] * up[0] + n[1] * up[1] + n[2] * up[2] < minDot) return null;
    const r = EARTH_RADIUS + feet;
    return earthToShip(pose, [n[0] * r, n[1] * r, n[2] * r]);
  };
  return {
    id: 'the-raven',
    elevationAt(n) {
      const { pose, rampLength } = berth();
      const p = at(n, pose.deckRadius - EARTH_RADIUS);
      const y = p && deckHeightAt(p.x, p.z, rampLength);
      if (p === null || y === null) return null;
      const q = shipToEarth(pose, p.x, y, p.z);
      return Math.hypot(q[0], q[1], q[2]) - EARTH_RADIUS;
    },
    confine(n, feet, radius) {
      const { pose, rampLength } = berth();
      const p = at(n, feet);
      const fixed = p && confineInShip(p.x, p.z, p.y, radius, rampLength);
      if (!fixed) return null;
      const q = shipToEarth(pose, fixed.x, p.y, fixed.z);
      const l = Math.hypot(q[0], q[1], q[2]);
      return [q[0] / l, q[1] / l, q[2] / l];
    },
    cameraReach(from, to, feet) {
      const a = at(from, feet);
      const b = a && at(to, feet);
      return a && b ? shipCameraReach(a, b, a.y, berth().rampLength === 0) : 1;
    },
  };
}

/** Gravity aboard, once it is her own (m/s²): as at home. */
const DECK_GRAVITY = 9.81;

const frameOf = (origin: Vec3, { up, heading, starboard }: Pick<ShipPose, 'up' | 'heading' | 'starboard'>): Frame =>
  ({ origin, x: starboard, y: up, z: [-heading[0], -heading[1], -heading[2]] });

/** The camera comes no nearer the stern than this (m) from outside. */
const EYE_OFF_STERN_M = 0.5;

/** Outside on a rope in space: her frame, no weight, and no floor. The flight itself moves you there. */
export function ropeFooting(raven: Pick<RavenFlight, 'now' | 'drawing' | 'inSpace'>): Footing {
  return {
    id: ROPE_FOOTING,
    gravity: 0,
    ahead: [0, 0, -1],
    frame: () => frameOf(originOf(raven.now().pose), raven.now().pose),
    drawn: () => {
      const at = raven.drawing();
      return frameOf(at.origin, at);
    },
    holds: (p) => {
      const { pose, rampLength } = raven.now();
      if (!pose.origin || !raven.inSpace()) return false;
      const q = earthToShip(pose, p);
      const y = q.y - BODY_LIFT_M;
      return inRopeReach(q.x, y, q.z) && !isInside(q.x, y, q.z, rampLength);
    },
    up: () => [0, 1, 0],
    clearance: () => Infinity,
    reach: (from, to) => {
      const wall = STERN_Z + EYE_OFF_STERN_M;
      return to[2] >= wall ? 1 : Math.max(0, Math.min(1, (from[2] - wall) / (from[2] - to[2])));
    },
  };
}

/** Everyone aboard stands on this while she carries her own gravity. */
export function shipFooting(raven: Pick<RavenFlight, 'now' | 'drawing' | 'carries'>): Footing {
  const feet = (c: Vec3) => c[1] - BODY_LIFT_M;
  return {
    id: 'the-raven',
    gravity: DECK_GRAVITY,
    ahead: [0, 0, -1],
    frame: () => frameOf(originOf(raven.now().pose), raven.now().pose),
    drawn: () => {
      const at = raven.drawing();
      return frameOf(at.origin, at);
    },
    holds: (p) => {
      const { pose, rampLength } = raven.now();
      if (!pose.origin) return false;
      const q = earthToShip(pose, p);
      return isInside(q.x, q.y - BODY_LIFT_M, q.z, rampLength);
    },
    up: () => [0, 1, 0],
    clearance: (c) => {
      const floor = deckHeightAt(c[0], c[2], raven.now().rampLength);
      return floor === null ? Infinity : feet(c) - floor;
    },
    confine: (c, radius) => {
      const fixed = confineInShip(c[0], c[2], feet(c), radius, raven.now().rampLength);
      return fixed && [fixed.x, c[1], fixed.z];
    },
    reach: (from, to) => shipCameraReach({ x: from[0], z: from[2] }, { x: to[0], z: to[2] }, feet(from), raven.now().rampLength === 0),
    carries: (id) => raven.carries(id),
  };
}
