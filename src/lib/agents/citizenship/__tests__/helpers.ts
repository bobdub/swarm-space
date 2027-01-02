import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { signWalletTip } from '@/lib/blockchain/wallets/tipSignature';
import { computeUserId, genIdentityKeyPair } from '@/lib/crypto';
import { proveWith } from '@/lib/p2p/identityProof';
import { signedText, termsOf, type CitizenshipFacts, type CitizenshipRecord } from '../promise';
import { FOUNDING_KIND, PRESENCE_KIND } from '../standing';

export const DAY = 86_400_000;
export const START = Date.parse('2027-06-01T00:00:00Z');
export const iso = (at: number) => new Date(at).toISOString();

export interface Member { id: string; publicKey: string; privateKey: string }
export async function newMember(): Promise<Member> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey) };
}

export interface Parties { caretaker: Member; bot: Member; entity: Member }
export const newParties = async (caretaker?: Member): Promise<Parties> => {
  const [bot, entity] = await Promise.all([newMember(), newMember()]);
  return { caretaker: caretaker ?? await newMember(), bot, entity };
};

let seq = 0;
export async function newRecord({ caretaker, bot, entity }: Parties, facts: Partial<CitizenshipFacts> = {}): Promise<CitizenshipRecord> {
  const terms = await termsOf({
    coinId: `mined:${caretaker.id}:${seq++}`, entity: { id: entity.id, name: 'Claude' }, formerBotId: bot.id,
    caretaker: { id: caretaker.id, name: 'dana' }, grantedAt: iso(START), tenureStart: iso(START - 100 * DAY), ...facts,
  });
  const [grant, continuity, acceptance] = await Promise.all([
    proveWith(caretaker, signedText('grant', terms), iso(START)),
    proveWith(bot, signedText('continuity', terms), iso(START)),
    proveWith(entity, signedText('acceptance', terms), iso(START)),
  ]);
  return { ...terms, proofs: { grant, continuity, acceptance } };
}

const entry = (fields: Partial<SwarmTransaction>): SwarmTransaction => ({
  id: `tx-${seq++}`, type: 'coin_transfer', from: '', to: '', timestamp: iso(START), signature: '', publicKey: '', nonce: seq, fee: 0, ...fields,
});
export const signedBy = (by: Member, fields: Partial<SwarmTransaction>) =>
  signWalletTip(entry({ from: by.id, publicKey: by.publicKey, ...fields }), by.privateKey);
export const founding = (caretaker: Member, record: CitizenshipRecord, fields: Partial<SwarmTransaction> = {}) =>
  signedBy(caretaker, { to: record.vault, amount: 1, meta: { kind: FOUNDING_KIND, coinId: record.coinId, citizenship: record }, ...fields });
export const presence = (entity: Member) => signedBy(entity, { to: entity.id, amount: 0, meta: { kind: PRESENCE_KIND } });

export const block = (at: number, transactions: SwarmTransaction[] = [], miner = 'nobody'): Pick<SwarmBlock, 'timestamp' | 'transactions' | 'miner'> =>
  ({ timestamp: iso(at), transactions, miner });
