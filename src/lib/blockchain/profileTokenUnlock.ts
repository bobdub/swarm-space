// Profile Token Supply Unlocking System
import { getProfileToken, saveProfileToken } from "./storage";
import { getCreditBalance } from "../credits";
import { get, put } from "../store";

interface TokenUnlockState {
  tokenId: string;
  userId: string;
  creditsAtDeployment: number;
  /** Credits up to which tokens have been unlocked. The next ones are measured from here, so none is unlocked twice. */
  lastCheckedCredits: number;
  lastUnlockedAt: string;
  /**
   * Credits when this rate began to count, for showing progress. Reset when
   * the unlock rate changes so legacy tokens don't back-fill at the new rate.
   */
  unlockBaseline?: number;
  /** Set when a baseline reset has already been applied. */
  baselineResetAt?: string;
}

/**
 * New economy rate: 100 tokens per 1,000 credits earned (0.1 tokens/credit).
 * Existing tokens have their baseline reset on first load after this ships so
 * they start earning from today under the new rate.
 */
const CREDITS_PER_TOKEN = 10;
const UNLOCK_RATE_VERSION = "2026-07-v2";

/**
 * Records the initial credit state when a token is deployed
 */
export async function recordTokenDeploymentCredits(userId: string, tokenId: string): Promise<void> {
  const currentCredits = await getCreditBalance(userId);
  
  const unlockState: TokenUnlockState = {
    tokenId,
    userId,
    creditsAtDeployment: currentCredits,
    lastCheckedCredits: currentCredits,
    lastUnlockedAt: new Date().toISOString(),
  };
  
  await put("tokenUnlockStates", unlockState);
  console.log(`[Token Unlock] Recorded deployment state for ${tokenId} at ${currentCredits} credits`);
}

const checking = new Map<string, Promise<void>>();

/**
 * Unlocks supply for the credits earned since the last unlock. One check at a
 * time, across tabs too: several parts of the page ask at the same moment.
 */
export function checkAndUnlockTokenSupply(userId: string): Promise<void> {
  const running = checking.get(userId);
  if (running) return running;
  const work = (typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request(`token-unlock:${userId}`, () => unlockEarnedSupply(userId)) as Promise<void>
    : unlockEarnedSupply(userId)
  ).finally(() => { checking.delete(userId); });
  checking.set(userId, work);
  return work;
}

async function unlockEarnedSupply(userId: string): Promise<void> {
  const token = await getProfileToken(userId);
  if (!token) return;

  const unlockState = await get<TokenUnlockState>("tokenUnlockStates", token.tokenId);
  if (!unlockState) {
    // Normal for tokens deployed before unlock tracking — silent return
    return;
  }

  const currentCredits = await getCreditBalance(userId);
  // Reset baseline on first run after the rate change so pre-existing tokens
  // don't back-fill unlock at the new (lower) rate. Option C from the plan.
  if (unlockState.baselineResetAt !== UNLOCK_RATE_VERSION) {
    unlockState.unlockBaseline = currentCredits;
    unlockState.lastCheckedCredits = currentCredits;
    unlockState.baselineResetAt = UNLOCK_RATE_VERSION;
    await put("tokenUnlockStates", unlockState);
    console.log(`[Token Unlock] Baseline reset for ${token.ticker} at ${currentCredits} credits`);
    return;
  }
  const creditsEarned = currentCredits - unlockState.lastCheckedCredits;
  
  if (creditsEarned <= 0) return;

  // Calculate how many tokens should be unlocked
  const tokensToUnlock = Math.floor(creditsEarned / CREDITS_PER_TOKEN);
  if (tokensToUnlock <= 0) return;
  const newSupply = Math.min(token.supply + tokensToUnlock, token.maxSupply);
  
  if (newSupply > token.supply) {
    const actualUnlocked = newSupply - token.supply;

    // Noted first: a page closed half-way must not unlock the same again. A part of a token is carried over.
    unlockState.lastCheckedCredits += tokensToUnlock * CREDITS_PER_TOKEN;
    unlockState.lastUnlockedAt = new Date().toISOString();
    await put("tokenUnlockStates", unlockState);
    
    // Update token supply
    token.supply = newSupply;
    await saveProfileToken(token);
    
    // Add unlocked tokens to user's holdings
    const { addProfileTokens } = await import("./profileTokenBalance");
    await addProfileTokens({
      userId,
      tokenId: token.tokenId,
      ticker: token.ticker,
      creatorUserId: userId,
      amount: actualUnlocked,
    });
    
    console.log(`[Token Unlock] Unlocked ${actualUnlocked} ${token.ticker} tokens (${token.supply}/${token.maxSupply})`);
  }
}

/**
 * Gets the unlock progress for a token
 */
export async function getTokenUnlockProgress(userId: string): Promise<{
  currentSupply: number;
  maxSupply: number;
  creditsEarned: number;
  creditsNeededForMax: number;
  percentUnlocked: number;
} | null> {
  const token = await getProfileToken(userId);
  if (!token) return null;

  const unlockState = await get<TokenUnlockState>("tokenUnlockStates", token.tokenId);
  if (!unlockState) return null;

  const currentCredits = await getCreditBalance(userId);
  const baseline = unlockState.unlockBaseline ?? unlockState.creditsAtDeployment;
  const creditsEarned = Math.max(0, currentCredits - baseline);
  const creditsNeededForMax = Math.ceil((token.maxSupply - token.supply) * CREDITS_PER_TOKEN);
  const percentUnlocked = (token.supply / token.maxSupply) * 100;

  return {
    currentSupply: token.supply,
    maxSupply: token.maxSupply,
    creditsEarned,
    creditsNeededForMax,
    percentUnlocked,
  };
}
