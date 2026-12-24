/**
 * Who mined MINTME belongs to. Each device divides its own work: it logs in to
 * the pool as one receiving address at a time and moves between them so the
 * hashes done for each match the shares below. The pool then pays every address
 * directly, so no wallet has to collect the coins and pass them on.
 */
export type SplitRole = "owner" | "peer" | "community";

/** Percent of a connected peer's work. The owner's own device keeps the peer share. */
export const MINTME_SPLIT_PERCENT: Record<SplitRole, number> = { owner: 85, peer: 10, community: 5 };
/** Time spent on one address before the split is looked at again. */
export const MINTME_SPLIT_SEGMENT_MS = 10 * 60_000;

export interface PayoutRoute { role: SplitRole; address: string; percent: number }
/** Hashes done so far for each role. */
export type SplitTally = Record<SplitRole, number>;

export function isPayoutAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value);
}

/** `owner` owns the server mined through; `miner` is the member whose device does the work. */
export function payoutRoutes(owner: string, miner: string, community: string): PayoutRoute[] {
  const own = owner.toLowerCase() === miner.toLowerCase();
  const { owner: ownerPercent, peer, community: communityPercent } = MINTME_SPLIT_PERCENT;
  return [
    { role: "owner", address: owner, percent: own ? ownerPercent + peer : ownerPercent },
    ...(own ? [] : [{ role: "peer" as const, address: miner, percent: peer }]),
    { role: "community", address: community, percent: communityPercent },
  ];
}

/** The route furthest behind its share; the server owner's comes first when all are level. */
export function nextRoute(routes: readonly PayoutRoute[], tally: SplitTally): PayoutRoute {
  const total = routes.reduce((sum, route) => sum + tally[route.role], 0);
  const behind = (route: PayoutRoute) => total * route.percent / 100 - tally[route.role];
  return routes.reduce((best, route) => (behind(route) > behind(best) ? route : best));
}

const KEY = "swarm-mintme-split-v1";
const empty = (): SplitTally => ({ owner: 0, peer: 0, community: 0 });

/** Kept between visits, so short sessions still add up to the right shares. Starts again for another server owner. */
export function loadSplitTally(owner: string): SplitTally {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const tally = saved?.owner === owner.toLowerCase() ? saved.tally : null;
    if (tally && (["owner", "peer", "community"] as const).every((r) => Number.isFinite(tally[r]) && tally[r] >= 0)) return tally;
  } catch { /* start again */ }
  return empty();
}

export function saveSplitTally(owner: string, tally: SplitTally): void {
  try { localStorage.setItem(KEY, JSON.stringify({ owner: owner.toLowerCase(), tally })); } catch { /* this visit only */ }
}
