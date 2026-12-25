import { getCachedPrivateKey, getCurrentUser } from "../auth";
import type { SwarmTransaction } from "./types";
import { signWalletTip } from "./wallets/tipSignature";

/**
 * Sign a ledger entry with the signed-in member's identity key. When the
 * wallet is locked, or the entry belongs to someone else, it goes out with an
 * empty signature: honestly unsigned, never a placeholder that looks signed.
 */
export async function signAsMember(tx: SwarmTransaction): Promise<SwarmTransaction> {
  const unsigned = { ...tx, signature: "" };
  try {
    const user = getCurrentUser();
    if (!user?.publicKey || user.id !== tx.from) return unsigned;
    const privateKey = await getCachedPrivateKey();
    if (!privateKey) return unsigned;
    return await signWalletTip({ ...unsigned, publicKey: user.publicKey }, privateKey);
  } catch {
    return unsigned;
  }
}
