/**
 * Paying for a creator token with another asset, being paid for one in
 * another asset, and adding one to a creator vault's liquidity.
 *
 * bobdub asked on 29 December 2026 that these prices "work just like the main
 * SWARM market", with no price kept per token. So nothing here prices
 * anything: the other asset is swapped at the SWARM Market
 * (`marketVault.ts`), by its rules and at its figures, and the SWARM goes
 * into or comes out of the creator's vault as in any trade. Every entry is
 * one the ledger already knows, so older devices agree with it.
 *
 * A trade is two steps. When the second can't be made, the member is left
 * holding the SWARM of the first, and is told so.
 */
import {
  marketVaultLayers,
  quoteCreatorTokenForSwarm,
  quoteNativeForSwarm,
  quoteSwarmForCreatorToken,
  quoteSwarmForCredits,
  quoteSwarmForNative,
  quoteSwarmForToken,
  quoteTokenForSwarm,
  quoteVaultBuy,
  NATIVE_COINS_PER_SWARM,
  TOKEN_VIRTUAL_RESERVE,
  type NativeVaultCoin,
} from "./marketVaultPricing";

export type MarketAsset =
  | { kind: "credits" }
  | { kind: "native"; coin: NativeVaultCoin }
  | { kind: "token"; ref: string }
  | { kind: "creator"; tokenId: string };

export interface AssetChoice {
  /** Stable name for a picker. */
  key: string;
  label: string;
  asset: MarketAsset;
  /** What the member holds (to pay with) or what the SWARM Market holds (to be paid in). */
  balance: number;
}

export interface AssetQuote { amount: number; error: string | null }

const NATIVE_COINS: NativeVaultCoin[] = ["MINTME", "ETH"];
const market = () => import("./marketVault");

/** A little over, so that rounding down on the way out still covers what is needed. */
const nudged = (n: number, places: number, step: number) => Math.ceil(n * (1 + step * 1e-7) * 10 ** places) / 10 ** places;

/** Every asset the member holds that the SWARM Market takes for SWARM, except the token being bought. */
export async function listPayAssets(userId: string, exceptTokenId: string): Promise<AssetChoice[]> {
  const out: AssetChoice[] = [];
  const m = await market();
  const { getCreditBalance } = await import("../credits");
  const credits = await getCreditBalance(userId).catch(() => 0);
  if (credits > 0) out.push({ key: "credits", label: "Credits", asset: { kind: "credits" }, balance: credits });
  for (const coin of NATIVE_COINS) {
    const mine = (await m.getNativeVaultFigures(userId, coin).catch(() => null))?.mine ?? 0;
    if (mine > 0) out.push({ key: `native:${coin}`, label: coin, asset: { kind: "native", coin }, balance: mine });
  }
  const { customTokenRef, getAvailableTokenBalance, listCustomTokens } = await import("./deposits/customTokens");
  for (const token of listCustomTokens(userId)) {
    const ref = customTokenRef(token);
    const balance = getAvailableTokenBalance(userId, ref);
    if (balance > 0) out.push({ key: `token:${ref}`, label: token.symbol, asset: { kind: "token", ref }, balance });
  }
  const { getUserProfileTokenHoldings } = await import("./profileTokenBalance");
  for (const holding of await getUserProfileTokenHoldings(userId).catch(() => [])) {
    if (holding.tokenId === exceptTokenId || !(holding.amount > 0)) continue;
    // A closed market has no rate to sell at.
    if (!(await m.getCreatorMarketRate(holding.tokenId).catch(() => 0))) continue;
    out.push({ key: `creator:${holding.tokenId}`, label: holding.ticker, asset: { kind: "creator", tokenId: holding.tokenId }, balance: holding.amount });
  }
  return out;
}

/** Every asset the SWARM Market holds and pays out for SWARM, except the token being sold. */
export async function listReceiveAssets(userId: string, exceptTokenId: string): Promise<AssetChoice[]> {
  const out: AssetChoice[] = [];
  const m = await market();
  const credits = await m.getVaultCreditReserve().catch(() => 0);
  if (credits > 0) out.push({ key: "credits", label: "Credits", asset: { kind: "credits" }, balance: credits });
  for (const coin of NATIVE_COINS) {
    const held = (await m.getNativeVaultFigures(userId, coin).catch(() => null))?.held ?? 0;
    if (held > 0) out.push({ key: `native:${coin}`, label: coin, asset: { kind: "native", coin }, balance: held });
  }
  const { customTokenRef, listCustomTokens } = await import("./deposits/customTokens");
  for (const token of listCustomTokens(userId)) {
    const ref = customTokenRef(token);
    const held = await m.getVaultTokenHeld(ref).catch(() => 0);
    if (held > 0) out.push({ key: `token:${ref}`, label: token.symbol, asset: { kind: "token", ref }, balance: held });
  }
  for (const token of await m.listVaultCreatorTokens().catch(() => [])) {
    if (token.tokenId === exceptTokenId) continue;
    out.push({ key: `creator:${token.tokenId}`, label: token.ticker, asset: { kind: "creator", tokenId: token.tokenId }, balance: token.held });
  }
  return out;
}

/** How much of `asset` the SWARM Market takes for at least `swarm` SWARM. */
export async function quotePay(userId: string, asset: MarketAsset, swarm: number): Promise<AssetQuote & { rate?: number }> {
  if (!(swarm > 0)) return { amount: 0, error: "Enter how many tokens to buy." };
  const m = await market();
  const closed = await m.swapGateProblem(userId);
  if (closed) return { amount: 0, error: closed };
  const state = await m.getMarketVaultState();
  const { liquid } = marketVaultLayers(state);
  if (asset.kind === "credits") {
    const { getCreditBalance } = await import("../credits");
    const quote = quoteVaultBuy(state, swarm, await getCreditBalance(userId));
    return { amount: quote.credits, error: quote.error };
  }
  if (liquid <= swarm) return { amount: 0, error: "The SWARM Market has too little liquid SWARM for this purchase." };
  if (asset.kind === "token") {
    const { getAvailableTokenBalance } = await import("./deposits/customTokens");
    const [held, mine] = [await m.getVaultTokenHeld(asset.ref), getAvailableTokenBalance(userId, asset.ref)];
    // out = liquid · amount / (reserve + held + amount), solved for amount.
    const exact = (swarm * (TOKEN_VIRTUAL_RESERVE + Math.max(0, held))) / (liquid - swarm);
    for (let step = 0; step < 6; step++) {
      const amount = nudged(exact, 6, step);
      const quote = quoteTokenForSwarm(state, held, amount, mine);
      if (quote.error || quote.out >= swarm) return { amount, error: quote.error };
    }
    return { amount: 0, error: "This amount could not be priced. Try a different amount." };
  }
  if (asset.kind === "native") {
    const figures = await m.getNativeVaultFigures(userId, asset.coin);
    const exact = (swarm * (liquid * NATIVE_COINS_PER_SWARM[asset.coin] + Math.max(0, figures.held))) / (liquid - swarm);
    for (let step = 0; step < 6; step++) {
      const amount = nudged(exact, 8, step);
      const quote = quoteNativeForSwarm(state, asset.coin, figures.held, amount, figures.mine);
      if (quote.error || quote.out >= swarm) return { amount, error: quote.error };
    }
    return { amount: 0, error: "This amount could not be priced. Try a different amount." };
  }
  if (!((await m.getCreatorMarketRate(asset.tokenId).catch(() => 0)) > 0)) return { amount: 0, error: "That token's market rate is unavailable." };
  const needed = await m.getCreatorTokensWorth(asset.tokenId, swarm).catch(() => null);
  if (needed === null) return { amount: 0, error: "All of that token together is worth less than this purchase." };
  const { getProfileTokenHolding } = await import("./profileTokenBalance");
  const { provenHolding } = await import("./provenHolding");
  const mine = await provenHolding(userId, asset.tokenId, (await getProfileTokenHolding(userId, asset.tokenId))?.amount ?? 0);
  for (let step = 0; step < 6; step++) {
    const amount = nudged(needed, 6, step);
    const rate = await m.getCreatorMarketRate(asset.tokenId, amount);
    const quote = quoteCreatorTokenForSwarm(state, rate, amount, mine);
    if (quote.error || quote.out >= swarm) return { amount, error: quote.error, rate };
  }
  return { amount: 0, error: "This amount could not be priced. Try a different amount." };
}

/** Swap enough of `asset` at the SWARM Market for at least `swarm` SWARM. Returns what was paid. */
export async function payWith(userId: string, asset: MarketAsset, swarm: number): Promise<number> {
  const quote = await quotePay(userId, asset, swarm);
  if (quote.error) throw new Error(quote.error);
  const m = await market();
  if (asset.kind === "credits") await m.buySwarmFromVault(userId, swarm);
  else if (asset.kind === "token") await m.swapTokenForSwarm(userId, asset.ref, quote.amount);
  else if (asset.kind === "native") await m.swapNativeForSwarm(userId, asset.coin, quote.amount);
  else await m.swapCreatorTokenForSwarm(userId, asset.tokenId, quote.amount, quote.rate ?? 0);
  return quote.amount;
}

/** How much SWARM the SWARM Market pays for `amount` of `asset`. */
export async function quoteSwap(userId: string, asset: Exclude<MarketAsset, { kind: "credits" }>, amount: number): Promise<AssetQuote & { rate?: number }> {
  if (!(amount > 0)) return { amount: 0, error: "Enter an amount." };
  const m = await market();
  const closed = await m.swapGateProblem(userId);
  if (closed) return { amount: 0, error: closed };
  const state = await m.getMarketVaultState();
  if (asset.kind === "token") {
    const { getAvailableTokenBalance } = await import("./deposits/customTokens");
    const quote = quoteTokenForSwarm(state, await m.getVaultTokenHeld(asset.ref), amount, getAvailableTokenBalance(userId, asset.ref));
    return { amount: quote.out, error: quote.error };
  }
  if (asset.kind === "native") {
    const figures = await m.getNativeVaultFigures(userId, asset.coin);
    const quote = quoteNativeForSwarm(state, asset.coin, figures.held, amount, figures.mine);
    return { amount: quote.out, error: quote.error };
  }
  const rate = await m.getCreatorMarketRate(asset.tokenId, amount).catch(() => 0);
  const { getProfileTokenHolding } = await import("./profileTokenBalance");
  const { provenHolding } = await import("./provenHolding");
  const mine = await provenHolding(userId, asset.tokenId, (await getProfileTokenHolding(userId, asset.tokenId))?.amount ?? 0);
  const quote = quoteCreatorTokenForSwarm(state, rate, amount, mine);
  return { amount: quote.out, error: quote.error, rate };
}

/**
 * Add another asset to a creator vault's liquidity: the SWARM Market takes the
 * asset and the SWARM it pays goes over the vault's layers like any top-up, so
 * what backs the token is always SWARM the vault holds. No tokens are minted.
 * (Credits wrap at 100 to 1 instead: `depositAssetToCreatorVault`.)
 */
export async function addLiquidityWith(params: {
  creatorId: string; tokenId: string; asset: Exclude<MarketAsset, { kind: "credits" }>; amount: number;
}): Promise<number> {
  const { creatorId, tokenId, asset, amount } = params;
  if (asset.kind === "creator" && asset.tokenId === tokenId) throw new Error("A vault can't be backed by its own token.");
  const { addVaultLiquidity, takesLiquidityFrom } = await import("./creatorVaultLiquidity");
  const { getCreatorVault } = await import("./creatorVault");
  // Asked before the swap, so a refusal leaves the member's asset where it is.
  takesLiquidityFrom(creatorId, await getCreatorVault(tokenId));
  const quote = await quoteSwap(creatorId, asset, amount);
  if (quote.error) throw new Error(quote.error);
  const m = await market();
  const { out } = asset.kind === "token" ? await m.swapTokenForSwarm(creatorId, asset.ref, amount)
    : asset.kind === "native" ? await m.swapNativeForSwarm(creatorId, asset.coin, amount)
    : await m.swapCreatorTokenForSwarm(creatorId, asset.tokenId, amount, quote.rate ?? 0);
  try {
    await addVaultLiquidity({ creatorId, tokenId, amount: out });
  } catch (err) {
    throw new Error(`Your deposit became ${out} SWARM at the SWARM Market, and that SWARM is in your wallet. It could not be added to the vault: ${(err as Error).message}`);
  }
  return out;
}

/** How much of `asset` the SWARM Market pays for `swarm` SWARM. */
export async function quoteReceive(userId: string, asset: MarketAsset, swarm: number): Promise<AssetQuote & { rate?: number }> {
  if (!(swarm > 0)) return { amount: 0, error: "Enter how many tokens to sell." };
  const m = await market();
  const closed = await m.swapGateProblem(userId);
  if (closed) return { amount: 0, error: closed };
  // The SWARM is the sale's own proceeds, so the member has it by then.
  if (asset.kind === "credits") {
    const quote = quoteSwarmForCredits(await m.getVaultCreditReserve(), swarm, swarm);
    return { amount: quote.out, error: quote.error };
  }
  const state = await m.getMarketVaultState();
  if (asset.kind === "token") {
    const quote = quoteSwarmForToken(state, await m.getVaultTokenHeld(asset.ref), swarm, swarm);
    return { amount: quote.out, error: quote.error };
  }
  if (asset.kind === "native") {
    const quote = quoteSwarmForNative(state, asset.coin, (await m.getNativeVaultFigures(userId, asset.coin)).held, swarm, swarm);
    return { amount: quote.out, error: quote.error };
  }
  const rate = await m.getCreatorMarketRate(asset.tokenId).catch(() => 0);
  const held = (await m.listVaultCreatorTokens()).find((t) => t.tokenId === asset.tokenId)?.held ?? 0;
  const quote = quoteSwarmForCreatorToken(rate, held, swarm, swarm);
  return { amount: quote.out, error: quote.error, rate };
}

/** Swap `swarm` SWARM at the SWARM Market for `asset`. Returns what was received. */
export async function receiveIn(userId: string, asset: MarketAsset, swarm: number): Promise<number> {
  const m = await market();
  if (asset.kind === "credits") return (await m.sellSwarmForCredits(userId, swarm)).out;
  if (asset.kind === "token") return (await m.swapSwarmForToken(userId, asset.ref, swarm)).out;
  if (asset.kind === "native") return (await m.swapSwarmForNative(userId, asset.coin, swarm)).out;
  const rate = await m.getCreatorMarketRate(asset.tokenId);
  return (await m.swapSwarmForCreatorToken(userId, asset.tokenId, swarm, rate)).out;
}
