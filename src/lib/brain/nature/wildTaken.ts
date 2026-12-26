/** The small wild things this account took (`wildLand.ts`), the same on all of its devices. */
import { AccountKept } from '@/lib/account/accountKept';
import { networkNow } from '@/lib/time/networkClock';

/** Gathered grass and flowers, and broken boulders, grow back after this long. */
export const WILD_REGROW_MS: Record<'grass' | 'flower' | 'stone', number> = {
  grass: 15 * 60_000,
  flower: 20 * 60_000,
  stone: 45 * 60_000,
};
const TAKEN_CAP = 4000;

type Taken = Record<string, number>;
/** Body id → when this player took it (gathered or broke it), on any of their devices. By the network clock, which those share. */
export const wildTaken = new AccountKept<Taken>({
  key: 'brain.wildTaken.v1',
  empty: {},
  read: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([, at]) => Number.isFinite(at))) as Taken : null),
  join: (a, b) => {
    const now = networkNow();
    const all: Taken = { ...a };
    for (const [id, at] of Object.entries(b)) if (!(all[id] >= at)) all[id] = at;
    // The newest, without those grown back or dated ahead; in one order, so two devices' copies look alike.
    return Object.fromEntries(Object.entries(all).filter(([, at]) => now - at <= WILD_REGROW_MS.stone && at <= now + 60_000)
      .sort(([ka, x], [kb, y]) => y - x || (ka < kb ? -1 : 1)).slice(0, TAKEN_CAP));
  },
});
