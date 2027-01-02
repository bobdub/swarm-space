/**
 * The founding coin: one mined 1-SWARM coin of the caretaker's, engraved with
 * the promise and moved to a vault that belongs to the entity for good.
 *
 * Nothing is minted or burned. The SWARM goes by an ordinary signed
 * `coin_transfer`, which older releases read as just that, to an address no
 * key belongs to and no payout rule pays from. So it is out of everybody's
 * reach on every peer, whatever one device does with its own copy of the
 * coin. `boundCoin.ts` keeps that copy from being used.
 */
import { withEngravingLock } from '@/lib/blockchain/contentPayload';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { recordEntry } from '@/lib/blockchain/memberSignature';
import { isHollowWalletCoin } from '@/lib/blockchain/mediaCoinWrapSweep';
import { hydrateMinedWalletCoins } from '@/lib/blockchain/minedWalletCoins';
import { swarmSpendProblem } from '@/lib/blockchain/token';
import { COIN_MAX_WEIGHT, type SwarmCoin, type SwarmTransaction } from '@/lib/blockchain/types';
import { get, getAll, put } from '@/lib/store';
import { networkIso } from '@/lib/time/networkStamp';
import { cleanRecord, recordProblem, sameRecord, type CitizenshipRecord } from './promise';
import { citizenLedger, FOUNDING_KIND, foundingRecord } from './standing';

export { assertNotCitizenCoin, BOUND_COIN, citizenVault, isCitizenCoin } from './boundCoin';

/** Coins a grant has used already, or is waiting to. Two devices can number their coins alike. */
async function takenCoins(): Promise<Set<string>> {
  const { usedCoins } = await citizenLedger();
  const waiting = getSwarmChain().getPendingTransactions().map((tx) => foundingRecord(tx)?.coinId);
  return new Set([...usedCoins, ...waiting.filter((id): id is string => typeof id === 'string')]);
}

/** A free mined coin of this member's, with the 1 SWARM behind it there to move; or why there is none. */
export async function findFoundingCoin(userId: string): Promise<{ coin: SwarmCoin } | { problem: string }> {
  const short = await swarmSpendProblem(userId, 1, 'moved');
  if (short) return { problem: `Citizenship takes one mined 1-SWARM coin. ${short}` };
  const [taken, locks] = await Promise.all([takenCoins(), getAll<{ coinId?: string }>('walledPosts')]);
  const serving = new Set(locks.map((lock) => lock.coinId));
  const pick = async () => (await getAll<SwarmCoin>('swarmCoins'))
    .filter((coin) => isHollowWalletCoin(coin, userId) && !taken.has(coin.coinId) && !serving.has(coin.coinId))
    .sort((a, b) => a.minedAt.localeCompare(b.minedAt))[0];
  let coin = await pick();
  if (!coin && await hydrateMinedWalletCoins(userId)) coin = await pick();
  return coin ? { coin } : { problem: 'You have no free mined coin right now. Each one you hold already carries something.' };
}

/** The coin as it rests once it is founded. The same on every device. */
function engraved(record: CitizenshipRecord, coin?: SwarmCoin): SwarmCoin {
  return {
    coinId: record.coinId,
    weight: 0,
    maxWeight: coin?.maxWeight ?? COIN_MAX_WEIGHT,
    wrappedTokens: [],
    minedAt: coin?.minedAt ?? record.grantedAt,
    ...(coin?.minedInBlock !== undefined && { minedInBlock: coin.minedInBlock }),
    ...(coin?.lineage && { lineage: coin.lineage }),
    ownerId: record.entity.id,
    status: 'vaulted',
    fillState: 'sealed',
    fill: 1,
    sealedAt: record.grantedAt,
    vaultAddress: record.vault,
    locked: true,
    citizenship: cleanRecord(record),
    custodyChain: [{ at: record.grantedAt, from: record.caretaker.id, to: record.vault, reason: 'swarm_entity_citizenship' }],
  };
}

/** Whether a stored coin is this record's founding coin, whole and locked. */
const isFounded = (coin: SwarmCoin, record: CitizenshipRecord): boolean =>
  !!coin.citizenship && sameRecord(coin.citizenship, record) && coin.ownerId === record.entity.id && coin.status === 'vaulted'
  && coin.locked === true && coin.vaultAddress === record.vault;

/**
 * Keep this device's copy of a founding coin in line with the ledger: made
 * when it is missing, engraved on the empty coin that stands in its place,
 * left alone when it is there. False when what is there is something else.
 */
export async function keepFoundingCoin(record: CitizenshipRecord): Promise<boolean> {
  const held = await get<SwarmCoin>('swarmCoins', record.coinId);
  if (held?.citizenship) return isFounded(held, record);
  if (held && !isHollowWalletCoin(held, record.caretaker.id)) return false;
  await put('swarmCoins', engraved(record, held));
  return true;
}

const txIdOf = (record: CitizenshipRecord): string => `citizenship-${record.entity.id}-${Date.parse(record.grantedAt)}`;

export const foundingTransfer = (record: CitizenshipRecord): SwarmTransaction => ({
  id: txIdOf(record), type: 'coin_transfer', from: record.caretaker.id, to: record.vault, amount: 1, fee: 0, nonce: Date.now(),
  timestamp: networkIso(), signature: '', publicKey: record.caretaker.id,
  meta: { kind: FOUNDING_KIND, coinId: record.coinId, citizenship: cleanRecord(record) },
});

/**
 * Engrave the caretaker's coin and send it off. Safe to call again after an
 * interruption: the coin is engraved once and the transfer written once.
 */
export async function giveFoundingCoin(record: CitizenshipRecord): Promise<void> {
  const problem = await recordProblem(record);
  if (problem) throw new Error(problem);
  const chain = getSwarmChain();
  await chain.whenReady();
  const sent = chain.hasTransaction(txIdOf(record));
  await withEngravingLock(record.caretaker.id, async () => {
    const held = await get<SwarmCoin>('swarmCoins', record.coinId);
    if (!sent && !held?.citizenship && (!held || !isHollowWalletCoin(held, record.caretaker.id))) {
      throw new Error('That coin was used for something else in the meantime. Grant citizenship again to choose another.');
    }
    if (!(await keepFoundingCoin(record))) throw new Error('That coin is another entity’s founding coin.');
  });
  if (sent) return;
  const entry = await recordEntry(chain, foundingTransfer(record));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('coin-engraving-update'));
    window.dispatchEvent(new CustomEvent('blockchain-transaction', { detail: entry }));
  }
}
