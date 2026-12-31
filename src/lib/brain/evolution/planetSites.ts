/**
 * Where life is on the planets: for now the pools of Verdane, each settled by
 * Verdane's own first cell. Its first epoch is midnight on New Year's Day 2027
 * in New Zealand, where the owner lives.
 *
 * Like the Earth's nurseries they are the same for everyone and nothing is
 * sent. Everything here is part of their history from that moment on.
 */
import { EARTH_RADIUS, getEarthPoseAt, type Vec3 } from '../earth';
import { PLANETS, planetPose, type PlanetId } from '../planets';
import { POOL_DEPTH_M, VERDANE_POOLS } from '../verdanePools';
import type { LandWorldId } from '../worldGround';
import type { NurseryEnv } from './environment';
import { EARTH_LIFE, type LifeWorld } from './lifeWorld';
import { arcM, tangents, type Nursery } from './nurseries';
import { clamp01, hash32, u01 } from './operators';
import { planetLife } from './planetLife';
import { lifeSitesNear } from './shore';

/** 31 December 2026, 11:00 UTC, on the shared pose clock (s). Never move it once it has passed. */
export const VERDANE_GENESIS_S = 364 * 86400 + 11 * 3600;
export const VERDANE_LIFE: LifeWorld = planetLife('verdane', VERDANE_GENESIS_S);

const q16 = (v: number) => Math.round(clamp01(v) * 16) / 16;

/** Share of its solar day gone (0.5 is noon) at `n` of a planet, at pose time 0. */
export function solarPhaseAt(id: PlanetId, n: Vec3): number {
  const pose = getEarthPoseAt(0);
  const p = planetPose(id, pose);
  const to = [0, 1, 2].map((k) => pose.sun[k] - p.at[k]);
  const along = (v: Vec3) => v[0] * to[0] + v[1] * to[1] + v[2] * to[2];
  // Its ground turns so that the Sun goes towards higher longitudes over it.
  const u = 0.5 + (Math.atan2(along(p.z), along(p.x)) - Math.atan2(n[2], n[0])) / (Math.PI * 2);
  return (Math.round((u - Math.floor(u)) * 1024) / 1024) % 1;
}

/** Mild, shallow water: warmer and brighter towards the equator, rich in what the air gives and poor in what vents do. */
function poolEnv(n: Vec3): NurseryEnv {
  const seed = hash32(VERDANE_LIFE.baseCellId, Math.round(n[0] * 4096), Math.round(n[1] * 4096), Math.round(n[2] * 4096));
  const warm = 1 - Math.abs(n[1]);
  const chem = [0.5, 0.6, 0.4, 0.75, 0.3, 0.25];
  return {
    world: VERDANE_LIFE,
    seed,
    depthM: POOL_DEPTH_M,
    temperature: q16(0.3 + 0.35 * warm),
    latLight: q16(0.45 + 0.5 * warm),
    solarPhase: solarPhaseAt('verdane', n),
    chem: chem.map((c, k) => q16(c + (u01(hash32(seed, k, 0xc4)) - 0.5) * 0.2)),
  };
}

let pools: Nursery[] | null = null;

/** The colony in each of Verdane's pools. */
export function getVerdaneLife(): readonly Nursery[] {
  return pools ??= VERDANE_POOLS.map(({ id, n, level }) => {
    const [e1, e2] = tangents(n);
    return { id, home: n, e1, e2, env: poolEnv(n), nearVillage: false, waterR: PLANETS.verdane.radius + level };
  });
}

/** The life of the world you are on: every place within `radiusM` of `n` in that world's frame, nearest first, and what its clock counts from. */
export function lifeOn(world: LandWorldId, n: Vec3, radiusM: number): { near: Nursery[]; life: LifeWorld } {
  if (world === 'earth') return { near: lifeSitesNear(n, radiusM), life: EARTH_LIFE };
  if (world !== 'verdane') return { near: [], life: EARTH_LIFE };
  const off = (s: Nursery) => (arcM(n, s.home) * PLANETS.verdane.radius) / EARTH_RADIUS;
  return { near: getVerdaneLife().filter((s) => off(s) <= radiusM).sort((a, b) => off(a) - off(b)), life: VERDANE_LIFE };
}
