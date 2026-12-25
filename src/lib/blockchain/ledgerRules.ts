/**
 * Which entries a block may carry from the entry-proof fork on
 * (`ENTRY_PROOF_CUTOFF_MS`), and who has to sign each one. A kind that is not
 * listed here is refused, so a new kind of entry needs a line here first.
 *
 * This file answers "is it well formed and signed by the right person?".
 * Whether the SWARM is there to move depends on the ledger so far, and is
 * checked by `ledgerProblem` in chain.ts.
 */
import { isForeignChainTag } from "@/lib/blockchain/network";
import { customTokenBalanceUnits, provenTokenDecimals } from "./deposits/customTokenTips";
import { isCustomTokenSync, recordUnits } from "./deposits/customTokenCustody";
import { tokenRefFromCurrency } from "./deposits/tokenNetworks";
import { COMMUNITY_POOL, isLegacyRewardClaim, isMemberAddress } from "./issuance";
import { isNativeVaultPayment, isNativeVaultPayout, isNativeVaultSale } from "./nativeVaultTrades";
import { poolDeltaFromTx } from "./poolLedger";
import type { SwarmTransaction, TransactionType } from "./types";
import { isNativeEthCustody } from "./wallets/nativeEth";
import { isNativeMintMeCustody } from "./wallets/nativeMintmeLedger";
import { ledgerSigner } from "./wallets/tipSignature";

/** Entries a member writes about their own account, signed by that member. */
const MEMBER_ENTRIES = new Set<TransactionType>([
  "token_transfer", "token_burn", "token_mint", "pool_donate", "custom_token_transfer",
  "nft_mint", "nft_transfer", "nft_burn", "achievement_wrap", "badge_wrap", "reward_claim", "credit_sync",
  "profile_token_deploy", "creator_token_deploy", "coin_deploy", "token_wrap", "coin_transfer",
  "post_lock", "post_unlock",
  "creator_token_buy", "creator_token_earnings_withdraw",
  "coin_market_list", "coin_market_reserve", "coin_market_confirm_payment",
  "coin_market_settle", "coin_market_cancel", "coin_market_dispute",
]);

/**
 * Entries that leave a vault, escrow, stand or coin. Those accounts have no
 * key, so the member who carries the entry out signs it as themselves.
 * What each may pay out is checked by `payoutRules.ts`.
 */
const KEYLESS_ENTRIES = new Set<TransactionType>([
  "token_transfer", "custom_token_transfer", "coin_transfer", "coin_market_settle", "coin_market_cancel",
]);

/** Entries the receiving member writes and signs. */
const RECEIVER_ENTRIES = new Set<TransactionType>(["creator_token_sell", "token_extract", "post_extract_payments"]);

export type EntrySigner = "from" | "to" | "member";

/** An account without a key: not a member, not the block reward's "system", not an outside wallet. */
export function isKeylessAccount(address: unknown): address is string {
  return typeof address === "string" && !!address && address !== "system"
    && !isMemberAddress(address) && !/^0x[\da-f]*$/i.test(address);
}

/** Who must sign `tx`, or null when a block may not carry it. */
export function requiredSigner(tx: SwarmTransaction): EntrySigner | null {
  if (RECEIVER_ENTRIES.has(tx.type)) return "to";
  // A badge or achievement is minted out of nowhere by the member who earned it.
  if (tx.type === "nft_mint" && tx.from === "system") return "to";
  // Creator tokens only: SWARM is minted by the block reward alone.
  if (tx.type === "token_mint" && !tx.tokenId) return null;
  if (tx.type === "external_withdraw") return tokenRefFromCurrency(tx.meta?.currency) ? "from" : null;
  if (tx.type === "credit_lock") return tx.from === COMMUNITY_POOL ? "member" : null;
  if (isMemberAddress(tx.from)) return MEMBER_ENTRIES.has(tx.type) ? "from" : null;
  return isKeylessAccount(tx.from) && KEYLESS_ENTRIES.has(tx.type) ? "member" : null;
}

/** Entries `ledgerProblem` already proves with a rule of their own. */
export function hasOwnRule(tx: SwarmTransaction): boolean {
  return tx.type === "mining_reward" || tx.type === "wallet_tip" || isLegacyRewardClaim(tx)
    || isNativeMintMeCustody(tx) || isNativeEthCustody(tx) || isCustomTokenSync(tx)
    || isNativeVaultPayment(tx) || isNativeVaultPayout(tx) || isNativeVaultSale(tx);
}

function isWellFormed(tx: SwarmTransaction): boolean {
  if (typeof tx.id !== "string" || !tx.id || tx.id.length > 128) return false;
  if (typeof tx.from !== "string" || !tx.from || typeof tx.to !== "string" || !tx.to) return false;
  if (tx.amount !== undefined && !(typeof tx.amount === "number" && Number.isFinite(tx.amount) && tx.amount >= 0)) return false;
  if (!(typeof tx.fee === "number" && Number.isFinite(tx.fee) && tx.fee >= 0)) return false;
  // The vault's running figure reads some amounts from `meta`: only a real release may lower it, by what it moves.
  const poolDelta = poolDeltaFromTx(tx);
  if (tx.type === "credit_lock" ? poolDelta !== -(tx.amount ?? 0) : poolDelta < 0) return false;
  return Number.isFinite(Date.parse(tx.timestamp)) && !isForeignChainTag(tx.chainId);
}

/** Whether a block may carry `tx`: a known kind, well formed, and signed by the right member. */
export async function isProvenEntry(tx: SwarmTransaction): Promise<boolean> {
  if (!isWellFormed(tx)) return false;
  if (hasOwnRule(tx)) return true;
  const required = requiredSigner(tx);
  if (!required) return false;
  const signer = await ledgerSigner(tx);
  if (!signer) return false;
  return required === "member" || signer === (required === "from" ? tx.from : tx.to);
}

/** Whether an imported token (Dreams, an ERC-20) that `tx` moves is in the sender's account. True for anything else. */
export function tokenIsThere(ledger: readonly SwarmTransaction[], tx: SwarmTransaction): boolean {
  if (tx.type !== "custom_token_transfer") return true;
  const ref = tokenRefFromCurrency(tx.meta?.currency);
  if (!ref) return true;
  const decimals = provenTokenDecimals(ledger, ref) ?? 18;
  // Amounts are recorded to eight decimals, so a full balance may be a hair short.
  const dust = 10n ** BigInt(Math.max(0, decimals - 8));
  return customTokenBalanceUnits(ledger, tx.from, ref, decimals) + dust >= recordUnits(tx, decimals);
}
