/**
 * spaceChart — what lies around you off the Earth, for the map. In space
 * north and the ground mean nothing, so the chart hangs from The Raven: you
 * are in the middle, her bow is up, and it looks down on her decks. How far
 * above or below the decks a thing is, is told beside it. On foot on the Moon
 * or a planet the way you look is up instead.
 */
import { EARTH_RADIUS, getEarthPose, getSunDirection, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { CONSTELLATIONS, constellationCentre } from '@/lib/brain/constellations';
import { fromFrame, toFrame } from '@/lib/brain/footing';
import { getHomeNormal, getOwnLand } from '@/lib/brain/mapLandmarks';
import { getStarHunt } from '@/lib/brain/starHuntStore';
import { starboardOf } from '@/lib/brain/sea/dockSite';
import { earthToShip, originOf, type ShipPose } from './berth';
import { sightOf, type Sight } from './crew';
import { getRaven } from './flight';
import { WORLDS, WORLD_IDS, isWorld, type World, type WorldId } from './worlds';

/** A place on the chart (m): to starboard, ahead, and above the decks. */
export interface ChartPoint { x: number; ahead: number; above: number }
export interface ChartWorld extends ChartPoint { id: WorldId; name: string; radius: number; sight: Sight }
/** Something too far to reach: only the way to it (unit). */
export interface ChartSky extends ChartPoint { id: string; name: string }

export interface SpaceChart {
  worlds: ChartWorld[];
  /** The Sun, and the figures of stars you have found. The rest are for you to find. */
  sky: ChartSky[];
  /** The village, when its side of the Earth is towards you. */
  home: ChartPoint | null;
  /** Your own land, on the sides of the worlds that are towards you, and all of it on the one you stand on. */
  land: ChartPoint[];
  /** The Raven, when you are not aboard. */
  ship: ChartPoint | null;
}

const point = (from: ShipPose, p: Vec3): ChartPoint => {
  const { x, y, z } = earthToShip(from, p);
  return { x, ahead: -z, above: y };
};

/** The chart as seen from `from` (with its own `origin`); `ship` is where she is, if you are not aboard; `owner` whose land to show; `on` the world you stand on. */
export function chartFrom(from: ShipPose, ship: Vec3 | null = null, owner?: string, on?: WorldId): SpaceChart {
  const earth = getEarthPose();
  const o = originOf(from);
  const way = (world: Vec3): ChartPoint => {
    const d = quatRotate(earth.invSpinQuat, world);
    return point(from, [o[0] + d[0], o[1] + d[1], o[2] + d[2]]);
  };
  const h = getHomeNormal();
  const home = h.map((v) => v * EARTH_RADIUS) as Vec3;
  // Seen over the edge of the Earth, or round behind it.
  const seen = h[0] * o[0] + h[1] * o[1] + h[2] * o[2] > EARTH_RADIUS;
  const found = getStarHunt().log;
  return {
    worlds: WORLD_IDS.map((id) => {
      const w = WORLDS[id];
      return { id, name: w.name, radius: w.radius, sight: sightOf(from, w), ...point(from, w.frame().origin) };
    }),
    sky: [
      { id: 'sun', name: 'Sun', ...way(getSunDirection(earth)) },
      ...CONSTELLATIONS.filter((c) => found[c.id]).map((c) => ({ id: c.id, name: c.name, ...way(constellationCentre(c)) })),
    ],
    home: seen ? point(from, home) : null,
    land: (owner ? getOwnLand(owner) : []).flatMap(({ world, n }) => {
      const { radius, ground, frame } = WORLDS[world];
      const f = frame();
      const eye = toFrame(f, o);
      if (world !== on && n[0] * eye[0] + n[1] * eye[1] + n[2] * eye[2] < radius) return [];
      const r = radius + ground(n);
      return [point(from, fromFrame(f, [n[0] * r, n[1] * r, n[2] * r]))];
    }),
    ship: ship && point(from, ship),
  };
}

/** Where a walker on `world` at `at` (Earth-local) stands, looking along `look` (world axes). */
export function stanceOn(world: World, at: Vec3, look: Vec3 | null): ShipPose {
  const frame = world.frame();
  const c = toFrame(frame, at);
  const r = Math.hypot(...c) || 1;
  const above = fromFrame(frame, c.map((v) => (v * (r + 1)) / r) as Vec3);
  const up = above.map((v, i) => v - at[i]) as Vec3;
  const flat = (v: Vec3): Vec3 => {
    const d = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
    return v.map((q, i) => q - up[i] * d) as Vec3;
  };
  // Looking straight up or down that world's north will do, and at its poles any way.
  const flats = [...(look ? [quatRotate(getEarthPose().invSpinQuat, look)] : []), frame.y, frame.x].map(flat);
  const best = flats.find((v) => Math.hypot(...v) > 0.05)!;
  const l = Math.hypot(...best);
  const heading = best.map((v) => v / l) as Vec3;
  return { up, heading, starboard: starboardOf(up, heading), deckRadius: Math.hypot(...at), origin: at };
}

/** The chart for you, or null while the Earth's own map serves: on it, or flying in its air. `at` is your body (Earth-local), `on` what you stand on when it is not the Earth, `owner` whose land to show. */
export function getSpaceChart(at: Vec3, on: string | undefined, look: Vec3 | null, owner?: string): SpaceChart | null {
  const raven = getRaven();
  if (raven?.aboard()) return raven.inSpace() || raven.world().id !== 'earth' ? chartFrom({ ...raven.drawing(), deckRadius: 0 }, null, owner) : null;
  return isWorld(on) ? chartFrom(stanceOn(WORLDS[on], at, look), raven && originOf(raven.now().pose), owner, on) : null;
}
