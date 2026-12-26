/**
 * Cold-Wallet Key — the signing authority for moving bridged tokens back
 * out of the native SWARM wallet to MintMe.
 *
 * Key authority comes from real custody, never from thin air:
 *  - A user with a Creator Coin Vault already has an engraved container —
 *    that vault acts as their key signer at no extra cost.
 *  - A user without one engraves a dedicated key container by locking
 *    1 mined SWARM (`vault-coin:coldkey:{userId}`). The SWARM is not
 *    burned — it is locked in the container's custody address, the same
 *    physical-custody rule as every other vault coin.
 *
 * The key itself is derived deterministically from the user's own identity
 * private key (never displayed, never stored raw — the identity key lives
 * in the session memory vault). Because it is derived, the same cold-key
 * address can always be recovered by its owner and by no one else.
 *
 * Withdrawals are signed by this key and broadcast to the MintMe network
 * directly. Receiving wallets do not need to connect to the app.
 */

import { Contract, type FallbackProvider, Interface, Wallet, keccak256, toUtf8Bytes } from "ethers";
import { get, put } from "../../store";
import type { SwarmCoin } from "../types";
import { COIN_MAX_WEIGHT } from "../types";
import { mintMeFallbackProvider } from "./mintmeRpc";
import { ethereumFallbackProvider } from "./ethereumRpc";

/** Mined SWARM locked to engrave a standalone cold-key container. */
export const COLD_KEY_ENGRAVING_SWARM = 1;

export function coldKeyVaultAddress(userId: string): string {
  return `vault:coldkey:${userId}`;
}
function coldKeyCoinId(userId: string): string {
  return `vault-coin:coldkey:${userId}`;
}

export type ColdKeyAuthority = { kind: "vault" } | { kind: "engraved" };

/**
 * Does this user hold key authority? A Creator Coin Vault counts; otherwise
 * the engraved 1-SWARM key container must exist. On a device that didn't
 * engrave it, the member's own payment into the container on the ledger is
 * proof, and the plate is made again from it.
 */
export async function getColdKeyAuthority(userId: string): Promise<ColdKeyAuthority | null> {
  if (!userId) return null;
  const { getVaultForUser } = await import("../creatorVault");
  if (await getVaultForUser(userId)) return { kind: "vault" };
  if (await get<SwarmCoin>("swarmCoins", coldKeyCoinId(userId))) return { kind: "engraved" };
  const [{ getSwarmChain }, { ownEntries }] = await Promise.all([import("../chain"), import("../ownEntries")]);
  const chain = getSwarmChain();
  await chain.whenReady();
  const paid = ownEntries(chain, userId, "token_transfer")
    .find((tx) => tx.to === coldKeyVaultAddress(userId) && (tx.amount ?? 0) >= COLD_KEY_ENGRAVING_SWARM);
  if (!paid) return null;
  await put("swarmCoins", platePaidAt(userId, paid.timestamp));
  return { kind: "engraved" };
}

/** The engraving plate that stands for the locked SWARM. */
function platePaidAt(userId: string, at: string): SwarmCoin {
  return {
    coinId: coldKeyCoinId(userId),
    weight: 0,
    maxWeight: COIN_MAX_WEIGHT,
    wrappedTokens: [],
    ownerId: coldKeyVaultAddress(userId),
    status: "vaulted",
    checkedForWrap: false,
    minedAt: at,
    fillState: "sealed",
    sealedAt: at,
    kind: "fungible",
    vaultAddress: coldKeyVaultAddress(userId),
    locked: true,
    custodyChain: [
      { at, from: userId, to: coldKeyVaultAddress(userId), reason: "Cold-wallet key engraved — 1 mined SWARM locked as signing authority" },
    ],
  };
}

/**
 * Engrave the standalone key container: locks 1 mined SWARM from the user
 * into the container's custody address and seals the engraving plate coin.
 * Idempotent. Throws on insufficient balance — nothing is minted or burned.
 */
export async function engraveColdKey(userId: string): Promise<SwarmCoin> {
  const authority = await getColdKeyAuthority(userId);
  const existing = await get<SwarmCoin>("swarmCoins", coldKeyCoinId(userId));
  if (existing) return existing;
  if (authority) {
    // A Creator Vault appeared meanwhile — no separate container needed.
    throw new Error("Your Creator Coin Vault already acts as your cold-wallet key");
  }
  const { transferSwarm } = await import("../token");
  const paid = await transferSwarm({
    from: userId,
    to: coldKeyVaultAddress(userId),
    amount: COLD_KEY_ENGRAVING_SWARM,
    meta: { vaultCustody: true, direction: "lock", reason: "Cold-wallet key engraving" },
    onceId: `coldkey:${userId}`,
  });
  const coin = platePaidAt(userId, paid.timestamp);
  await put("swarmCoins", coin);
  return coin;
}

export interface DerivedColdKey {
  /** The EVM address this key controls — the native wallet's cold-wallet face. */
  address: string;
  wallet: Wallet;
}

const receivingAddressKey = (userId: string) => `cold-key-address:${userId}`;
const validReceivingAddress = (address: unknown): address is string =>
  typeof address === "string" && /^0x[a-fA-F0-9]{40}$/.test(address) && !/^0x0{40}$/.test(address);

/** Store only the public address, never the derived secret or wallet object. */
export async function rememberColdKeyAddress(userId: string, identityKey: string): Promise<string> {
  const wallet = walletFromIdentityKey(identityKey);
  await put("meta", { k: receivingAddressKey(userId), v: { userId, address: wallet.address } });
  return wallet.address;
}

function walletFromIdentityKey(identityKey: string): Wallet {
  return new Wallet(keccak256(toUtf8Bytes(`swarm-coldkey:${identityKey.trim().toLowerCase()}`)));
}

/** Receiving needs a public address, not withdrawal signing authority. */
export async function getColdKeyReceivingAddress(userId: string): Promise<string> {
  const { getCurrentUser } = await import("../../auth");
  if (!userId || getCurrentUser()?.id !== userId) throw new Error("This wallet does not belong to the active account.");
  const saved = await get<{ k: string; v: { userId: string; address: string } }>("meta", receivingAddressKey(userId));
  if (saved?.v.userId === userId && validReceivingAddress(saved.v.address)) return saved.v.address;
  // Older unlocked sessions can establish the public address once, safely.
  // Never substitute the native display alias: it has no external signing key.
  return (await deriveColdKey(userId)).address;
}

/**
 * Derive the user's cold-wallet key from their identity private key.
 * Requires the unlocked session (passphrase) — the raw key never leaves
 * the wallet object and is never displayed.
 */
export async function deriveColdKey(userId: string): Promise<DerivedColdKey> {
  const { getCachedPrivateKey, getCurrentUser } = await import("../../auth");
  if (!userId || getCurrentUser()?.id !== userId) throw new Error("This wallet does not belong to the active account.");
  const identityKey = await getCachedPrivateKey();
  if (!identityKey) {
    throw new Error("Your signing vault is locked. Sign in again to unlock it; no tokens have moved.");
  }
  if (getCurrentUser()?.id !== userId) throw new Error("The active account changed. No tokens have moved.");
  const wallet = walletFromIdentityKey(identityKey);
  await put("meta", { k: receivingAddressKey(userId), v: { userId, address: wallet.address } });
  return { address: wallet.address, wallet };
}

const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);

function tokenChainProvider(network: "mintme" | "ethereum"): FallbackProvider {
  return network === "ethereum" ? ethereumFallbackProvider() : mintMeFallbackProvider();
}

/**
 * Move bridged tokens out of cold-wallet custody on the token's chain
 * (MintMe by default, or Ethereum mainnet). The same cold key controls the
 * same address on both chains. Verifies on-chain that the key actually holds
 * the tokens and some native gas (MINTME or ETH) before signing — a refusal
 * here means the SWARM ledger is never touched, so the native balance stays intact.
 */
export async function sendColdKeyTokenTransfer(p: {
  wallet: Wallet;
  tokenAddress: string;
  symbol: string;
  to: string;
  units: bigint;
  network?: "mintme" | "ethereum";
}): Promise<string> {
  const network = p.network ?? "mintme";
  const chainName = network === "ethereum" ? "Ethereum" : "MintMe";
  const gasSymbol = network === "ethereum" ? "ETH" : "MINTME";
  const provider = tokenChainProvider(network);
  const wallet = p.wallet.connect(provider);
  const token = new Contract(p.tokenAddress, ERC20.fragments, wallet);
  let held: bigint;
  let gas: bigint;
  try {
    [held, gas] = await Promise.all([
      token.balanceOf(wallet.address) as Promise<bigint>,
      provider.getBalance(wallet.address),
    ]);
  } catch {
    throw new Error(`Could not reach the ${chainName} network to verify the cold-wallet key. Check your connection and try again.`);
  }
  if (held < p.units) {
    throw new Error(
      `The cold-wallet key holds less ${p.symbol} on ${chainName} than your native balance records. ` +
        `Tokens deposited before the cold-wallet key existed sit at an older address this key cannot move.`,
    );
  }
  if (gas <= 0n) {
    throw new Error(
      `Your cold-wallet key address (${wallet.address}) holds the tokens but has no ${gasSymbol} for gas. ` +
        `Send ${gasSymbol} to this receiving address from any ${chainName} wallet, then retry.`,
    );
  }
  const tx = (await token.transfer(p.to, p.units)) as { hash: string };
  return String(tx.hash);
}
