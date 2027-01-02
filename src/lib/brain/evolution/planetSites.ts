/**
 * Where life is on the planets: each has its own first cell, settled in its
 * five pools (`planetPools.ts`). For each pool there are a meadow and a shore,
 * settled as the Earth's are (`shore.ts`) by the first body from any of its
 * pools that can live there, and later the further they are from where that
 * was. Verdane's life began at midnight on New Year's Day 2027 in New Zealand,
 * where the owner lives, Cindra's a day later and Nivara's a day after that.
 *
 * Like the Earth's nurseries they are the same for everyone and nothing is
 * sent. Everything here is part of their history from that moment on.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { recordPoseAt } from '../recordSky';
import { PLANETS, PLANET_IDS, isPlanet, planetPose, type PlanetId } from '../planets';
import { PLANET_POOLS, POOL_DEPTH_M } from '../planetPools';
import type { LandWorldId } from '../worldGround';
import { meadowEnvOf, shoreEnvOf, type NurseryEnv } from './environment';
import type { Lander } from './firstWalker';
import { EARTH_LIFE, type LifeWorld } from './lifeWorld';
import { arcM, tangents, type Nursery } from './nurseries';
import { clamp01, hash32, u01 } from './operators';
import { planetLife } from './planetLife';
import { lifeSitesNear } from './shore';

/** 31 December 2026, 11:00 UTC, on the shared pose clock (s). Never move this or the two below once they have passed. */
export const VERDANE_GENESIS_S = 364 * 86400 + 11 * 3600;
export const CINDRA_GENESIS_S = VERDANE_GENESIS_S + 86400;
export const NIVARA_GENESIS_S = CINDRA_GENESIS_S + 86400;
/**
 * Species on the planets last from their 50th day on (`lineage.ts`): with the Earth's 23 days
 * nothing would have learnt to walk on Verdane or Cindra by then, and after that hardly anything ever would.
 */
export const PLANET_SETTLING_EPOCH = 7200;
const lifeOf = (id: PlanetId, genesisS: number): LifeWorld => ({ ...planetLife(id, genesisS), settlingEpoch: PLANET_SETTLING_EPOCH });
export const CINDRA_LIFE = lifeOf('cindra', CINDRA_GENESIS_S);
export const VERDANE_LIFE = lifeOf('verdane', VERDANE_GENESIS_S);
export const NIVARA_LIFE = lifeOf('nivara', NIVARA_GENESIS_S);
/** Metres land life spreads per epoch, from pool to pool. */
export const PLANET_SPREAD_M = 5;

/** The level ground each pool's shore and meadow stand on, written down like the pools: on Cindra at the foot of the volcano, on Nivara up on the ice. */
const LAND: Readonly<Record<string, { shore: Vec3; meadow: Vec3 }>> = {
  'verdane-pool-1': { shore: [-0.9909, -0.1323, -0.0246], meadow: [-0.9894, -0.1217, 0.0795] },
  'verdane-pool-2': { shore: [0.6967, -0.7127, -0.0818], meadow: [0.6489, -0.7514, -0.1202] },
  'verdane-pool-3': { shore: [0.8988, 0.4383, -0.011], meadow: [0.8968, 0.3977, 0.1938] },
  'verdane-pool-4': { shore: [-0.7294, 0.6822, 0.0512], meadow: [-0.7881, 0.6116, 0.0697] },
  'verdane-pool-5': { shore: [0.5704, 0.1165, 0.8131], meadow: [0.4312, 0.2285, 0.8728] },
  'cindra-pool-1': { shore: [0.5414, 0.8069, -0.2362], meadow: [0.5717, 0.8198, -0.0338] },
  'cindra-pool-2': { shore: [-0.6216, 0.478, 0.6205], meadow: [-0.5642, 0.657, 0.5] },
  'cindra-pool-3': { shore: [-0.0076, -0.8152, -0.5791], meadow: [-0.1399, -0.8892, -0.4356] },
  'cindra-pool-4': { shore: [0.9783, 0, 0.207], meadow: [0.9925, -0.0573, 0.1079] },
  'cindra-pool-5': { shore: [-0.4114, -0.1342, 0.9015], meadow: [-0.657, -0.0006, 0.7539] },
  'nivara-pool-1': { shore: [-0.7957, 0.4467, 0.409], meadow: [-0.8037, 0.3661, 0.469] },
  'nivara-pool-2': { shore: [0.8291, -0.5219, 0.2008], meadow: [0.8534, -0.4619, 0.2416] },
  'nivara-pool-3': { shore: [-0.4651, -0.5702, 0.6772], meadow: [-0.5244, -0.5813, 0.6221] },
  'nivara-pool-4': { shore: [0.9397, 0.3363, 0.062], meadow: [0.9553, 0.2783, 0.1002] },
  'nivara-pool-5': { shore: [-0.8529, 0.1396, -0.503], meadow: [-0.8461, 0.1759, -0.5032] },
};

/**
 * What `findFirstPlant` and `findFirstWalker` find in the pools, recorded as the
 * Earth's are (the tests search again). The first rooted body (a mushroom,
 * but on Nivara a plant) and the first walker come ashore, in 2027 and by UTC, on 12 January and 17 February on
 * Verdane, 19 January and 4 February on Cindra, 12 and 21 January on Nivara.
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

export const CINDRA_FIRST_ROOTED: Lander = {
  nurseryId: 'cindra-pool-3', epoch: 2546, lineageId: 1841994654, speciesId: 1909364718, generation: 33351, depth: 80,
  genome: [
    0.9358806663002853, 1, 0.09927410407323226, 0.1959552935397566,
    0.0763648174661421, 0.5634823306892008, 0.592716305930934, 0.5951992867551643,
    0.5694557452594569, 0.13399841481293362, 0.38130874793431735, 0.45965730197572846,
    0.5705114450897835, 0.798844820789914, 0.6671869971546267, 0.14455947730244692,
  ],
  traits: [
    0.8657265966226897, 0.5406412687990412, 0.7183117541653815, 0.1474990302324079,
    0.29417637140478675, 0.03716118775843785, 0.3489167013493621, 0.8736511081753998,
    0.1261736611255025, 0.08940072875884635, 0.04256406080899394, 0.5176486967509734,
    0.3892709461829226, 0.9379728577481424, 0.2659449205890594, 0.05750851275160062,
  ],
};
export const CINDRA_FIRST_WALKER: Lander = {
  nurseryId: 'cindra-pool-5', epoch: 4924, lineageId: 3665586025, speciesId: 1567124129, generation: 65065, depth: 171,
  genome: [
    0.733796841706543, 0.8936621535200455, 0.9259575131531725, 1,
    0.7250201177289947, 0.3222136097926651, 0.5143577378098096, 1,
    0.5233547661119062, 0.5869720115896907, 0.9401768942153637, 0.753556687353902,
    0.9840681724972304, 0, 1, 0.6556919099358415,
  ],
  traits: [
    0.37811398050205963, 0.3797708194775454, 0.07090643616320122, 1,
    1, 0.961253777888668, 0.6658023458420091, 0.27391593765820954,
    0.49225583497691616, 0.3627382042973191, 1, 0,
    0.2948830337184865, 0.49311596001571967, 0.15833907218720678, 0.6070304127598093,
  ],
};
export const NIVARA_FIRST_ROOTED: Lander = {
  nurseryId: 'nivara-pool-3', epoch: 1456, lineageId: 3408325629, speciesId: 4024800902, generation: 19278, depth: 50,
  genome: [
    0.4219104375532916, 0.570962613840403, 0.1043633352466518, 0.6873360819552817,
    0.6510289160253596, 0.10793380435027142, 0.6628907948341903, 0.4784524228166056,
    0.5994276382894583, 0.284301283075036, 0.0022007379334258864, 0.20482604989543918,
    0.7999031105573343, 0.07600767703798711, 0.41454542150573503, 0.21717458309462717,
  ],
  traits: [
    0.4816014703534949, 0.3034622573117848, 0.9756178390865419, 0.7973434809170269,
    0.15804742497992996, 0.03823940774910199, 0, 0.24538173469362184,
    0.24419366792798478, 0.3544277144004937, 0.06175204499562446, 0.11851934582303263,
    0.4444132883769061, 0.5229334854734377, 0.3832756435474167, 0.44381855899779377,
  ],
};
export const NIVARA_FIRST_WALKER: Lander = {
  nurseryId: 'nivara-pool-1', epoch: 2719, lineageId: 2757327601, speciesId: 3943202352, generation: 35705, depth: 91,
  genome: [
    0.5415559540265178, 0.737811991528358, 0.7766960732729954, 0.27977416470478267,
    0.9690228681796028, 0.9787145946579964, 0.556218211262887, 0.8590332928388066,
    0.3792402983247053, 0.6021680574742856, 0.7622530933422904, 0.9812713861002957,
    0.3050682337150643, 0.6353736367546402, 1, 0.66867449749145,
  ],
  traits: [
    0.9159022964455876, 0.5888901335362424, 0.9708578901288701, 0.6823612231019702,
    0.5478796584929845, 0.46315965594003994, 1, 0.6990428915568668,
    0.760639754024307, 0.03668205221402243, 0.22699405284423674, 0.8201340895931054,
    0.22857913491519585, 0.16497074639393258, 0.1267028384391604, 0.037749547671978315,
  ],
};

const q16 = (v: number) => Math.round(clamp01(v) * 16) / 16;

/** Share of its solar day gone (0.5 is noon) at `n` of a planet, at pose time 0. */
export function solarPhaseAt(id: PlanetId, n: Vec3): number {
  const pose = recordPoseAt(0);
  const p = planetPose(id, pose);
  const to = [0, 1, 2].map((k) => pose.sun[k] - p.at[k]);
  const along = (v: Vec3) => v[0] * to[0] + v[1] * to[1] + v[2] * to[2];
  // Its ground turns so that the Sun goes towards higher longitudes over it.
  const u = 0.5 + (Math.atan2(along(p.z), along(p.x)) - Math.atan2(n[2], n[0])) / (Math.PI * 2);
  return (Math.round((u - Math.floor(u)) * 1024) / 1024) % 1;
}

/** What a pool offers: its warmth and noon light at `warm` (0 at a pole, 1 on the equator), and [H, C, N, O, P, S]. */
interface Water { temperature(warm: number): number; light(warm: number): number; chem: readonly number[] }
const WATER: Readonly<Record<PlanetId, Water>> = {
  // Heated from below, so as hot everywhere: near all that a bare first cell can bear. Rich in what vents give.
  cindra: { temperature: () => 0.8125, light: (warm) => 0.6 + 0.35 * warm, chem: [0.65, 0.5, 0.35, 0.55, 0.5, 0.6] },
  // Mild: warmer towards the equator, rich in what the air gives and poor in what vents do.
  verdane: { temperature: (warm) => 0.3 + 0.35 * warm, light: (warm) => 0.45 + 0.5 * warm, chem: [0.5, 0.6, 0.4, 0.75, 0.3, 0.25] },
  // Just melted, so as cold everywhere, and dim: the furthest from the Sun, between walls of ice.
  nivara: { temperature: () => 0.1875, light: (warm) => 0.4 + 0.3 * warm, chem: [0.45, 0.45, 0.35, 0.7, 0.35, 0.25] },
};

interface PlanetSetup { life: LifeWorld; firstRooted: Lander; firstWalker: Lander }
export const PLANET_LIFE: Readonly<Record<PlanetId, PlanetSetup>> = {
  cindra: { life: CINDRA_LIFE, firstRooted: CINDRA_FIRST_ROOTED, firstWalker: CINDRA_FIRST_WALKER },
  verdane: { life: VERDANE_LIFE, firstRooted: VERDANE_FIRST_ROOTED, firstWalker: VERDANE_FIRST_WALKER },
  nivara: { life: NIVARA_LIFE, firstRooted: NIVARA_FIRST_ROOTED, firstWalker: NIVARA_FIRST_WALKER },
};

function poolEnv(id: PlanetId, n: Vec3): NurseryEnv {
  const world = PLANET_LIFE[id].life;
  const seed = hash32(world.baseCellId, Math.round(n[0] * 4096), Math.round(n[1] * 4096), Math.round(n[2] * 4096));
  const warm = 1 - Math.abs(n[1]);
  const { temperature, light, chem } = WATER[id];
  return {
    world,
    seed,
    depthM: POOL_DEPTH_M,
    temperature: q16(temperature(warm)),
    latLight: q16(light(warm)),
    solarPhase: solarPhaseAt(id, n),
    chem: chem.map((c, k) => q16(c + (u01(hash32(seed, k, 0xc4)) - 0.5) * 0.2)),
  };
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** Metres over a planet's ground. */
const apart = (id: PlanetId, a: Vec3, b: Vec3) => (arcM(a, b) * PLANETS[id].radius) / EARTH_RADIUS;

const pools: Partial<Record<PlanetId, Nursery[]>> = {};
const land: Partial<Record<PlanetId, Nursery[]>> = {};

const siteAt = (planet: PlanetId, id: string, home: Vec3, env: NurseryEnv, water: number): Nursery => {
  const [e1, e2] = tangents(home);
  const { radius, globe } = PLANETS[planet];
  return { id, home, e1, e2, env, nearVillage: false, on: { id: planet, radius, groundAt: globe.groundAt, water } };
};

/** The colony in each of a planet's pools. */
export function getPoolLife(planet: PlanetId): readonly Nursery[] {
  return pools[planet] ??= PLANET_POOLS[planet].map(({ id, n, level }) => siteAt(planet, id, n, poolEnv(planet, n), level));
}

/** The meadow and the shore of each pool, each settled when the first of its kind has come that far. */
export function getLandLife(planet: PlanetId): readonly Nursery[] {
  const { firstRooted, firstWalker } = PLANET_LIFE[planet];
  const settle = (kind: 'shore' | 'meadow', first: Lander, envOf: typeof shoreEnvOf) => getPoolLife(planet).map((sea) => {
    const home = unit(LAND[sea.id][kind]);
    const from = unit(LAND[first.nurseryId][kind]);
    const epoch = first.epoch + Math.ceil(apart(planet, from, home) / PLANET_SPREAD_M);
    return siteAt(planet, `${kind}-${sea.id}`, home, envOf(sea.env, { ...first, epoch }), sea.on!.water);
  });
  return land[planet] ??= [...settle('meadow', firstRooted, meadowEnvOf), ...settle('shore', firstWalker, shoreEnvOf)];
}

/** Every place with life on one planet. */
export const getPlanetLife = (planet: PlanetId): readonly Nursery[] => [...getPoolLife(planet), ...getLandLife(planet)];
/** Every place with life on any of them. */
export const getAllPlanetLife = (): readonly Nursery[] => PLANET_IDS.flatMap(getPlanetLife);

/** The life of the world you are on: every place within `radiusM` of `n` in that world's frame, nearest first, and what its clock counts from. */
export function lifeOn(world: LandWorldId, n: Vec3, radiusM: number): { near: Nursery[]; life: LifeWorld } {
  if (world === 'earth') return { near: lifeSitesNear(n, radiusM), life: EARTH_LIFE };
  if (!isPlanet(world)) return { near: [], life: EARTH_LIFE };
  const far = (s: Nursery) => apart(world, n, s.home);
  const near = getPlanetLife(world).filter((s) => far(s) <= radiusM).sort((a, b) => far(a) - far(b));
  return { near, life: PLANET_LIFE[world].life };
}
