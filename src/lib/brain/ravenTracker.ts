/**
 * ravenTracker — where The Raven is, for the maps: which way she lies on the
 * world you are on, and in words wherever else she is. Read from what this
 * device already knows of her flight; nothing is sent or stored.
 */
import { getEarthPose, type EarthPose, type Vec3 } from './earth';
import { ravenOn } from './groundMap';
import type { NorthFrame } from './mapProjection';
import { bearingTo, compassPoint, formatDistance } from './navigation';
import { worldRadius, type LandWorldId } from './worldGround';
import { getRaven } from '@/lib/raven/ship/flight';

/** The Raven nearer than this (m) is under your own arrow. */
export const BESIDE_M = 15;

export interface RavenTrack {
  /** Which way she lies on this world, and how far (m). Null when she is on another, or in space. */
  spot: { n: Vec3; distanceM: number } | null;
  /** Standing at her berth by the village jetty. */
  home: boolean;
  /** Where she is, in words, and the same for the small map. */
  says: string;
  short: string;
}

/**
 * The Raven as seen from `frame` on `world`, or null while there is no Raven.
 * `pose` is the one her place is true at (`placedAt` of the physics).
 */
export function trackRaven(world: LandWorldId, frame: NorthFrame, pose: EarthPose = getEarthPose()): RavenTrack | null {
  const raven = getRaven();
  if (!raven) return null;
  const home = raven.voyage() === null;
  const n = ravenOn(world, pose);
  if (n) {
    const { bearing, distanceM } = bearingTo(frame, n, worldRadius(world));
    const short = distanceM < BESIDE_M ? 'right here' : `${formatDistance(distanceM)} ${compassPoint(bearing)}`;
    const doing = home ? ', at home by the jetty' : raven.landed() ? '' : ', in the air';
    return { spot: { n, distanceM }, home, says: short + doing, short };
  }
  const { called } = raven.world();
  if (raven.inSpace()) {
    return { spot: null, home, says: `in space, ${formatDistance(raven.readout().height)} from ${called}`, short: 'in space' };
  }
  const there = `${raven.landed() ? 'on' : 'over'} ${called}`;
  return { spot: null, home, says: home ? `at home on ${called}` : raven.landed() ? `landed ${there}` : `flying ${there}`, short: there };
}
