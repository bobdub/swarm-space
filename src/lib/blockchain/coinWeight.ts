/**
 * What a sealed coin weighs, in MB.
 *
 *   ℓ      sealed data in MB, fixed when the coin is sealed (Lmin)
 *   𝒟u     one hand-over: transfer time ÷ ℓ, in seconds per MB
 *   ē(n)   ē(n−1) + (𝒟u − ē(n−1)) ÷ n, its average as the coin changes hands
 *   weight ℓ × ē ÷ (the same average over the coins this device has received)
 *
 * It never weighs less than its data. The most time can add is Lmax, from
 * bobdub's media coin test: 200 MB took 10 to 15 minutes to arrive and be put
 * together, so a hand-over slower than 15 minutes per 200 MB counts as that,
 * and the middle of the two is where the average starts.
 *
 * Times are what devices say of themselves. Nothing is paid by them.
 */
export const COIN_WEIGHT_MB = 1_000_000;
/** Seconds per MB of the slowest hand-over that counts (Lmax). */
export const SLOWEST_PACE = (15 * 60) / 200;
/** Where the average over all coins starts, before any was received. */
export const STARTING_PACE = (12.5 * 60) / 200;
/** Below this a time says more about the link's greeting than about the coin. */
const MIN_TIMED_BYTES = COIN_WEIGHT_MB;

/** Hand-overs of a coin that were timed, and their average pace. */
export interface CoinTravel {
  n: number;
  /** Seconds per MB. */
  pace: number;
}

/** A coin's travel after one more hand-over. */
export function addHandover(travel: CoinTravel | undefined, bytes: number, seconds: number): CoinTravel | undefined {
  if (!(bytes >= MIN_TIMED_BYTES) || !Number.isFinite(seconds) || seconds < 0) return travel;
  const pace = Math.min(SLOWEST_PACE, seconds / (bytes / COIN_WEIGHT_MB));
  const n = (travel?.n ?? 0) + 1;
  const before = travel?.pace ?? 0;
  return { n, pace: before + (pace - before) / n };
}

/** Travel as a peer states it, or nothing: it can't have been timed more often than it was handed over. */
export function readTravel(value: unknown, handovers: number): CoinTravel | undefined {
  const { n, pace } = (value ?? {}) as Partial<CoinTravel>;
  if (!Number.isInteger(n) || n! < 1 || n! > handovers) return undefined;
  return Number.isFinite(pace) && pace! >= 0 && pace! <= SLOWEST_PACE ? { n: n!, pace: pace! } : undefined;
}

/** Average pace over many coins, each counted once, starting from bobdub's test. */
export function averagePace(coins: Iterable<{ travel?: CoinTravel }>): number {
  let n = 1;
  let pace = STARTING_PACE;
  for (const { travel } of coins) {
    if (!travel) continue;
    n++;
    pace += (travel.pace - pace) / n;
  }
  return pace;
}

/** Weight in MB: the sealed data at least, and at most what the slowest hand-over makes of it. */
export function coinWeight(bytes: number, travel?: CoinTravel, average = STARTING_PACE): number {
  if (!(bytes > 0)) return 0;
  const sealed = bytes / COIN_WEIGHT_MB;
  if (!travel || !(average > 0)) return sealed;
  const most = SLOWEST_PACE / STARTING_PACE;
  return sealed * Math.min(most, Math.max(1, travel.pace / average));
}
