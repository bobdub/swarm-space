/**
 * Things the house sells, paid into the Market Vault the way a Market sale is:
 *   - SWARM: a transfer to the community pool marked as a pool inflow
 *     (`marketVault: true`, `direction: 'vault-sell'`),
 *   - Credits: deducted from the buyer and recorded into the Market's
 *     Credits reserve.
 * The caller's meta says what was bought and rides on either record.
 */
import { networkIso } from '@/lib/time/networkStamp';
import { spotCreditsPerSwarm, type MarketVaultState } from './marketVaultPricing';
import { CREDIT_TO_SWARM_RATIO, type SwarmTransaction } from './types';

export type VaultCurrency = 'SWARM' | 'CREDITS';
export interface VaultPrice { swarm: number; credits: number }

/** What a SWARM price is in Credits at the live spot rate, rounded up, or 100 to 1 when the vault can't be read. */
export function creditsFor(swarm: number, market?: MarketVaultState | null): number {
  const spot = market ? spotCreditsPerSwarm(market) : NaN;
  return Math.ceil(swarm * (Number.isFinite(spot) && spot > 0 ? spot : CREDIT_TO_SWARM_RATIO) - 1e-9);
}

async function readyChain() {
  const { getSwarmChain } = await import('./chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

/** A SWARM price in both currencies, Credits at the live spot rate. */
export async function vaultPrice(swarm: number): Promise<VaultPrice> {
  let market: MarketVaultState | null = null;
  try {
    const { sharedMarketVaultState } = await import('./poolLedger');
    market = sharedMarketVaultState(await readyChain());
  } catch { /* fall back to the 100:1 ratio */ }
  return { swarm, credits: creditsFor(swarm, market) };
}

/** Pay one price out of the signed-in member's wallet, and return the ledger entry. Throws, and charges nothing, when the balance is short. */
export async function payVault(userId: string, price: VaultPrice, currency: VaultCurrency, label: string, meta: Record<string, unknown>): Promise<SwarmTransaction> {
  const { COMMUNITY_POOL, VAULT_CREDITS_CURRENCY } = await import('./poolLedger');
  if (currency === 'SWARM') {
    const { transferSwarm } = await import('./token');
    return transferSwarm({ from: userId, to: COMMUNITY_POOL, amount: price.swarm, meta: { ...meta, marketVault: true, direction: 'vault-sell' } });
  }
  const { chargeCredits, refundCharge } = await import('@/lib/credits');
  const [{ generateTransactionId }, { recordEntry }, chain] = await Promise.all([import('./crypto'), import('./memberSignature'), readyChain()]);
  const id = generateTransactionId();
  await chargeCredits(userId, price.credits, `${label} for ${price.credits} credits`, id);
  let entry: SwarmTransaction;
  try {
    entry = await recordEntry(chain, {
      id, type: 'custom_token_transfer', from: userId, to: COMMUNITY_POOL, amount: price.credits,
      timestamp: networkIso(), signature: '', publicKey: userId, nonce: Date.now(), fee: 0,
      meta: { currency: VAULT_CREDITS_CURRENCY, ...meta, marketVault: true },
    });
  } catch (error) {
    // Nothing was sold, so nothing is kept.
    if (!chain.hasTransaction(id)) await refundCharge(userId, id);
    throw error;
  }
  // Balances on screen count again.
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('credit-transaction', { detail: { userId, amount: price.credits } }));
  return entry;
}
