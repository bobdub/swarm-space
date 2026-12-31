/**
 * The newcomers: life that comes ashore on Earth after the first plant and the
 * first walker, chosen by the owner on 31 December 2026 because all land life
 * so far descends from those two and looks alike.
 *
 * On 2 January 2027 some of today's sea life is cut off in tide pools beside
 * its nursery. There it keeps changing at the pace from before the settling
 * (`lifeWorld.ts`), each pool by its own seed, until a body can live on land.
 * Of 96 pools tried in simulation these three gave bodies unlike anything
 * ashore. The sea they left is not touched.
 *
 * Each lands on beaches or meadows of its own (`shore.ts`), so no place, species
 * or name from before changes. As with the first walkers, a landed kind changes
 * fast for two days and then settles.
 *
 * What the pools give is recorded here, and the tests search for it again.
 * Once a landing has passed, never change it: it is that life's history.
 */
import { EPOCH_SECONDS, LIFE_GENESIS_S, SETTLING_EPOCH, LANDING_EPOCH } from './constants';
import type { NurseryEnv } from './environment';
import type { Lander } from './firstWalker';
import { EARTH_LIFE } from './lifeWorld';
import { hash32 } from './operators';

/** The epoch in which the pools are cut off: 2 January 2027, 05:00 UTC. */
export const TIDE_POOL_EPOCH = 4500;
/** Epochs a kind changes fast once ashore, as the first walkers did. */
export const NEWCOMER_FAST_EPOCHS = SETTLING_EPOCH - LANDING_EPOCH;

export interface Newcomer {
  /** Start of its places' ids, and what the map calls it. */
  id: string;
  label: string;
  rooted: boolean;
  /** Which of its nursery's pools it came from. */
  pool: number;
  /** Sets its places' own histories apart from every other's. */
  salt: number;
  lander: Lander;
}

/** In the order they choose their places, which must stay. */
export const NEWCOMERS: readonly Newcomer[] = [
  // From swimmers: the fastest thing on land. 17 January 2027.
  { id: 'runner', label: 'Runners', rooted: false, pool: 3, salt: 0x2b41, lander: {
    nurseryId: 'nursery-15', epoch: 6732, lineageId: 4187440021, speciesId: 760124280, generation: 88949, depth: 184,
    genome: [
      0.3117645062038595, 0.2959977966906426, 0.35352833155817287, 0,
      0.06559053291597433, 1, 1, 0.6476817832442411,
      0.452877994698917, 0.9788538462292963, 0.9015697720902378, 0.865581762510593,
      1, 0.03079277913205522, 0.575324602777453, 0.049856456964959134,
    ],
    traits: [
      0.5758207770086763, 1, 0.8225269295713717, 0.9173191069578392,
      0.6265700954206194, 1, 0.5470034362937728, 0.9610920573565453,
      0, 0.7238847021045717, 0.035229182049335755, 0.6540461304795326,
      0.8900426622242464, 0, 0.4993186489970015, 0.5354240397849597,
    ],
  } },
  // Walks, and lives on light alone. 10 January 2027.
  { id: 'suneater', label: 'Sun-eaters', rooted: false, pool: 4, salt: 0x2b42, lander: {
    nurseryId: 'nursery-34', epoch: 5699, lineageId: 2742332541, speciesId: 3300848401, generation: 75227, depth: 158,
    genome: [
      0.8703589442505306, 0.8990474302457039, 0.8060359343526717, 1,
      0.4523678919944731, 0, 0.8729861780421003, 0.5374496491840586,
      0.3485010824105672, 0.9789612294248307, 0.7014895742110794, 0.6064209013857769,
      0.8302841151017055, 0.14666215774711114, 0.5597886169956993, 0.955300695062238,
    ],
    traits: [
      1, 0.3937125831988523, 0.4957422326868594, 0.9573780186577084,
      0.7588210805042523, 0.5385305834659206, 0.22629473397425298, 0.26461881020874023,
      0.02919986797974984, 0.7221711730604203, 0.2286762539190365, 0.5714134338177734,
      0.4897969462282982, 0.5638357936874985, 0.3240422812207046, 0.5755589611611025,
    ],
  } },
  // Could already take root as the pools were cut off. 2 January 2027.
  { id: 'bloom', label: 'Flowers', rooted: true, pool: 4, salt: 0x2b50, lander: {
    nurseryId: 'nursery-34', epoch: 4501, lineageId: 513565616, speciesId: 2328466230, generation: 59367, depth: 115,
    genome: [
      0.5898093866053329, 0.8590734871532743, 0.7572886286760007, 0.6955590991485675,
      0.5666164379200958, 0.09620878277135177, 0.8090491188453774, 1,
      0.5792758277469209, 0.2591595896009463, 0.4955721994396659, 1,
      0.5784705618723734, 0.10380166292083459, 0.7011194588697004, 0.49844953093045585,
    ],
    traits: [
      0.8506756773210113, 0.643352457443951, 0.08771956062718281, 0.6442559111559123,
      0.2531840326708652, 0.5935142926873055, 0.10970069518167842, 0.07389774737051222,
      0.43638445270718285, 0.47947524568079564, 0.464020547433364, 0.8487567337800043,
      0.7342309991716962, 0.4974334138597069, 0.46170589460844336, 0.21731104687060954,
    ],
  } },
];

/** One of the pools beside a nursery: the same water, its own seed, and no settling. */
export function tidePoolEnvOf(sea: NurseryEnv, pool: number): NurseryEnv {
  return { ...sea, seed: hash32(sea.seed, 0x71de, pool), world: { ...EARTH_LIFE, settlingEpoch: Infinity } };
}

/** Has this kind come ashore by `poseSeconds` on the shared clock? */
export const hasLanded = ({ env }: { env: NurseryEnv }, poseSeconds: number): boolean =>
  poseSeconds >= LIFE_GENESIS_S + (env.founder?.epoch ?? 0) * EPOCH_SECONDS;
