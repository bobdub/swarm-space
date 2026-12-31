/**
 * Where life is on the planets: for now Verdane, whose first cell settled its
 * pools. Beside each pool are a meadow and a shore, settled as the Earth's are
 * (`shore.ts`) by the first body from any pool that can live there; the cliffs
 * make its kind slow to reach the other pools. Its first epoch is midnight on New Year's Day 2027
 * in New Zealand, where the owner lives.
 *
 * Like the Earth's nurseries they are the same for everyone and nothing is
 * sent. Everything here is part of their history from that moment on.
 */
import { EARTH_RADIUS, getEarthPoseAt, type Vec3 } from '../earth';
import { PLANETS, planetPose, type PlanetId } from '../planets';
import { POOL_DEPTH_M, VERDANE_POOLS } from '../verdanePools';
import type { LandWorldId } from '../worldGround';
import { meadowEnvOf, shoreEnvOf, type NurseryEnv } from './environment';
import type { Lander } from './firstWalker';
import { EARTH_LIFE, type LifeWorld } from './lifeWorld';
import { arcM, tangents, type Nursery } from './nurseries';
import { clamp01, hash32, u01 } from './operators';
import { planetLife } from './planetLife';
import { lifeSitesNear } from './shore';

/** 31 December 2026, 11:00 UTC, on the shared pose clock (s). Never move it once it has passed. */
export const VERDANE_GENESIS_S = 364 * 86400 + 11 * 3600;
/**
 * Its species last from its 50th day on (`lineage.ts`): with the Earth's 23 days nothing
 * would have learnt to walk by then, and after that hardly anything ever would.
 */
export const VERDANE_SETTLING_EPOCH = 7200;
export const VERDANE_LIFE: LifeWorld = { ...planetLife('verdane', VERDANE_GENESIS_S), settlingEpoch: VERDANE_SETTLING_EPOCH };
/** Metres its land life spreads per epoch, from pool to pool. */
export const VERDANE_SPREAD_M = 5;

/** The level ground each pool's shore and meadow stand on, written down like the pools. */
const LAND: Readonly<Record<string, { shore: Vec3; meadow: Vec3 }>> = {
  'verdane-pool-1': { shore: [-0.9909, -0.1323, -0.0246], meadow: [-0.9894, -0.1217, 0.0795] },
  'verdane-pool-2': { shore: [0.6967, -0.7127, -0.0818], meadow: [0.6489, -0.7514, -0.1202] },
  'verdane-pool-3': { shore: [0.8988, 0.4383, -0.011], meadow: [0.8968, 0.3977, 0.1938] },
  'verdane-pool-4': { shore: [-0.7294, 0.6822, 0.0512], meadow: [-0.7881, 0.6116, 0.0697] },
  'verdane-pool-5': { shore: [0.5704, 0.1165, 0.8131], meadow: [0.4312, 0.2285, 0.8728] },
};

/**
 * What `findFirstPlant` and `findFirstWalker` find in the pools, recorded as the
 * Earth's are (the tests search again). The first rooted body comes ashore on
 * 12 January 2027, the first walker on 17 February.
 */
export const VERDANE_FIRST_ROOTED: Lander = {
  nurseryId: 'verdane-pool-2', epoch: 1769, lineageId: 1749997064, speciesId: 2305388524, generation: 23082, depth: 66,
  genome: [
    1, 1, 0.5076460796906899, 0.21134527232371075,
    0.22766220176127772, 0.7061172954102914, 0.7076459781851268, 0.07478513339039233,
    0.3933119466653209, 0.18343558015679542, 0.049625117199919494, 0.12905193693688186,
    0, 0.18593069232977977, 0.7777761645237447, 0.7406948082958509,
  ],
  traits: [
    0.44971421636849745, 0.743464025765858, 1, 0.9762565664954496,
    0.38254991138160027, 0.5458046638447953, 0.7757877345522278, 0,
    0.3700172773359202, 0.651484744689268, 0.008094580370817431, 0.12531631887936634,
    0, 0.18576077049354944, 0.650257561121929, 0.8483636152028424,
  ],
};
export const VERDANE_FIRST_WALKER: Lander = {
  nurseryId: 'verdane-pool-2', epoch: 6912, lineageId: 3854619014, speciesId: 2581674017, generation: 91288, depth: 228,
  genome: [
    0.661146406042109, 0.8588351439179859, 0.31702132255722115, 0.15089935172784105,
    0, 0.42564171435895026, 0.523525197124054, 0.11848326656725973,
    0.5716569042068608, 0.8882997251583263, 0.8442903772610659, 0.6303213542528622,
    0.4019246592049209, 0.035645899571871115, 0.03672136728343356, 0.555292984146075,
  ],
  traits: [
    0.6248621360242376, 0.5211540774793338, 0.7668663286028352, 0.7038351609897002,
    0.13269055703595972, 0, 0.5716623778525779, 0.1346549699910849,
    0.09877964416462863, 0.984007390959179, 0.5675140778989589, 0,
    0.364366979393385, 0, 0.9748240690674309, 0.8250163913478434,
  ],
};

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

const unit = (v: Vec3): Vec3 => {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** Metres over Verdane's ground. */
const apart = (a: Vec3, b: Vec3) => (arcM(a, b) * PLANETS.verdane.radius) / EARTH_RADIUS;

let pools: Nursery[] | null = null;
let land: Nursery[] | null = null;

const siteAt = (id: string, home: Vec3, env: NurseryEnv, water: number): Nursery => {
  const [e1, e2] = tangents(home);
  const { radius, globe } = PLANETS.verdane;
  return { id, home, e1, e2, env, nearVillage: false, on: { id: 'verdane', radius, groundAt: globe.groundAt, water } };
};

/** The colony in each of Verdane's pools. */
export function getVerdanePoolLife(): readonly Nursery[] {
  return pools ??= VERDANE_POOLS.map(({ id, n, level }) => siteAt(id, n, poolEnv(n), level));
}

/** The meadow and the shore beside each pool, each settled when the first of its kind has come that far. */
export function getVerdaneLandLife(): readonly Nursery[] {
  if (land) return land;
  const seas = getVerdanePoolLife();
  const settle = (kind: 'shore' | 'meadow', first: Lander, envOf: typeof shoreEnvOf) => seas.map((sea) => {
    const home = unit(LAND[sea.id][kind]);
    const from = unit(LAND[first.nurseryId][kind]);
    const epoch = first.epoch + Math.ceil(apart(from, home) / VERDANE_SPREAD_M);
    return siteAt(`${kind}-${sea.id}`, home, envOf(sea.env, { ...first, epoch }), sea.on!.water);
  });
  return land = [...settle('meadow', VERDANE_FIRST_ROOTED, meadowEnvOf), ...settle('shore', VERDANE_FIRST_WALKER, shoreEnvOf)];
}

/** Every place with life on a planet. */
export const getPlanetLife = (): readonly Nursery[] => [...getVerdanePoolLife(), ...getVerdaneLandLife()];

/** The life of the world you are on: every place within `radiusM` of `n` in that world's frame, nearest first, and what its clock counts from. */
export function lifeOn(world: LandWorldId, n: Vec3, radiusM: number): { near: Nursery[]; life: LifeWorld } {
  if (world === 'earth') return { near: lifeSitesNear(n, radiusM), life: EARTH_LIFE };
  if (world !== 'verdane') return { near: [], life: EARTH_LIFE };
  const near = getPlanetLife().filter((s) => apart(n, s.home) <= radiusM).sort((a, b) => apart(n, a.home) - apart(n, b.home));
  return { near, life: VERDANE_LIFE };
}
