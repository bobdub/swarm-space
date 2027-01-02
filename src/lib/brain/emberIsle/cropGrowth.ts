/**
 * cropGrowth — the crops of Ember's Brew live. Each plant comes up from seed,
 * ripens in the time the villagers' gardens take (`npc/villageGarden.ts`),
 * stands ripe for some days, dies, and its own seed comes up in its place: by
 * the shared clock, each plant in its own time, so a field is the same for
 * everyone. A Bucket picks a ripe one, which then grows again from seed for
 * the player who picked it, on all of their devices, like any small wild
 * plant (`nature/wildTaken.ts`). A bush stays, and only its berries grow back.
 */
import { AccountKept } from '@/lib/account/accountKept';
import { networkNow } from '@/lib/time/networkClock';
import { GAME_DAY_SECONDS, type Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { hash01 } from '../npc/npcIdentity';
import { emberCrops, type CropKind } from './emberCrops';
import { emberMetres } from './emberIslePlan';

/** What a Bucket gets from each, and what it is called. Bushes and bricks are not picked. */
export const CROP_YIELD = {
  corn: { kind: 'food', says: 'Food', name: 'corn' },
  wheat: { kind: 'food', says: 'Food', name: 'wheat' },
  pumpkin: { kind: 'food', says: 'Food', name: 'a pumpkin' },
  blueberry: { kind: 'food', says: 'Food', name: 'blueberries' },
  tobacco: { kind: 'fibre', says: 'Fibre', name: 'tobacco leaf' },
  tuft: { kind: 'fibre', says: 'Fibre', name: 'grass' },
} as const satisfies Partial<Record<CropKind, { kind: string; says: string; name: string }>>;
export type LivingCrop = keyof typeof CROP_YIELD;
export const LIVING_CROPS = Object.keys(CROP_YIELD) as LivingCrop[];

/** Solar hours from seed to ripe, as in the villagers' gardens (tested): the tools need not load the village for it. */
export const CROP_GROW_H = 14;
const DAY_MS = GAME_DAY_SECONDS * 1000;
export const CROP_GROW_MS = Math.round((CROP_GROW_H / 24) * DAY_MS);
/** From one seed to the next. */
export const CROP_LIFE_MS = Math.round(6 * DAY_MS);
/** As far as a Bucket reaches a flower (m), and the highest over the ground one can stand to it. */
const REACH_M = 2.8, REACH_UP_M = 2;

type Picked = Record<string, number>;
/** Only plants that stand there: their number is the limit, so no pick is forgotten before the plant has grown back. */
function isPlant(id: string): boolean {
  const [kind, i] = id.split(':');
  return LIVING_CROPS.includes(kind as LivingCrop) && String(Number(i)) === i && emberCrops()[kind as LivingCrop][Number(i)] !== undefined;
}
/** Plant → when this player picked it, by the network clock. */
export const cropsPicked = new AccountKept<Picked>({
  key: 'brain.emberCropsPicked.v1',
  empty: {},
  read: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([id, at]) => isPlant(id) && Number.isFinite(at))) as Picked : null),
  join: (a, b) => {
    const now = networkNow();
    const all: Picked = { ...a };
    for (const [id, at] of Object.entries(b)) if (!(all[id] >= at)) all[id] = at;
    return Object.fromEntries(Object.entries(all).filter(([, at]) => now - at <= CROP_GROW_MS && at <= now + 60_000));
  },
});

const cropId = (kind: LivingCrop, i: number) => `${kind}:${i}`;
const starts = new Map<LivingCrop, Float64Array>();
/** When in its life each plant of a kind is at time 0 (ms). */
function startsOf(kind: LivingCrop): Float64Array {
  let s = starts.get(kind);
  if (!s) starts.set(kind, s = Float64Array.from(emberCrops()[kind], (_, i) => hash01(`crop:${kind}:${i}`) * CROP_LIFE_MS));
  return s;
}

/** How far plant `i` of a kind has grown: 0 a seed, 1 ripe. */
export function cropGrowth(kind: LivingCrop, i: number, now = networkNow()): number {
  const age = (now + startsOf(kind)[i]) % CROP_LIFE_MS;
  const picked = cropsPicked.now()[cropId(kind, i)];
  return Math.min(1, age / CROP_GROW_MS, picked === undefined ? 1 : Math.max(0, now - picked) / CROP_GROW_MS);
}

export interface CropInReach { kind: LivingCrop; i: number; ripe: boolean }

/** The nearest ripe plant to someone `height` metres over sea level at `n`, or the nearest that still grows when none is ripe. */
export function cropInReach(n: Vec3, height: number, now = networkNow()): CropInReach | null {
  const m = emberMetres(n);
  if (!m || Math.abs(height - groundElevationAt(n)) > REACH_UP_M) return null;
  let best: (CropInReach & { d: number }) | null = null;
  for (const kind of LIVING_CROPS) for (const [i, c] of emberCrops()[kind].entries()) {
    const d = Math.hypot(c.x - m[0], c.z - m[1]);
    if (d > REACH_M || (best && best.ripe && d >= best.d)) continue;
    const ripe = cropGrowth(kind, i, now) >= 1;
    if (!best || (ripe && !best.ripe) || (ripe === best.ripe && d < best.d)) best = { kind, i, ripe, d };
  }
  return best;
}

export function pickCrop({ kind, i }: Pick<CropInReach, 'kind' | 'i'>, now = networkNow()): void {
  cropsPicked.add({ [cropId(kind, i)]: now });
}
