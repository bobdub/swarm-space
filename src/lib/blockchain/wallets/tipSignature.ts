import { CHAIN_ID, NATIVE_ASSET_ID } from "@/lib/blockchain/network";
import { arrayBufferToBase64, base64ToArrayBuffer, computeUserId } from "@/lib/crypto";
import type { SwarmTransaction } from "../types";
import { isNativeMintMeTip } from "./nativeMintmeLedger";
import { isNativeEthTip } from "./nativeEth";
import { isCustomTokenTip } from "../deposits/customTokenTips";
import { isCreatorTokenTip } from "./creatorTokenTips";
import { hasValidTipWeight } from "./tipWeight";
import { INFINITY_GIFT_VAULT } from "../infinity/vaults";
import { canonicalJsonBytes } from "@/lib/utils/canonicalJson";

function fields(tx: SwarmTransaction) {
  return {
    id: tx.id, type: tx.type, from: tx.from, to: tx.to, amount: tx.amount,
    tokenId: tx.tokenId ?? null, chainId: tx.chainId ?? CHAIN_ID,
    timestamp: tx.timestamp, nonce: tx.nonce, fee: tx.fee, meta: tx.meta,
  };
}

/** Original encoding: depends on the key order of `meta` as it arrived. */
function legacyPayload(tx: SwarmTransaction): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(fields(tx)));
}

/** Order-independent encoding (sorted keys at every level). */
function canonicalPayload(tx: SwarmTransaction): Uint8Array<ArrayBuffer> {
  return canonicalJsonBytes(fields(tx)) as Uint8Array<ArrayBuffer>;
}

/**
 * Peers running older builds only verify the legacy encoding, so tips are
 * still SIGNED that way for now. Verification already accepts both; flip this
 * once a release with dual verification has rolled out to the mesh.
 */
export const SIGN_TIPS_CANONICALLY = false;

function payload(tx: SwarmTransaction): Uint8Array<ArrayBuffer> {
  return SIGN_TIPS_CANONICALLY ? canonicalPayload(tx) : legacyPayload(tx);
}

export async function signWalletTip(tx: SwarmTransaction, privateKey: string): Promise<SwarmTransaction> {
  // Identity keys use the same P-256 encoding; import for signing without exporting a new key.
  const key = await crypto.subtle.importKey("pkcs8", base64ToArrayBuffer(privateKey),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, payload(tx));
  return { ...tx, signature: arrayBufferToBase64(signature) };
}

export async function verifyWalletTip(tx: SwarmTransaction): Promise<boolean> {
  try {
    if (tx.type !== "wallet_tip" || await computeUserId(tx.publicKey) !== tx.from) return false;
    if (!Number.isFinite(tx.amount) || (tx.amount ?? 0) <= 0 || tx.from === tx.to || tx.fee !== 0) return false;
    // Only creator-token tips name a token, and they check it against their asset id.
    const creator = isCreatorTokenTip(tx);
    if ((tx.tokenId && !creator) || (tx.chainId ?? CHAIN_ID) !== CHAIN_ID) return false;
    if (tx.meta?.assetId !== NATIVE_ASSET_ID && !isNativeMintMeTip(tx) && !isNativeEthTip(tx) && !isCustomTokenTip(tx) && !creator) return false;
    if (tx.meta?.assetId === NATIVE_ASSET_ID && tx.meta?.currency === "MINTME") return false;
    // The weight is inside the signed meta; format 2 must name a known tier and only SWARM carries one.
    if (!hasValidTipWeight(tx)) return false;
    if ((!/^[a-f0-9]{16}$/.test(tx.to) && tx.to !== INFINITY_GIFT_VAULT) || !tx.id || tx.id.length > 128 || !Number.isSafeInteger(tx.nonce)) return false;
    if (!Number.isFinite(Date.parse(tx.timestamp))) return false;
    const key = await crypto.subtle.importKey("spki", base64ToArrayBuffer(tx.publicKey),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const sig = base64ToArrayBuffer(tx.signature);
    for (const p of [canonicalPayload(tx), legacyPayload(tx)]) {
      if (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, p)) return true;
    }
    return false;
  } catch { return false; }
}

/** The member whose identity key signed `tx`, in either encoding, or null when no valid signature is on it. */
export async function ledgerSigner(tx: SwarmTransaction): Promise<string | null> {
  try {
    if (!tx.publicKey || !tx.signature) return null;
    const key = await crypto.subtle.importKey("spki", base64ToArrayBuffer(tx.publicKey),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const sig = base64ToArrayBuffer(tx.signature);
    for (const p of [canonicalPayload(tx), legacyPayload(tx)]) {
      if (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, p)) return await computeUserId(tx.publicKey);
    }
    return null;
  } catch { return null; }
}

/**
 * Check that `tx` is signed by the identity key that owns `tx.from`. Used for
 * ledger entries other than tips that move a member's SWARM, so peers never
 * accept a spend its owner did not sign.
 */
export async function verifyLedgerSignature(tx: SwarmTransaction): Promise<boolean> {
  return !!tx.from && await ledgerSigner(tx) === tx.from;
}

/** A member's Support the Vault donation, well formed and signed by the donor. */
export async function verifyPoolDonation(tx: SwarmTransaction): Promise<boolean> {
  if (tx.type !== "pool_donate" || tx.to !== "community-pool" || !tx.from || tx.from === "system") return false;
  if (!Number.isFinite(tx.amount) || (tx.amount ?? 0) <= 0 || tx.fee !== 0) return false;
  if (tx.tokenId || (tx.chainId ?? CHAIN_ID) !== CHAIN_ID) return false;
  if (!tx.id || tx.id.length > 128 || !Number.isSafeInteger(tx.nonce) || !Number.isFinite(Date.parse(tx.timestamp))) return false;
  return verifyLedgerSignature(tx);
}

/**
 * A member's SWARM transfer (a bar drink, a Trading Stand payment, a vault
 * purchase), well formed and signed by the member. Vault, escrow and stand
 * accounts have no key; their transfers are only balance-checked.
 */
export async function verifySwarmTransfer(tx: SwarmTransaction): Promise<boolean> {
  if (tx.type !== "token_transfer" || !tx.from || tx.from === "system" || !tx.to || tx.from === tx.to) return false;
  if (!Number.isFinite(tx.amount) || (tx.amount ?? 0) <= 0 || !Number.isFinite(tx.fee) || tx.fee < 0) return false;
  if (tx.tokenId || (tx.chainId ?? CHAIN_ID) !== CHAIN_ID) return false;
  if (!tx.id || tx.id.length > 128 || !Number.isSafeInteger(tx.nonce) || !Number.isFinite(Date.parse(tx.timestamp))) return false;
  return verifyLedgerSignature(tx);
}

/**
 * A member's Credits or token gift to the Market Vault, as Support the Vault
 * records it. The donor's own device writes it, so it may travel to peers
 * before it is mined only when the donor signed it.
 */
export function isVaultDonationRecord(tx: Pick<SwarmTransaction, "type" | "from" | "to" | "meta"> | null | undefined): boolean {
  return !!tx && tx.type === "custom_token_transfer" && tx.to === "community-pool"
    && !!tx.from && tx.from !== "system" && tx.from !== "community-pool"
    && tx.meta?.marketVault === true && tx.meta?.direction === "donation";
}

/** A Support the Vault Credits or token donation, well formed and signed by the donor. */
export async function verifyVaultDonation(tx: SwarmTransaction): Promise<boolean> {
  if (!isVaultDonationRecord(tx)) return false;
  if (!Number.isFinite(tx.amount) || (tx.amount ?? 0) <= 0 || tx.fee !== 0) return false;
  if (typeof tx.meta?.currency !== "string" || !tx.meta.currency) return false;
  if (!tx.id || tx.id.length > 128 || !Number.isSafeInteger(tx.nonce) || !Number.isFinite(Date.parse(tx.timestamp))) return false;
  return verifyLedgerSignature(tx);
}

/**
 * A member's one-time claim moving SWARM rewards issued on their own device
 * onto the shared chain (the legacy-reward hard fork). Signed by the member,
 * credits only the member, capped.
 */
export async function verifyLegacyRewardClaim(tx: SwarmTransaction): Promise<boolean> {
  const { LEGACY_CLAIM_MAX, isLegacyRewardClaim } = await import("../issuance");
  if (!isLegacyRewardClaim(tx) || !tx.from || tx.from !== tx.to || tx.from === "system") return false;
  if (!Number.isFinite(tx.amount) || (tx.amount ?? 0) <= 0 || (tx.amount ?? 0) > LEGACY_CLAIM_MAX + 1e-9 || tx.fee !== 0) return false;
  if (tx.tokenId || (tx.chainId ?? CHAIN_ID) !== CHAIN_ID) return false;
  if (!tx.id || tx.id.length > 128 || !Number.isSafeInteger(tx.nonce) || !Number.isFinite(Date.parse(tx.timestamp))) return false;
  const ids = tx.meta?.mintIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 10_000 || !ids.every((id) => typeof id === "string" && id.length <= 128)) return false;
  return verifyLedgerSignature(tx);
}
