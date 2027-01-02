import { assertMayAct } from "../agents/citizenship/mayAct";
import { getCachedPrivateKey, getCurrentUser } from "../auth";
import { requiredSigner } from "./ledgerRules";
import type { SwarmTransaction } from "./types";
import { forgetUnsigned, rememberUnsigned, unsignedEntryIds } from "./unsignedEntries";
import { signWalletTip } from "./wallets/tipSignature";

/**
 * Sign a ledger entry with the signed-in member's identity key. When the
 * wallet is locked, or the entry needs someone else's signature, it goes out
 * with an empty one: honestly unsigned, never a placeholder that looks signed.
 * An entry out of a vault or escrow is signed by the member carrying it out.
 */
export async function signAsMember(tx: SwarmTransaction): Promise<SwarmTransaction> {
  const unsigned = { ...tx, signature: "" };
  try {
    const user = getCurrentUser();
    if (!user?.publicKey) return unsigned;
    const signer = requiredSigner(tx) ?? "from";
    if (signer !== "member" && user.id !== (signer === "from" ? tx.from : tx.to)) return unsigned;
    const privateKey = await getCachedPrivateKey();
    if (!privateKey) return unsigned;
    return await signWalletTip({ ...unsigned, publicKey: user.publicKey }, privateKey);
  } catch {
    return unsigned;
  }
}

interface PendingLedger {
  getPendingTransactions(): SwarmTransaction[];
  replacePendingTransaction(tx: SwarmTransaction): boolean;
}

/**
 * Put an entry this device wrote on the ledger, signed. With the wallet
 * locked it waits in pending and `signOwnPendingEntries` signs it later, so
 * nothing a member did is lost.
 */
export async function recordEntry(chain: { addTransaction(tx: SwarmTransaction): void }, tx: SwarmTransaction): Promise<SwarmTransaction> {
  await assertMayAct();
  const entry = await signAsMember(tx);
  chain.addTransaction(entry);
  if (!entry.signature) rememberUnsigned(entry.id);
  return entry;
}

/** Sign the entries this device wrote while the wallet was locked. Returns how many were signed. */
export async function signOwnPendingEntries(chain: PendingLedger): Promise<number> {
  const waiting = unsignedEntryIds();
  if (waiting.length === 0) return 0;
  const pending = new Map(chain.getPendingTransactions().map((tx) => [tx.id, tx]));
  const settled = new Set<string>();
  let signed = 0;
  for (const id of waiting) {
    const tx = pending.get(id);
    // Mined or withdrawn in the meantime, or signed some other way: nothing left to do.
    if (!tx || tx.signature) { settled.add(id); continue; }
    const entry = await signAsMember(tx);
    if (!entry.signature) continue;
    settled.add(id);
    if (chain.replacePendingTransaction(entry)) signed++;
  }
  forgetUnsigned(settled);
  return signed;
}
