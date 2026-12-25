/**
 * Credits transfers carry the sender's signature. A transfer whose signature
 * doesn't match its sender is refused; one with none (sent by a version from
 * before signatures) is still taken until ENTRY_PROOF_CUTOFF_MS.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { ENTRY_PROOF_CUTOFF_MS } from '@/lib/blockchain/issuance';
import { networkNow } from '@/lib/time/networkClock';
import type { CreditTransaction } from '@/types';
import { proveAs, provenBy, stableText } from './identityProof';

function transferText(tx: CreditTransaction): string {
  return stableText([
    'swarm-credit-transfer:v1', networkScoped('credits'),
    tx.id, tx.fromUserId, tx.toUserId, tx.amount, tx.type, tx.postId, tx.createdAt, tx.meta,
  ]);
}

/** The transfer with its sender's signature, or as it is when their key isn't at hand. */
export async function signCreditTransfer(tx: CreditTransaction): Promise<CreditTransaction> {
  const { proof: _old, ...bare } = tx;
  void _old;
  const proof = await proveAs(tx.fromUserId, transferText(bare), new Date(networkNow()).toISOString());
  return proof ? { ...bare, proof } : bare;
}

export async function creditTransferStanding(
  tx: CreditTransaction, now = networkNow(),
): Promise<'signed' | 'unsigned' | 'refused'> {
  if (tx.proof === undefined) return now < ENTRY_PROOF_CUTOFF_MS ? 'unsigned' : 'refused';
  return (await provenBy(tx.fromUserId, transferText(tx), tx.proof)) ? 'signed' : 'refused';
}
