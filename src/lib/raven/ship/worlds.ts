/**
 * worlds — the two places The Raven can come down on, and the frames they
 * move in. Everything her flight needs to know about a world is here: how big
 * it is, what the ground does, and how far up she still flies level over it.
 * Beyond that is space, where she points wherever she likes.
 */
import { EARTH_RADIUS, MOON_ORBIT_RADIUS, MOON_RADIUS, getEarthPose, type EarthPose, type Vec3 } from '@/lib/brain/earth';
import { EARTH_FRAME, type Frame } from '@/lib/brain/footing';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { moonFrame, moonGroundAt } from '@/lib/brain/moon';
import { deckElevationAt } from '@/lib/brain/sea/deckSupport';
import { waterLevelAt } from '@/lib/brain/waterLevel';

export type WorldId = 'earth' | 'moon';

export interface World {
  id: WorldId;
  name: string;
  radius: number;
  /** Below this height (m) over `radius` she flies level, as in the air. */
  level: number;
  /** Bare ground, and the highest thing she must stay above (m over `radius`). */
  ground(n: Vec3): number;
  surface(n: Vec3): number;
  /** Its frame, Earth-local. */
  frame(pose?: EarthPose): Frame;
}

export const WORLDS: Record<WorldId, World> = {
  earth: {
    id: 'earth', name: 'Earth', radius: EARTH_RADIUS, level: 240,
    ground: (n) => groundElevationAt(n),
    surface: (n) => Math.max(groundElevationAt(n), waterLevelAt(n), deckElevationAt(n, undefined, 'the-raven')),
    frame: () => EARTH_FRAME,
  },
  moon: {
    id: 'moon', name: 'Moon', radius: MOON_RADIUS, level: 180,
    ground: (n) => moonGroundAt(n),
    surface: (n) => moonGroundAt(n),
    frame: (pose = getEarthPose()) => moonFrame(pose),
  },
};

/** Within this far (m) of the Moon's centre her course is reckoned from the Moon, and beyond the second from the Earth again. */
export const MOON_NEAR_M = 2400;
export const MOON_FAR_M = 2700;
/** The furthest she goes from the Earth's centre (m): a little past the Moon. */
export const SPACE_EDGE_M = MOON_ORBIT_RADIUS + 3000;
