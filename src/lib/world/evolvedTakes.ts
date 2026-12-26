/** What this account took of evolved life (`evolvedHarvest.ts`), as it is stored and joined with its other devices'. */
import { AccountKept } from '@/lib/account/accountKept';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S } from '@/lib/brain/evolution/constants';

/** As stored: by epoch, since two devices don't pass from one to the next at the same moment. */
export type Takes = Record<string, { gone: string[]; rest: string[] }>;

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])].sort();

/** The epoch on screen, or -1 before any was. */
let shown = -1;
export const shownEpoch = (): number => shown;
export function showEpoch(epoch: number): void { shown = epoch; }
const epochByClock = () => Math.floor((getEarthPoseTime() - LIFE_GENESIS_S) / EPOCH_SECONDS);
export const liveEpoch = (): number => (shown >= 0 ? shown : epochByClock());

export const evolvedTakes = new AccountKept<Takes>({
  key: 'brain-evolved-takes-v1',
  empty: {},
  read: (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    // One epoch alone, as it was kept before.
    const old = raw as { epoch?: unknown; gone?: unknown; rest?: unknown };
    const all = Number.isInteger(old.epoch) ? { [String(old.epoch)]: old } : raw as Record<string, { gone?: unknown; rest?: unknown } | null>;
    return Object.fromEntries(Object.entries(all).filter(([epoch, t]) => /^\d+$/.test(epoch) && t)
      .map(([epoch, t]) => [epoch, { gone: strings(t!.gone), rest: strings(t!.rest) }]));
  },
  // What was taken in an earlier epoch has grown back. By the shared clock alone: the epoch on screen may be long past.
  join: (a, b) => {
    const live = epochByClock();
    const both = Object.keys({ ...a, ...b }).filter((epoch) => Math.abs(Number(epoch) - live) <= 1);
    return Object.fromEntries(both.map((epoch) => [epoch, { gone: union(a[epoch]?.gone, b[epoch]?.gone), rest: union(a[epoch]?.rest, b[epoch]?.rest) }]));
  },
});
