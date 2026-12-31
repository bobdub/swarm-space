/**
 * worlds — the places The Raven can come down on, and the frames she is
 * reckoned in. Everything her flight needs to know about a world is here: how
 * big it is, what the ground does, how far up she still flies level over it,
 * and how near she must be to go along with it. Beyond that is space, where
 * she points wherever she likes; far from every world she is reckoned from
 * the Earth, in a frame that does not turn, and the stars stand still.
 */
import {
  EARTH_RADIUS, MOON_RADIUS, getEarthPose, getEarthPoseAt, quatRotate, type EarthPose, type Vec3,
} from '@/lib/brain/earth';
import { EARTH_FRAME, dirFromFrame, dirToFrame, fromFrame, toFrame, type Frame } from '@/lib/brain/footing';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { moonFrame, moonGroundAt } from '@/lib/brain/moon';
import { PLANETS, PLANET_IDS, planetFrame, type PlanetId } from '@/lib/brain/planets';
import { deckElevationAt } from '@/lib/brain/sea/deckSupport';
import { waterLevelAt } from '@/lib/brain/waterLevel';

export type WorldId = 'earth' | 'moon' | PlanetId;
/** What she is reckoned from: a world she is near, or out between them the Earth's middle and the fixed stars. */
export type Realm = WorldId | 'space';

export interface World {
  id: WorldId;
  name: string;
  /** As said in the middle of a sentence: "the Moon", "Cindra". */
  called: string;
  radius: number;
  /** Below this height (m) over `radius` she flies level, as in the air. */
  level: number;
  /** Nearer its middle than the first (m) she goes along with it, until she is past the second. */
  near: number;
  far: number;
  /** Bare ground, and the highest thing she must stay above (m over `radius`). */
  ground(n: Vec3): number;
  surface(n: Vec3): number;
  /** Its frame, Earth-local. */
  frame(pose?: EarthPose): Frame;
}

const planet = (id: PlanetId): World => {
  const { name, radius, globe } = PLANETS[id];
  return {
    id, name, called: name, radius, level: 180, near: radius + 1900, far: radius + 2200,
    ground: globe.groundAt, surface: globe.groundAt,
    frame: (pose = getEarthPose()) => planetFrame(id, pose),
  };
};

export const WORLDS: Record<WorldId, World> = {
  earth: {
    // Beyond this the Earth's spin would swing her round; the Moon is ten times as far.
    id: 'earth', name: 'Earth', called: 'the Earth', radius: EARTH_RADIUS, level: 240, near: 10_000, far: 10_650,
    ground: (n) => groundElevationAt(n),
    surface: (n) => Math.max(groundElevationAt(n), waterLevelAt(n), deckElevationAt(n, undefined, 'the-raven')),
    frame: () => EARTH_FRAME,
  },
  moon: {
    id: 'moon', name: 'Moon', called: 'the Moon', radius: MOON_RADIUS, level: 180, near: 2400, far: 2700,
    ground: (n) => moonGroundAt(n),
    surface: (n) => moonGroundAt(n),
    frame: (pose = getEarthPose()) => moonFrame(pose),
  },
  cindra: planet('cindra'),
  verdane: planet('verdane'),
  nivara: planet('nivara'),
};
export const WORLD_IDS: readonly WorldId[] = ['earth', 'moon', ...PLANET_IDS];
/** A world as the name of a course: "The Moon", "Cindra". */
export const courseName = (w: World): string => w.called[0].toUpperCase() + w.called.slice(1);
/** The world a course leads to, or null when it leads somewhere on the Earth. */
export const worldNamed = (name: string | undefined): World | null => WORLD_IDS.map((id) => WORLDS[id]).find((w) => courseName(w) === name) ?? null;
export const isWorld = (x: unknown): x is WorldId => WORLD_IDS.some((id) => id === x);

/** Space goes on this far from the Earth (m), farther than Nivara ever gets, where places can still be told to the millimetre. */
export const SPACE_EDGE_M = 160_000_000;

/**
 * The Earth's middle and the directions of the fixed stars, Earth-local. She
 * left the Earth with its own way round the Sun and nothing in space takes
 * that from her, so at rest she stays with it instead of being left behind.
 */
function starFrame(pose: EarthPose = getEarthPose()): Frame {
  const spin = (v: Vec3) => quatRotate(pose.invSpinQuat, v);
  return {
    origin: [0, 0, 0],
    x: spin([1, 0, 0]), y: spin([0, 1, 0]), z: spin([0, 0, 1]),
  };
}
export const frameOf = (realm: Realm, pose?: EarthPose): Frame => (realm === 'space' ? starFrame(pose) : WORLDS[realm].frame(pose));

const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
/** From the middle of a world to the point `p` of `realm`'s frame (m). */
const away = (w: World, realm: Realm, p: Vec3): number =>
  length(w.id === realm ? p : toFrame(w.frame(), fromFrame(frameOf(realm), p)));

/** Which realm has her at `p`, when it was `realm`. */
export function realmAt(realm: Realm, p: Vec3): Realm {
  for (const id of WORLD_IDS) {
    if (id === 'earth') continue;
    const w = WORLDS[id];
    if (away(w, realm, p) < (id === realm ? w.far : w.near)) return id;
  }
  const { near, far } = WORLDS.earth;
  return away(WORLDS.earth, realm, p) < (realm === 'earth' ? far : near) ? 'earth' : 'space';
}

/** The world nearest `p`, and how far (m) it is above where she would fly level over it. */
export function nearestWorld(realm: Realm, p: Vec3): { world: World; above: number } {
  return WORLD_IDS.map((id) => ({ world: WORLDS[id], above: away(WORLDS[id], realm, p) - WORLDS[id].radius - WORLDS[id].level }))
    .reduce((a, b) => (b.above < a.above ? b : a));
}

/** Time (s) over which the two frames' own movement is told apart. */
const STEP_S = 0.05;
/** The way (m/s) through frame `b` of something at `p` going `d` through frame `a`: worlds turn and travel, so standing still in one is moving in another. */
export function wayIn(a: Realm, b: Realm, p: Vec3, d: Vec3): Vec3 {
  const now = getEarthPose();
  const old = getEarthPoseAt(now.seconds - STEP_S);
  const at = toFrame(frameOf(b, now), fromFrame(frameOf(a, now), p));
  const was = toFrame(frameOf(b, old), fromFrame(frameOf(a, old), p.map((v, i) => v - d[i] * STEP_S) as Vec3));
  return at.map((v, i) => (v - was[i]) / STEP_S) as Vec3;
}

/** A direction of frame `a`, in frame `b`. */
export const turnInto = (a: Frame, b: Frame, v: Vec3): Vec3 => dirToFrame(b, dirFromFrame(a, v));
