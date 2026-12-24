/**
 * standVaults: which vault a Trading Stand trades from.
 *
 * A stand's stock, SWARM, Credits and tokens sit on the ledger at the vault
 * named after the stand (`stand:<placementId>`). Deleting the stand moves
 * nothing, so everything it held is still there. When its owner builds
 * another stand, that stand takes the closed vault over: its placement record
 * carries the vault's id as `standVaultId`, and every peer trades on that
 * vault. No ledger entry is written, so what comes back is exactly what was
 * left, entries still awaiting a block included.
 *
 * A vault belongs to whoever first put something in it (only a stand's owner
 * can stock or fund it), so a stand naming someone else's vault is ignored.
 */
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { TRADING_STAND_ID } from '@/lib/brain/prefabHouseCatalog';
import {
  TRADING_STAND_EVENT,
  localStandTotals,
  standLockFor,
  standStock,
  standVaultScope,
  type StandScope,
} from './tradingStandStore';

interface VaultChain {
  getChain(): SwarmBlock[];
  getPendingTransactions(): SwarmTransaction[];
  getBalance(address: string): number;
}

export interface StandRef { placementId: string; ownerId: string; ownerName?: string }

export interface StandVaultUse {
  /** Who first stocked or funded the vault. */
  founder: string | null;
  /** Every stand that has traded from it, as far as the ledger names them. */
  standIds: Set<string>;
}

const VAULT_KEY_PREFIX = 'stand:';

/** Every stand vault the ledger mentions (mined, then this device's unmined entries), by vault id. */
export function standVaultUses(chain: Pick<VaultChain, 'getChain' | 'getPendingTransactions'>): Map<string, StandVaultUse> {
  const uses = new Map<string, StandVaultUse>();
  const step = (tx: SwarmTransaction) => {
    const m = (tx.meta ?? {}) as Record<string, unknown>;
    if (!m.tradingStand || typeof m.standKey !== 'string' || !m.standKey.startsWith(VAULT_KEY_PREFIX)) return;
    const vaultId = m.standKey.slice(VAULT_KEY_PREFIX.length);
    if (!vaultId) return;
    let use = uses.get(vaultId);
    if (!use) { use = { founder: null, standIds: new Set() }; uses.set(vaultId, use); }
    if (typeof m.standId === 'string') use.standIds.add(m.standId);
    if (!use.founder && m.direction === 'donation' && tx.to === standVaultScope(vaultId).address) use.founder = tx.from;
  };
  for (const block of chain.getChain()) for (const tx of block.transactions ?? []) step(tx);
  for (const tx of chain.getPendingTransactions()) step(tx);
  return uses;
}

function holdsAnything(chain: VaultChain, vaultId: string): boolean {
  const { address } = standVaultScope(vaultId);
  if (chain.getBalance(address) > 0) return true;
  const totals = localStandTotals(chain, address);
  return totals.credits > 0
    || [...totals.tokens.values()].some((n) => n > 0)
    || Object.values(standStock(totals)).some((n) => (n ?? 0) > 0);
}

/**
 * The closed vault a new stand of `ownerId` takes over: theirs, not empty, no
 * standing stand trades from it, and every stand that did is known here to be
 * deleted. The one closed last comes back first, so rebuilding two stands
 * brings back both.
 */
export function closedVaultFor(
  chain: VaultChain,
  ownerId: string,
  inUse: ReadonlySet<string>,
  deletedAt: ReadonlyMap<string, number>,
): string | null {
  let best: { vaultId: string; at: number } | null = null;
  for (const [vaultId, use] of standVaultUses(chain)) {
    if (use.founder !== ownerId || inUse.has(vaultId)) continue;
    const stands = [vaultId, ...use.standIds];
    if (stands.some((id) => !deletedAt.has(id))) continue;
    const at = Math.max(...stands.map((id) => deletedAt.get(id) ?? 0));
    if ((best && best.at >= at) || !holdsAnything(chain, vaultId)) continue;
    best = { vaultId, at };
  }
  return best?.vaultId ?? null;
}

async function readyChain() {
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

/** The vault this stand trades from: the one it took over, else its own. */
export async function currentStandVault(stand: StandRef): Promise<StandScope> {
  const { listAllPlacementRecords } = await import('@/lib/world/worldPlacementsStore');
  const taken = listAllPlacementRecords().find((r) => r.placementId === stand.placementId)?.standVaultId;
  if (typeof taken === 'string' && taken && taken !== stand.placementId) {
    // Until the vault's entries have synced its founder is unknown; the claim
    // stands, because an unknown vault is also an empty one here.
    const founder = standVaultUses(await readyChain()).get(taken)?.founder;
    if (!founder || founder === stand.ownerId) return standVaultScope(taken, stand.ownerName);
  }
  return standVaultScope(stand.placementId, stand.ownerName);
}

// One at a time, so two stands raised together never take the same vault.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Give the signed-in owner's stand what their last deleted stand held.
 * Does nothing for a stand that already has a vault in use. Returns true when
 * a vault was taken over. Safe to call again at any time.
 */
export function restoreClosedStand(placementId: string): Promise<boolean> {
  const run = queue.then(() => takeOverClosedVault(placementId));
  queue = run.catch(() => undefined);
  return run;
}

async function takeOverClosedVault(placementId: string): Promise<boolean> {
  const [{ getCurrentUser }, placements, { withCreatorMarketOperation }] = await Promise.all([
    import('@/lib/auth'),
    import('@/lib/world/worldPlacementsStore'),
    import('@/lib/blockchain/creatorMarketOperation'),
  ]);
  const ownStand = () => {
    const ownerId = getCurrentUser()?.id;
    const rec = placements.listAllPlacementRecords().find((r) => r.placementId === placementId);
    return ownerId && rec && rec.prefabId === TRADING_STAND_ID && rec.actorId === ownerId && !rec.standVaultId ? rec : null;
  };
  if (!ownStand()) return false;
  const own = standVaultScope(placementId);
  // The stand's own lock: it is never stocked or funded while its vault changes.
  return withCreatorMarketOperation(standLockFor(own), async () => {
    const [chain, deletedAt] = await Promise.all([readyChain(), placements.deletedPlacementTimes()]);
    const rec = ownStand();
    if (!rec || standVaultUses(chain).has(placementId) || holdsAnything(chain, placementId)) return false;
    const inUse = new Set(placements.listAllPlacementRecords()
      .filter((r) => r.prefabId === TRADING_STAND_ID)
      .map((r) => r.standVaultId ?? r.placementId));
    const vaultId = closedVaultFor(chain, rec.actorId, inUse, deletedAt);
    if (!vaultId || !(await placements.patchLocalPlacementMeta(placementId, { standVaultId: vaultId }))) return false;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TRADING_STAND_EVENT, { detail: { key: standVaultScope(vaultId).key } }));
    }
    return true;
  });
}
