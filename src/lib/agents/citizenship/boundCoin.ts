/**
 * A founding coin is bound to its entity for good: it is nobody's to spend,
 * sell, pass on, wrap, engrave, reflect on or burn, in whatever state the
 * entity is. Imports nothing, because the coin code and the store itself ask.
 */
const VAULT_PREFIX = 'vault:citizen:';

export const citizenVault = (entityId: string): string => `${VAULT_PREFIX}${entityId}`;

/** What the ledger calls the transfer of a founding coin, and an entity's daily sign of life. */
export const FOUNDING_KIND = 'citizenship';
export const PRESENCE_KIND = 'citizen_presence';
export const isCitizenEntry = (tx: { type: string; meta?: Record<string, unknown> }): boolean =>
  tx.type === 'coin_transfer' && (tx.meta?.kind === FOUNDING_KIND || tx.meta?.kind === PRESENCE_KIND);

interface CoinLike { coinId?: string; citizenship?: unknown; vaultAddress?: string }

export const isCitizenCoin = (coin: CoinLike | null | undefined): boolean =>
  !!coin && (coin.citizenship !== undefined || !!coin.vaultAddress?.startsWith(VAULT_PREFIX));

export const BOUND_COIN = "This is an entity's founding coin. It stays as it is for good and can't be used for anything else.";

export function assertNotCitizenCoin(coin: CoinLike | null | undefined): void {
  if (isCitizenCoin(coin)) throw new Error(BOUND_COIN);
}
