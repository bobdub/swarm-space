/**
 * spaceChart — what lies around you off the Earth, for the map. In space
 * north and the ground mean nothing, so the chart hangs from The Raven: you
 * are in the middle, her bow is up, and it looks down on her decks. How far
 * above or below the decks a thing is, is told beside it. Down on a world, or
 * in the air over it, that world's own map serves instead (`mapWorld`).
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
import { WORLDS, WORLD_IDS, isWorld, type WorldId } from './worlds';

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
  /** Your own land, on the sides of the worlds that are towards you. */
  land: ChartPoint[];
}

const point = (from: ShipPose, p: Vec3): ChartPoint => {
  const { x, y, z } = earthToShip(from, p);
  return { x, ahead: -z, above: y };
};

/** The chart as seen from `from` (with its own `origin`); `owner` is whose land to show. */
export function chartFrom(from: ShipPose, owner?: string): SpaceChart {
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
      if (n[0] * eye[0] + n[1] * eye[1] + n[2] * eye[2] < radius) return [];
      const r = radius + ground(n);
      return [point(from, fromFrame(f, [n[0] * r, n[1] * r, n[2] * r]))];
    }),
  };
}

/** The world whose ground the map shows: the one you stand on or fly low over. Null in space. `on` is what you stand on when it is not the Earth. */
export function mapWorld(on: string | undefined): WorldId | null {
  const raven = getRaven();
  if (raven?.aboard()) return raven.inSpace() ? null : raven.world().id;
  return isWorld(on) ? on : 'earth';
}

/** The chart for you, aboard The Raven in space. `owner` is whose land to show. */
export function getSpaceChart(owner?: string): SpaceChart | null {
  const raven = getRaven();
  return raven && chartFrom({ ...raven.drawing(), deckRadius: 0 }, owner);
}
