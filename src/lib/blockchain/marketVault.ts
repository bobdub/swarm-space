import { networkIso } from "@/lib/time/networkStamp";
import { withCreatorMarketOperation } from "./creatorMarketOperation";
import type { SwarmTransaction } from "./types";
import { tokenCurrency } from "./deposits/tokenNetworks";
import { quoteNativeForSwarm, quoteSwarmForCreatorToken, quoteSwarmForNative, quoteVaultBuy, type MarketVaultState, type NativeVaultCoin } from "./marketVaultPricing";
import { releaseMinedPoolSwarm } from "./creditWrapping";
import { payCreditsForSwarm, settleCreditTrades } from "./creditTrades";
import { assertVaultCanRelease, confirmedTransactions, confirmedVaultTotals, localVaultTotals, sharedMarketVaultState, unminedVaultTransactions, vaultCredits, vaultTokenHeld, vaultTotalsOf, VAULT_CREDITS_CURRENCY } from "./poolLedger";
import { getCreatorVault, tokensForWorth, tokensWorth, vaultPrice } from "./creatorVault";
import { getProfileTokenHolding, transferProfileTokens } from "./profileTokenBalance";
import { quoteCreatorTokenForSwarm } from "./marketVaultPricing";
import { creatorMarketOf } from "./creatorMarketLedger";
import { provenHolding, proofRequiredNow } from "./provenHolding";
import { assertCreditReleaseRoom } from "./payoutRules";
import { networkNow } from "@/lib/time/networkClock";

async function openCreatorVault(tokenId: string) {
  const vault = await getCreatorVault(tokenId);
  if (!vault || vault.closed || !Number.isFinite(vault.circulatingSupply)) throw new Error("Creator market rate is unavailable.");
  if (!proofRequiredNow()) return vault;
  // What this market bought already lowers what it pays next, also when it was bought a moment ago.
  const chain = await readyChain();
  const market = creatorMarketOf([...confirmedTransactions(chain), ...chain.getPendingTransactions()], tokenId);
  return { ...vault, marketHeld: market.held(POOL) };
}

/**
 * SWARM per creator token: the price of the next one, or, when `selling` that
 * many, what they fetch each. Selling lowers the price as it goes, so many
 * tokens are worth less each than one.
 */
export async function getCreatorMarketRate(tokenId: string, selling = 0): Promise<number> {
  const vault = await openCreatorVault(tokenId);
  return selling > 0 && Number.isFinite(selling) ? tokensWorth(vault, selling) / selling : vaultPrice(vault);
}

/** Creator tokens to pay for `swarm` SWARM, or null when all of them are worth less. */
export async function getCreatorTokensWorth(tokenId: string, swarm: number): Promise<number | null> {
  return tokensForWorth(await openCreatorVault(tokenId), swarm);
}

/** Transfer existing creator holdings into pool custody for what the vault behind them would pay. `expectedRate` is the rate for this amount. */
export async function swapCreatorTokenForSwarm(userId: string, tokenId: string, amount: number, expectedRate: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", () => withCreatorMarketOperation(tokenId, async () => {
    const { getCurrentUser, getCachedPrivateKey } = await import("../auth");
    const { signWalletTip } = await import("./wallets/tipSignature");
    const { getSwarmChain } = await import("./chain");
    const user = getCurrentUser();
    if (!user || user.id !== userId) throw new Error("Sign in to use your Native tokens.");
    const privateKey = await getCachedPrivateKey();
    if (!privateKey) throw new Error("Your signing vault is locked. Sign in again to unlock it; no tokens have moved.");
    const [state, holding, rate] = await Promise.all([getMarketVaultState(), getProfileTokenHolding(userId, tokenId), getCreatorMarketRate(tokenId, amount)]);
    if (rate !== expectedRate) throw new Error("Creator market rate changed. Review the updated quote and retry.");
    const quote = quoteCreatorTokenForSwarm(state, rate, amount, await provenHolding(userId, tokenId, holding?.amount ?? 0));
    if (quote.error) throw new Error(quote.error);
    assertVaultCanRelease(await readyChain(), state, quote.out);
    const operationId = crypto.randomUUID();
    const payment = await signWalletTip({
      id: `${operationId}:payment`, type: "custom_token_transfer", from: userId, to: "community-pool",
      amount, tokenId, timestamp: networkIso(), signature: "", publicKey: user.publicKey,
      nonce: Date.now(), fee: 0, meta: { currency: `CREATOR:${tokenId}`, marketVault: true, direction: "vault-buy", rate, swarmOut: quote.out, operationId, tradeLeg: "payment" },
    }, privateKey);
    // Atomic ownership debit/credit precedes release. A failed release returns payment
    // only when no SWARM payout entered the ledger (never refund an accepted payout).
    await transferProfileTokens(userId, "community-pool", tokenId, amount);
    const chain = getSwarmChain();
    const payoutId = `${operationId}:payout`;
    try {
      // The payment goes on the ledger first: peers take no payout without it.
      chain.addTransaction(payment);
      await releaseMinedPoolSwarm({ to: userId, amount: quote.out, creditsLocked: 0, transactionId: payoutId, reason: `Market Vault: ${amount} ${holding?.ticker ?? tokenId} at ${rate} SWARM`,
        meta: { marketVault: true, operationId, direction: "vault-buy", tradeLeg: "payout", paidAmount: amount, paidAsset: holding?.ticker ?? `CREATOR:${tokenId}`, receivedAsset: "SWARM", rate } });
    } catch (error) {
      if (!chain.hasTransaction(payoutId)) {
        chain.withdrawPending(payment.id);
        await transferProfileTokens("community-pool", userId, tokenId, amount);
        throw error;
      }
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("blockchain-transaction", { detail: payment }));
      window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
      void import("../p2p/swarmMesh.standalone").then(({ getSwarmMeshStandalone }) =>
        getSwarmMeshStandalone().broadcastMarketSnapshot(tokenId)).catch(() => {});
    }
    return quote;
  }));
}

/** Why this member can't swap at the SWARM Market now, or null. The Whitepaper's rule: to swap, you must be mining. */
export async function swapGateProblem(userId: string): Promise<string | null> {
  const { validateMineHealth } = await import("./mineHealthValidator");
  const health = await validateMineHealth(userId, { activeOnly: true });
  return health.healthy ? null : `To swap at the SWARM Market you must be mining. ${health.reason ?? ""}`.trim();
}

/** Asked first in every swap, before anything is taken. */
async function assertMaySwap(userId: string): Promise<void> {
  const problem = await swapGateProblem(userId);
  if (problem) throw new Error(problem);
}

async function readyChain() {
  const { getSwarmChain } = await import("./chain");
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

/**
 * Vault pool, floor, liquid and spot inputs from mined blocks only, so every
 * member on the same chain tip sees the same figures and gets the same price.
 * This device's unmined trades join once a block carries them; releases are
 * still checked against them so nothing is spent twice.
 */
export async function getMarketVaultState(): Promise<MarketVaultState> {
  return sharedMarketVaultState(await readyChain());
}

/** How many of this device's Market Vault entries are still waiting for a block. */
export async function getUnminedVaultTradeCount(): Promise<number> {
  return unminedVaultTransactions(await readyChain()).length;
}

/**
 * Queue the payout of a trade whose payment is already queued here. If it can't
 * be, the payment is taken back, so a trade never leaves only one side behind.
 */
async function payoutOrTakeBack(paymentId: string, payoutId: string, payout: () => Promise<void>): Promise<void> {
  try {
    await payout();
  } catch (error) {
    const chain = await readyChain();
    if (chain.hasTransaction(payoutId)) return;
    chain.withdrawPending(paymentId);
    throw error;
  }
}

/** Buy SWARM from the community-pool vault with Credits. Never mints; the 40% floor is never released. */
export async function buySwarmFromVault(userId: string, swarm: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    await settleCreditTrades(userId).catch(() => {});
    const { getCreditBalance } = await import("../credits");
    const [state, credits] = await Promise.all([getMarketVaultState(), getCreditBalance(userId)]);
    const quote = quoteVaultBuy(state, swarm, credits);
    if (quote.error) throw new Error(quote.error);
    const chain = await readyChain();
    assertVaultCanRelease(chain, state, quote.swarm);
    assertCreditReleaseRoom(chain, quote.swarm, networkNow());
    const operationId = crypto.randomUUID();
    await payCreditsForSwarm({
      id: `${operationId}:payout`, userId, credits: quote.credits,
      label: `Market Vault: ${quote.credits} credits → ${quote.swarm} SWARM`,
      release: {
        to: userId, amount: quote.swarm, reason: `Market Vault buy: ${quote.swarm} SWARM for ${quote.credits} credits`,
        meta: { marketVault: true, operationId, direction: "vault-buy", tradeLeg: "payout", paidAmount: quote.credits, paidAsset: "Credits", receivedAsset: "SWARM" },
      },
    });
    return quote;
  });
}

const POOL = "community-pool";

// A bare contract is a MintMe token; a `network:0x…` ref names its own chain.
const tokenCurrencyOf = (contract: string) => tokenCurrency(contract.toLowerCase());

/** Tokens the vault holds according to mined blocks: the same figure on every peer. */
export async function getVaultTokenHeld(contract: string): Promise<number> {
  return vaultTokenHeld(confirmedVaultTotals(await readyChain()), tokenCurrencyOf(contract));
}

/** Tokens the vault can pay out from this device: the shared figure less this device's unmined payouts. */
async function spendableVaultTokenHeld(contract: string): Promise<number> {
  const chain = await readyChain();
  const currency = tokenCurrencyOf(contract);
  return Math.min(vaultTokenHeld(confirmedVaultTotals(chain), currency), vaultTokenHeld(localVaultTotals(chain), currency));
}

async function addTokenTransfer(from: string, to: string, amount: number, contract: string, direction: string, meta: Record<string, unknown> = {}, id?: string): Promise<string> {
  const { getSwarmChain } = await import("./chain");
  const { generateTransactionId } = await import("./crypto");
  const { tokenCurrency } = await import("./deposits/customTokens");
  const { recordEntry } = await import("./memberSignature");
  return (await recordEntry(getSwarmChain(), {
    id: id ?? generateTransactionId(), type: "custom_token_transfer", from, to, amount,
    timestamp: networkIso(), signature: "", publicKey: from, nonce: Date.now(), fee: 0,
    meta: { currency: tokenCurrency(contract), marketVault: true, direction, ...meta },
  })).id;
}

export { VAULT_CREDITS_CURRENCY };

/**
 * A Support the Vault donation signed by the donor, so peers can check it
 * came from them before it is mined. Fails closed when the wallet is locked;
 * the caller takes nothing from the donor until this succeeds.
 */
async function signedVaultDonation(from: string, amount: number, currency: string, meta: Record<string, unknown> = {}): Promise<SwarmTransaction> {
  const { getCurrentUser, getCachedPrivateKey } = await import("../auth");
  const me = getCurrentUser();
  if (!me || me.id !== from) throw new Error("Sign in to donate from your wallet.");
  const privateKey = await getCachedPrivateKey();
  if (!privateKey || !me.publicKey) throw new Error("Your wallet is locked. Sign in again to unlock it; nothing was donated.");
  const [{ generateTransactionId }, { signWalletTip }] = await Promise.all([import("./crypto"), import("./wallets/tipSignature")]);
  return signWalletTip({
    id: generateTransactionId(), type: "custom_token_transfer", from, to: POOL, amount,
    timestamp: networkIso(), signature: "", publicKey: me.publicKey, nonce: Date.now(), fee: 0,
    meta: { currency, marketVault: true, direction: "donation", ...meta },
  } as SwarmTransaction, privateKey);
}

/** On-ledger record of Credits entering or leaving the vault's Credits reserve. Moves no SWARM. */
async function addCreditRecord(from: string, to: string, credits: number, direction: string, meta: Record<string, unknown> = {}, id?: string) {
  const { getSwarmChain } = await import("./chain");
  const { generateTransactionId } = await import("./crypto");
  const { recordEntry } = await import("./memberSignature");
  await recordEntry(getSwarmChain(), {
    id: id ?? generateTransactionId(), type: "custom_token_transfer", from, to, amount: credits,
    timestamp: networkIso(), signature: "", publicKey: from, nonce: Date.now(), fee: 0,
    meta: { currency: VAULT_CREDITS_CURRENCY, marketVault: true, direction, ...meta },
  });
}

/**
 * Credits the vault holds: Credits members paid for vault buys, plus donated Credits,
 * minus Credits paid out to members who sold SWARM for Credits.
 */
export function vaultCreditReserve(ledger: readonly import("./types").SwarmTransaction[]): number {
  return vaultCredits(vaultTotalsOf(ledger));
}

/** The vault's Credits reserve according to mined blocks: the same figure on every peer. */
export async function getVaultCreditReserve(): Promise<number> {
  return vaultCredits(confirmedVaultTotals(await readyChain()));
}

/** Credits the vault can pay out from this device: the shared reserve less this device's unmined payouts. */
async function spendableVaultCreditReserve(): Promise<number> {
  const chain = await readyChain();
  return Math.min(vaultCredits(confirmedVaultTotals(chain)), vaultCredits(localVaultTotals(chain)));
}

/** Sell SWARM to the vault for Credits from its Credits reserve. */
export async function sellSwarmForCredits(userId: string, swarm: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const { getCurrentUser } = await import("../auth");
    if (getCurrentUser()?.id !== userId) throw new Error("Sign in to sell from your wallet.");
    const { getSwarmBalance, transferSwarm } = await import("./token");
    const { quoteSwarmForCredits } = await import("./marketVaultPricing");
    const [reserve, mine] = await Promise.all([spendableVaultCreditReserve(), getSwarmBalance(userId)]);
    const q = quoteSwarmForCredits(reserve, swarm, mine);
    if (q.error) throw new Error(q.error);
    const operationId = crypto.randomUUID();
    const payoutId = `${operationId}:payout`;
    const payment = await transferSwarm({ from: userId, to: POOL, amount: swarm, meta: { marketVault: true, direction: "vault-sell", operationId, tradeLeg: "payment" } });
    await payoutOrTakeBack(payment.id, payoutId, () =>
      addCreditRecord(POOL, userId, q.out, "vault-sell", { operationId, tradeLeg: "payout", paidAmount: swarm, paidAsset: "SWARM", receivedAsset: "Credits" }, payoutId));
    const { awardVaultCredits } = await import("../credits");
    await awardVaultCredits(userId, q.out, `Market Vault: sold ${swarm} SWARM for ${q.out} credits`);
    const { derivePoolFromChain } = await import("./storage");
    await derivePoolFromChain().catch(() => {});
    return q;
  });
}

/**
 * Donate Credits to the Market Vault's Credits reserve, which pays members who sell
 * SWARM to the vault for Credits. No SWARM is released for a donation.
 */
export async function donateCreditsToVault(userId: string, credits: number) {
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    if (!Number.isSafeInteger(credits) || credits <= 0) throw new Error("Donate a whole number of Credits above zero.");
    const { getCurrentUser } = await import("../auth");
    if (getCurrentUser()?.id !== userId) throw new Error("Sign in to donate from your wallet.");
    const record = await signedVaultDonation(userId, credits, VAULT_CREDITS_CURRENCY);
    const { deductCredits } = await import("../credits");
    await deductCredits(userId, credits, `Market Vault donation: ${credits} credits`);
    const { getSwarmChain } = await import("./chain");
    getSwarmChain().addTransaction(record);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("credit-transaction", { detail: { userId, amount: credits } }));
  });
}

/** Donate a synced native-wallet token (for example Dreams) to the Market Vault; nothing is paid back. */
export async function donateTokenToVault(userId: string, contract: string, amount: number) {
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const c = contract.toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an amount above zero.");
    const { getCurrentUser } = await import("../auth");
    if (getCurrentUser()?.id !== userId) throw new Error("Sign in to donate from your wallet.");
    const { getAvailableTokenBalance, listCustomTokens } = await import("./deposits/customTokens");
    if (amount > getAvailableTokenBalance(userId, c) + 1e-9) throw new Error("More than your available (synced) balance.");
    // Name the token so the donor leaderboard can show its symbol on every peer.
    const ticker = listCustomTokens(userId).find((t) => t.address.toLowerCase() === c)?.symbol;
    const record = await signedVaultDonation(userId, Math.round(amount * 1e8) / 1e8, tokenCurrency(c), { operationId: crypto.randomUUID(), ...(ticker ? { ticker } : {}) });
    const { getSwarmChain } = await import("./chain");
    getSwarmChain().addTransaction(record);
  });
}

/** Swap a synced native-wallet token into the vault for already-mined SWARM. */
export async function swapTokenForSwarm(userId: string, contract: string, amount: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const c = contract.toLowerCase();
    const { getAvailableTokenBalance } = await import("./deposits/customTokens");
    const { quoteTokenForSwarm } = await import("./marketVaultPricing");
    const [state, held] = await Promise.all([getMarketVaultState(), getVaultTokenHeld(c)]);
    const q = quoteTokenForSwarm(state, held, amount, getAvailableTokenBalance(userId, c));
    if (q.error) throw new Error(q.error);
    assertVaultCanRelease(await readyChain(), state, q.out);
    const operationId = crypto.randomUUID();
    const payoutId = `${operationId}:payout`;
    const payment = await addTokenTransfer(userId, POOL, amount, c, "vault-buy", { operationId, tradeLeg: "payment" });
    await payoutOrTakeBack(payment, payoutId, () => releaseMinedPoolSwarm({ to: userId, amount: q.out, creditsLocked: 0, transactionId: payoutId, reason: `Market Vault swap: ${amount} token → ${q.out} SWARM`,
      meta: { marketVault: true, operationId, direction: "vault-buy", tradeLeg: "payout", paidAmount: amount, paidAsset: tokenCurrency(c), receivedAsset: "SWARM" } }));
    return q;
  });
}

/** Sell SWARM into the vault for a token it actually holds. */
export async function swapSwarmForToken(userId: string, contract: string, swarm: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const c = contract.toLowerCase();
    const { getSwarmBalance, transferSwarm } = await import("./token");
    const { quoteSwarmForToken } = await import("./marketVaultPricing");
    const [state, held, mine] = await Promise.all([getMarketVaultState(), spendableVaultTokenHeld(c), getSwarmBalance(userId)]);
    const q = quoteSwarmForToken(state, held, swarm, mine);
    if (q.error) throw new Error(q.error);
    const operationId = crypto.randomUUID();
    const payoutId = `${operationId}:payout`;
    const payment = await transferSwarm({ from: userId, to: POOL, amount: swarm, meta: { marketVault: true, direction: "vault-sell", operationId, tradeLeg: "payment" } });
    await payoutOrTakeBack(payment.id, payoutId, async () => {
      await addTokenTransfer(POOL, userId, q.out, c, "vault-sell", { operationId, tradeLeg: "payout", paidAmount: swarm, paidAsset: "SWARM", receivedAsset: tokenCurrency(c) }, payoutId);
    });
    const { derivePoolFromChain } = await import("./storage");
    await derivePoolFromChain().catch(() => {});
    return q;
  });
}

// ── Native MINTME and ETH ────────────────────────────────────────────

export interface NativeVaultFigures {
  /** Coins the vault can sell, from mined blocks and (for MINTME) the community vault on MintMe. */
  held: number;
  /** The part of `held` that sits in the keyless community vault. */
  community: number;
  /** What this member can pay with. */
  mine: number;
}

/** The vault's and a member's MINTME or ETH, less what this device has sold that is not mined yet. */
export async function getNativeVaultFigures(userId: string, coin: NativeVaultCoin): Promise<NativeVaultFigures> {
  const [{ nativeCoinAmount, vaultNativeUnits }, chain] = await Promise.all([import("./nativeVaultTrades"), readyChain()]);
  const mined = confirmedTransactions(chain);
  const recorded = vaultNativeUnits(mined, coin);
  const local = vaultNativeUnits([...mined, ...chain.getPendingTransactions()], coin);
  let community = 0n;
  if (coin === "MINTME") {
    const { getCommunityMintMeUnits } = await import("./mintmeMiner/communityLiquidity");
    // MintMe out of reach: only coins members paid in can be sold for now.
    community = await getCommunityMintMeUnits(mined).catch(() => 0n);
  }
  const held = (local < recorded ? local : recorded) + community;
  const mine = coin === "MINTME" ? chain.getNativeMintMeBalanceUnits(userId) : chain.getNativeEthBalanceUnits(userId);
  return {
    held: held > 0n ? nativeCoinAmount(held) : 0,
    community: nativeCoinAmount(community),
    mine: mine > 0n ? nativeCoinAmount(mine) : 0,
  };
}

/** Pay MINTME or ETH from the native wallet into the vault for already-mined SWARM. */
export async function swapNativeForSwarm(userId: string, coin: NativeVaultCoin, amount: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const { getCurrentUser, getCachedPrivateKey } = await import("../auth");
    const user = getCurrentUser();
    if (!user || user.id !== userId) throw new Error("Sign in to trade from your wallet.");
    const [state, figures, chain] = await Promise.all([getMarketVaultState(), getNativeVaultFigures(userId, coin), readyChain()]);
    const q = quoteNativeForSwarm(state, coin, figures.held, amount, figures.mine);
    if (q.error) throw new Error(q.error);
    assertVaultCanRelease(chain, state, q.out);
    const privateKey = await getCachedPrivateKey();
    if (!privateKey) throw new Error("Your wallet is locked. Sign in again to unlock it; nothing was sent.");
    const [{ nativeCoinAmount, nativeCoinUnits }, { signWalletTip }] = await Promise.all([import("./nativeVaultTrades"), import("./wallets/tipSignature")]);
    const units = nativeCoinUnits(amount);
    const operationId = crypto.randomUUID();
    const payment = await signWalletTip({
      id: `${operationId}:payment`, type: "custom_token_transfer", from: userId, to: POOL, amount: nativeCoinAmount(units),
      timestamp: networkIso(), signature: "", publicKey: user.publicKey, nonce: Date.now(), fee: 0,
      meta: { currency: coin, amountUnits: units.toString(), marketVault: true, direction: "vault-buy", operationId, tradeLeg: "payment" },
    } as SwarmTransaction, privateKey);
    chain.addTransaction(payment);
    const payoutId = `${operationId}:payout`;
    try {
      await releaseMinedPoolSwarm({ to: userId, amount: q.out, creditsLocked: 0, transactionId: payoutId, reason: `Market Vault swap: ${amount} ${coin} → ${q.out} SWARM`,
        meta: { marketVault: true, operationId, direction: "vault-buy", tradeLeg: "payout", paidAmount: amount, paidAsset: coin, receivedAsset: "SWARM" } });
    } catch (error) {
      if (!chain.hasTransaction(payoutId)) { chain.withdrawPending(payment.id); throw error; }
    }
    announceTrade(payment);
    return q;
  });
}

/** Sell SWARM to the vault for MINTME or ETH it holds. One signed entry carries both sides of the trade. */
export async function swapSwarmForNative(userId: string, coin: NativeVaultCoin, swarm: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", async () => {
    const { getSwarmBalance, transferSwarm } = await import("./token");
    const [state, figures, mine] = await Promise.all([getMarketVaultState(), getNativeVaultFigures(userId, coin), getSwarmBalance(userId)]);
    const q = quoteSwarmForNative(state, coin, figures.held, swarm, mine);
    if (q.error) throw new Error(q.error);
    const { nativeCoinUnits } = await import("./nativeVaultTrades");
    const sale = await transferSwarm({ from: userId, to: POOL, amount: swarm, meta: {
      marketVault: true, direction: "vault-sell", operationId: crypto.randomUUID(), tradeLeg: "swap",
      receivedAsset: coin, receivedAmount: q.out, receivedUnits: nativeCoinUnits(q.out).toString(),
    } });
    const { derivePoolFromChain } = await import("./storage");
    await derivePoolFromChain().catch(() => {});
    announceTrade(sale);
    return q;
  });
}

function announceTrade(tx: SwarmTransaction): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("blockchain-transaction", { detail: tx }));
}

// ── Creator tokens out ───────────────────────────────────────────────

const CREATOR_CURRENCY = "CREATOR:";

export interface VaultCreatorToken { tokenId: string; ticker: string; creatorUserId: string; held: number }

/** Creator tokens members have paid into the vault, by mined blocks. */
export async function listVaultCreatorTokens(): Promise<VaultCreatorToken[]> {
  const chain = await readyChain();
  const totals = confirmedVaultTotals(chain);
  const provenOnly = proofRequiredNow();
  const ledger = provenOnly ? confirmedTransactions(chain) : [];
  const { getAll } = await import("../store");
  const records = await getAll<{ tokenId: string; ticker: string; userId: string }>("profileTokens");
  return [...totals.tokens.keys()].filter((currency) => currency.startsWith(CREATOR_CURRENCY)).flatMap((currency) => {
    const tokenId = currency.slice(CREATOR_CURRENCY.length);
    const record = records.find((r) => r.tokenId === tokenId);
    const held = provenOnly
      ? Math.min(vaultTokenHeld(totals, currency), creatorMarketOf(ledger, tokenId).held(POOL))
      : vaultTokenHeld(totals, currency);
    // Without the token's own record there is no live rate to sell it at.
    return record && held > 0 ? [{ tokenId, ticker: record.ticker, creatorUserId: record.userId, held }] : [];
  });
}

/** Sell SWARM to the vault for a creator token it holds, at the token's live profile rate plus the spread. */
export async function swapSwarmForCreatorToken(userId: string, tokenId: string, swarm: number, expectedRate: number) {
  await assertMaySwap(userId);
  return withCreatorMarketOperation("swarm-market-vault", () => withCreatorMarketOperation(tokenId, async () => {
    const { getSwarmBalance, transferSwarm } = await import("./token");
    const chain = await readyChain();
    const [tokens, rate, mine] = await Promise.all([listVaultCreatorTokens(), getCreatorMarketRate(tokenId), getSwarmBalance(userId)]);
    if (rate !== expectedRate) throw new Error("Creator market rate changed. Review the updated quote and retry.");
    const token = tokens.find((t) => t.tokenId === tokenId);
    const currency = `${CREATOR_CURRENCY}${tokenId}`;
    const q = quoteSwarmForCreatorToken(rate, Math.min(token?.held ?? 0, vaultTokenHeld(localVaultTotals(chain), currency)), swarm, mine);
    if (q.error || !token) throw new Error(q.error ?? "The vault holds none of this token yet.");
    const operationId = crypto.randomUUID();
    const payoutId = `${operationId}:payout`;
    const payment = await transferSwarm({ from: userId, to: POOL, amount: swarm, meta: { marketVault: true, direction: "vault-sell", operationId, tradeLeg: "payment" } });
    const { recordEntry } = await import("./memberSignature");
    let payout = payment;
    await payoutOrTakeBack(payment.id, payoutId, async () => { payout = await recordEntry(chain, {
      id: payoutId, type: "custom_token_transfer", from: POOL, to: userId, amount: q.out, tokenId,
      timestamp: networkIso(), signature: "", publicKey: POOL, nonce: Date.now(), fee: 0,
      meta: { currency, marketVault: true, direction: "vault-sell", operationId, tradeLeg: "payout", paidAmount: swarm, paidAsset: "SWARM", receivedAsset: token.ticker },
    } as SwarmTransaction); });
    const { addProfileTokens } = await import("./profileTokenBalance");
    await addProfileTokens({ userId, tokenId, ticker: token.ticker, creatorUserId: token.creatorUserId, amount: q.out });
    const { derivePoolFromChain } = await import("./storage");
    await derivePoolFromChain().catch(() => {});
    announceTrade(payout);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
    return q;
  }));
}
