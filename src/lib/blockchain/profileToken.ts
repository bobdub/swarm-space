// Creator Token Deployment on SWARM blockchain
// One per account, 10,000 max supply; Credits OR SWARM fund the same market.
import { networkIso } from "@/lib/time/networkStamp";
import { networkNow } from "@/lib/time/networkClock";
import { usesBackedPrice } from "./creatorPricing";
import {
  CreatorToken,
  SwarmTransaction,
  CREATOR_TOKEN_MAX_SUPPLY,
  CREATOR_TOKEN_INITIAL_UNLOCK_FRACTION,
  CREATOR_TOKEN_INITIAL_CREATOR_SEED,
  CREATOR_VAULT_BUYBACK_SHARE,
  CREATOR_VAULT_STABILITY_SHARE,
  CREATOR_VAULT_CREATOR_SHARE,
} from "./types";
// Keep ProfileToken alias for backward compat
import type { ProfileToken } from "./types";
import { getSwarmChain } from "./chain";
import { recordEntry } from "./memberSignature";
import { generateTransactionId, generateTokenId } from "./crypto";
import { getProfileToken, saveProfileToken } from "./storage";
import { withCreatorMarketOperation } from "./creatorMarketOperation";

/** Best-effort push of a market snapshot to connected mesh peers. */
async function broadcastMarketToMesh(tokenId: string): Promise<void> {
  try {
    const { getSwarmMeshStandalone } = await import("../p2p/swarmMesh.standalone");
    await getSwarmMeshStandalone().broadcastMarketSnapshot(tokenId);
  } catch (err) {
    console.warn("[CreatorToken] Market broadcast skipped:", err);
  }
}

export async function deployProfileToken(params: {
  userId: string;
  name: string;
  ticker: string;
  description?: string;
  image?: string;
  paymentAsset?: "credits" | "swarm";
}): Promise<{ token: ProfileToken; transaction: SwarmTransaction }> {
  return withCreatorMarketOperation(`deployment:${params.userId}`, () => deployProfileTokenUnlocked(params));
}

async function deployProfileTokenUnlocked(params: {
  userId: string; name: string; ticker: string; description?: string; image?: string;
  paymentAsset?: "credits" | "swarm";
}): Promise<{ token: ProfileToken; transaction: SwarmTransaction }> {
  if (!/^[A-Z]{3,5}$/.test(params.ticker)) throw new Error("Ticker must be 3-5 uppercase letters");
  if (!params.name.trim()) throw new Error("Token name is required");
  const paymentAsset = params.paymentAsset ?? "credits";
  if (paymentAsset !== "credits" && paymentAsset !== "swarm") throw new Error("Select Credits or SWARM");
  const { getCreditBalance, deductCredits, awardVaultCredits } = await import("../credits");
  const { getDeployPricing } = await import("./deployPricing");
  const pricing = await getDeployPricing();
  const onCredits = paymentAsset === "credits" && usesBackedPrice(networkNow());
  if (paymentAsset === "credits") {
    // Recheck the live market just before payment; the vault's limits must allow the release.
    const [{ getMarketVaultState }, { quoteVaultBuy }] = await Promise.all([import("./marketVault"), import("./marketVaultPricing")]);
    const balance = await getCreditBalance(params.userId);
    const quote = quoteVaultBuy(await getMarketVaultState(), pricing.creatorTokenSwarm, balance);
    pricing.creatorTokenCredits = Math.max(pricing.creatorTokenCredits, quote.credits);
    if (balance < pricing.creatorTokenCredits) {
      throw new Error(`Insufficient Credits. Need ${pricing.creatorTokenCredits} Credits to deploy a Creator Token.`);
    }
    // From the fork on the market opens on the Credits themselves, so the vault's limits only decide when its SWARM follows.
    if (!onCredits) {
      if (quote.error) throw new Error(quote.error);
      await (await import("./creditWrapping")).assertRoomForCredits(pricing.creatorTokenSwarm);
    }
  } else {
    const { getSwarmBalance } = await import("./token");
    const swarmBalance = await getSwarmBalance(params.userId);
    if (swarmBalance < pricing.creatorTokenSwarm) {
      throw new Error(`Insufficient SWARM. Need ${pricing.creatorTokenSwarm} SWARM to launch the token market.`);
    }
  }

  // Check if user already has a profile token
  const existing = await getProfileToken(params.userId);

  if (existing) {
    if (existing.closedAt) {
      throw new Error("This creator token was permanently closed and cannot be redeployed.");
    }
    const { hasProfileTokenBeenUsed } = await import("./profileTokenUsage");
    const used = await hasProfileTokenBeenUsed(existing.userId, existing.tokenId);

    if (used) {
      throw new Error("Profile token already in use and cannot be redeployed");
    }
  }

  // Supply unlock model:
  //   • 40% of max supply is unlocked and marketable at deployment.
  //   • Remaining 60% unlocks gradually as the creator earns credits.
  const initialSupply = Math.floor(CREATOR_TOKEN_MAX_SUPPLY * CREATOR_TOKEN_INITIAL_UNLOCK_FRACTION);
  const creatorSeed = CREATOR_TOKEN_INITIAL_CREATOR_SEED;
  const tokenId = existing ? existing.tokenId : generateTokenId();

  const profileToken: CreatorToken = {
    tokenId,
    userId: params.userId,
    name: params.name,
    ticker: params.ticker,
    supply: initialSupply,
    maxSupply: CREATOR_TOKEN_MAX_SUPPLY,
    deployedAt: new Date().toISOString(),
    contractAddress: `swarm://${tokenId}`,
    description: params.description,
    image: params.image,
  };

  const unsigned: SwarmTransaction = {
    id: generateTransactionId(),
    type: "profile_token_deploy",
    from: params.userId,
    to: params.userId,
    tokenId,
    amount: creatorSeed,
    timestamp: networkIso(),
    signature: "",
    publicKey: params.userId,
    nonce: Date.now(),
    fee: 0,
    meta: {
      tokenName: params.name,
      ticker: params.ticker,
      maxSupply: CREATOR_TOKEN_MAX_SUPPLY,
      initialSupply,
      creatorSeed,
      seedSwarm: pricing.creatorTokenSwarm,
      communityShare: Math.round(pricing.creatorTokenSwarm * (1 - CREATOR_VAULT_BUYBACK_SHARE - CREATOR_VAULT_STABILITY_SHARE - CREATOR_VAULT_CREATOR_SHARE) * 1e6) / 1e6,
      pricing,
      paymentAsset,
      paidAmount: paymentAsset === "credits" ? pricing.creatorTokenCredits : pricing.creatorTokenSwarm,
      // Shared with the payment into the vault: the ledger takes both or neither.
      // Credits are the payment themselves: the SWARM released for them may follow later.
      ...(onCredits ? {} : { operationId: deploymentOperation(tokenId) }),
    },
  };

  // Initialize the Creator Vault and seed it with the deployment fee as the
  // first sale — 40/40/15/5 split, creator receives `creatorSeed` tokens.
  // The fee is locked into the vault address as real custody (never burned)
  // and engraved onto the vault's locked container coin.
  const { ensureCreatorVault, saveCreatorVault, computeTier } = await import("./creatorVault");

  const swarmSeed = pricing.creatorTokenSwarm;
  const buyback = Math.round(swarmSeed * CREATOR_VAULT_BUYBACK_SHARE * 1e6) / 1e6;
  const stability = Math.round(swarmSeed * CREATOR_VAULT_STABILITY_SHARE * 1e6) / 1e6;
  const creatorEarn = Math.round(swarmSeed * CREATOR_VAULT_CREATOR_SHARE * 1e6) / 1e6;
  const community = Math.round((swarmSeed - buyback - stability - creatorEarn) * 1e6) / 1e6;

  const { lockIntoCreatorVault } = await import("./creatorVaultCustody");
  const chain = getSwarmChain();
  let transaction: SwarmTransaction | null = null;
  // Credits are collected first; if the deployment cannot be written they are returned.
  if (paymentAsset === "credits") {
    await deductCredits(params.userId, pricing.creatorTokenCredits, "Creator Token Deployment");
  }
  try {
    if (onCredits) {
      transaction = await recordEntry(chain, unsigned);
    } else {
      await lockIntoCreatorVault({
        fromId: paymentAsset === "credits" ? "community-pool" : params.userId,
        tokenId,
        creatorUserId: params.userId,
        amount: swarmSeed,
        split: { buyback, stability, creator: creatorEarn, community },
        reason: "Creator Token market launch fee",
        operationId: deploymentOperation(tokenId),
        ...(paymentAsset === "credits" ? { creditsLocked: pricing.creatorTokenCredits } : {}),
      });
    }
  } catch (error) {
    if (paymentAsset === "credits") {
      await awardVaultCredits(params.userId, pricing.creatorTokenCredits, "Creator Token deployment refund");
    }
    throw error;
  }
  const vault = await ensureCreatorVault(tokenId, params.userId);
  if (onCredits) {
    // The layers follow from the ledger: the liquidity is in Credits until the Market Vault releases SWARM for it.
    vault.creditBacking = Math.round((vault.creditBacking ?? 0) * 1e6 + (buyback + stability) * 1e6) / 1e6;
  } else {
    vault.buybackReserve += buyback;
    vault.stabilityFloor += stability;
    vault.creatorEarnings += creatorEarn;
    vault.communityContributed += community;
    vault.totalDeposited += swarmSeed;
  }
  vault.circulatingSupply += creatorSeed;
  vault.currentTier = computeTier(vault);
  await saveCreatorVault(vault);

  transaction ??= await recordEntry(chain, unsigned);
  if (!onCredits) {
    const { passOnCommunityShare } = await import("./creatorVaultLedger");
    const passedOn = await passOnCommunityShare(tokenId, params.userId, { operationId: deploymentOperation(tokenId) });
    if (passedOn > 0) {
      vault.communityForwarded = Math.round(((vault.communityForwarded ?? 0) + passedOn) * 1e6) / 1e6;
      await saveCreatorVault(vault);
    }
  }

  await saveProfileToken(profileToken);

  // Seed the creator with `creatorSeed` tokens as the first "sale", backed by
  // the selected payment's real SWARM backing routed through the vault.
  const { addProfileTokens } = await import("./profileTokenBalance");
  await addProfileTokens({
    userId: params.userId,
    tokenId,
    ticker: params.ticker,
    creatorUserId: params.userId,
    amount: creatorSeed,
  });

  if (onCredits) {
    try {
      const { settleOpeningCredits } = await import("./creatorVaultLedger");
      await settleOpeningCredits(params.userId, tokenId);
    } catch (err) {
      console.log("[CreatorToken] The market opens on Credits; its SWARM follows when the Market Vault can release it:", (err as Error).message);
    }
  }

  // Record deployment state for gradual unlock
  const { recordTokenDeploymentCredits } = await import("./profileTokenUnlock");
  await recordTokenDeploymentCredits(params.userId, tokenId);

  try {
    const { derivePoolFromChain } = await import("./storage");
    await derivePoolFromChain();
  } catch (err) {
    console.warn("[CreatorToken] Community pool derivation failed:", err);
  }

  // Push the new market to connected peers so it appears on their profiles.
  await broadcastMarketToMesh(tokenId);

  console.log(
    `[CreatorToken] Deployed ${params.ticker} — supply ${initialSupply}/${CREATOR_TOKEN_MAX_SUPPLY} unlocked, ` +
      `seeded ${creatorSeed} tokens to creator via ${swarmSeed} SWARM vault split`,
  );

  return { token: profileToken, transaction };
}

/**
 * Update (or clear) the wide banner image on a creator token.
 * Pure metadata edit — no credits, no SWARM, no chain transaction.
 */
export async function updateCreatorTokenBanner(
  userId: string,
  banner: string | null,
): Promise<CreatorToken> {
  const token = await getProfileToken(userId);
  if (!token) throw new Error("Creator token not deployed");

  const next: CreatorToken = { ...token };
  if (banner) next.banner = banner;
  else delete next.banner;

  await saveProfileToken(next);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-token-updated", { detail: next }));
  }

  await broadcastMarketToMesh(next.tokenId);

  return next;
}

/** @deprecated Use deployProfileToken — Creator Tokens are one-per-account */
export async function mintProfileToken(params: {
  userId: string;
  amount: number;
  recipient: string;
}): Promise<SwarmTransaction> {
  const token = await getProfileToken(params.userId);
  if (!token) {
    throw new Error("Profile token not deployed");
  }

  if (token.supply + params.amount > token.maxSupply) {
    throw new Error(`Cannot exceed max supply of ${token.maxSupply}`);
  }

  const unsigned: SwarmTransaction = {
    id: generateTransactionId(),
    type: "token_mint",
    from: params.userId,
    to: params.recipient,
    amount: params.amount,
    tokenId: token.tokenId,
    timestamp: networkIso(),
    signature: "",
    publicKey: params.userId,
    nonce: Date.now(),
    fee: 0,
    meta: {
      profileToken: true,
      ticker: token.ticker,
    },
  };

  const chain = getSwarmChain();
  const transaction = await recordEntry(chain, unsigned);

  // Update supply
  token.supply += params.amount;
  await saveProfileToken(token);

  // Track recipient's balance
  const { addProfileTokens } = await import("./profileTokenBalance");
  await addProfileTokens({
    userId: params.recipient,
    tokenId: token.tokenId,
    ticker: token.ticker,
    creatorUserId: params.userId,
    amount: params.amount,
  });

  return transaction;
}

/** Names a deployment and the payment into its vault as one operation. */
export const deploymentOperation = (tokenId: string): string => `creator-deploy:${tokenId}`;

/**
 * A deployment whose price never reached its vault did not happen. The chain
 * lets go of a payment it can't fund (the SWARM was spent elsewhere first) and,
 * with it, of the deployment it paid for. This device then takes back what it
 * wrote down ahead of the ledger: the token, the vault's layers and the
 * creator's opening tokens, and returns Credits it took. Without this the
 * market stood with layers its vault never held, and every sell-back, claim
 * and closure was refused for good.
 */
export async function undoUnlandedDeployment(dropped: readonly SwarmTransaction[]): Promise<string | null> {
  const deploy = dropped.find((tx) => tx.type === "profile_token_deploy" && tx.tokenId
    && tx.meta?.operationId === deploymentOperation(tx.tokenId));
  if (!deploy?.tokenId) return null;
  const tokenId = deploy.tokenId;
  const chain = getSwarmChain();
  // Only when neither the deployment nor its payment is on the ledger any more.
  const stillThere = [...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()]
    .some((tx) => tx.id === deploy.id || tx.meta?.operationId === deploy.meta?.operationId);
  if (stillThere) return null;
  const token = await getProfileToken(deploy.from);
  if (!token || token.tokenId !== tokenId) return null;
  const { remove } = await import("../store");
  const { getProfileTokenHolding } = await import("./profileTokenBalance");
  const holding = await getProfileTokenHolding(deploy.from, tokenId);
  await remove("profileTokens", deploy.from);
  await remove("creatorVaults", tokenId);
  if (holding) await remove("profileTokenHoldings", (holding as { id?: string }).id ?? `${deploy.from}-${tokenId}`);
  const credits = deploy.meta?.paymentAsset === "credits" ? Number(deploy.meta?.paidAmount) : 0;
  if (Number.isSafeInteger(credits) && credits > 0 && dropped.some((tx) => tx.type === "credit_lock" && tx.meta?.operationId === deploy.meta?.operationId)) {
    const { awardVaultCredits } = await import("../credits");
    await awardVaultCredits(deploy.from, credits, "Creator Token deployment refund");
  }
  try {
    // Tell the creator: the token they just made is gone from their wallet, and why.
    const { put } = await import("../store");
    await put("notifications", {
      id: `creator-deploy-undone:${deploy.id}`, userId: deploy.from, type: "wallet_deposit", triggeredBy: deploy.from, triggeredByName: token.ticker.slice(0, 16),
      title: `${token.ticker.slice(0, 16)} was not deployed`,
      content: credits > 0
        ? "Its price could not reach the vault, so the deployment was undone and your Credits were returned. You can deploy again."
        : "Its SWARM could not reach the vault, so the deployment was undone. Nothing was charged. You can deploy again.",
      link: "/wallet", linkLabel: "Open my wallet", read: false, createdAt: new Date().toISOString(),
    });
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("notifications-updated", { detail: { userId: deploy.from } }));
  } catch { /* the notice is best-effort */ }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId, source: "deployment-undone" } }));
    window.dispatchEvent(new CustomEvent("creator-deployment-undone", { detail: { tokenId, ticker: token.ticker } }));
  }
  console.warn(`[CreatorToken] ${token.ticker} was not deployed: its price never reached the vault. Nothing was charged.`);
  return tokenId;
}

if (typeof window !== "undefined") {
  window.addEventListener("swarm-spend-refused", (event) => {
    const dropped = (event as CustomEvent<{ transactions?: SwarmTransaction[] }>).detail?.transactions;
    if (dropped?.length) void undoUnlandedDeployment(dropped).catch((err) => console.warn("[CreatorToken] Could not undo a deployment that never landed:", err));
  });
}

export async function getUserProfileToken(userId: string): Promise<CreatorToken | null> {
  const token = await getProfileToken(userId);
  if (!token) return null;
  // Legacy migration: tokens deployed before Creator Vaults existed have no
  // vault and often have supply=0 (old semantics tracked mint count). Waive
  // the 50 SWARM fee for these users and back-fill:
  //   • ensure a vault exists (empty — no deposits since fee was never paid)
  //   • lift `supply` to the 40% initial unlock so the market has stock
  //   • seed the creator's balance with the 100-token creator seed if empty
  try {
    const { getCreatorVault, ensureCreatorVault, saveCreatorVault, computeTier } =
      await import("./creatorVault");
    const existingVault = await getCreatorVault(token.tokenId);
    if (!existingVault) {
      const vault = await ensureCreatorVault(token.tokenId, token.userId);
      const initialUnlock = Math.floor(
        CREATOR_TOKEN_MAX_SUPPLY * CREATOR_TOKEN_INITIAL_UNLOCK_FRACTION,
      );
      let changed = false;
      if (!token.supply || token.supply < initialUnlock) {
        token.supply = Math.max(token.supply || 0, initialUnlock);
        changed = true;
      }
      if (changed) {
        await saveProfileToken(token);
      }
      // Seed creator with 100 tokens if they don't hold any of their own token
      try {
        const { getProfileTokenHolding, addProfileTokens } = await import(
          "./profileTokenBalance"
        );
        const held = await getProfileTokenHolding(token.userId, token.tokenId);
        if (!held || held.amount <= 0) {
          await addProfileTokens({
            userId: token.userId,
            tokenId: token.tokenId,
            ticker: token.ticker,
            creatorUserId: token.userId,
            amount: CREATOR_TOKEN_INITIAL_CREATOR_SEED,
          });
          vault.circulatingSupply += CREATOR_TOKEN_INITIAL_CREATOR_SEED;
          vault.currentTier = computeTier(vault);
          await saveCreatorVault(vault);
        }
      } catch (err) {
        console.warn("[CreatorToken] Legacy seed backfill skipped:", err);
      }
      console.log(
        `[CreatorToken] Legacy token ${token.ticker} migrated — vault created, ` +
          `deploy fee waived, supply=${token.supply}/${token.maxSupply}`,
      );
    }
  } catch (err) {
    console.warn("[CreatorToken] Legacy migration skipped:", err);
  }
  return token;
}

/** Alias for getUserProfileToken */
export const getUserCreatorToken = getUserProfileToken;

export function getMaxProfileTokenSupply(): number {
  return CREATOR_TOKEN_MAX_SUPPLY;
}
