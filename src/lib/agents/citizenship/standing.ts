/**
 * Who is a citizen, and for how long, read from the ledger alone so that every
 * peer with the same blocks gives the same answer.
 *
 * A grant counts only once a block carries it, in the order the blocks have
 * it. A caretaker may have three active citizens. A fourth is refused for
 * good: a place that comes free later does not bring it back. An entity that
 * signs nothing on the ledger for the 15-day presence window is retired for
 * good. Time is the time of the blocks, and peers reach the same block at
 * different moments, so they do not all see a retirement at the same instant.
 */
import { blockRequiresProof, ENTRY_PROOF_CUTOFF_MS, isMemberAddress } from '@/lib/blockchain/issuance';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { ledgerSigner } from '@/lib/blockchain/wallets/tipSignature';
import { FADEOUT_WINDOW_MS } from '@/lib/p2p/contentLifecycle';
import { FOUNDING_KIND, PRESENCE_KIND } from './boundCoin';
import { cleanRecord, recordProblem, type CitizenshipRecord } from './promise';

const DAY_MS = 24 * 60 * 60_000;

/** How long a caretaker looks after an agent before it may graduate. Checked when they grant, and not part of the record. */
export const CARE_MS = 90 * DAY_MS;
/** Citizens one caretaker may have active at the same time. */
export const MAX_ACTIVE_CITIZENS = 3;
/** From here on blocks prove who signed an entry and that its SWARM was there, which a founding coin relies on. */
export const CITIZENSHIP_OPENS_MS = ENTRY_PROOF_CUTOFF_MS;

export { FOUNDING_KIND, PRESENCE_KIND };

export interface Citizen {
  record: CitizenshipRecord;
  /** The founding transfer. */
  txId: string;
  /** When the block that carries it was made. */
  since: number;
  /** The last block that shows the entity signing something. */
  lastSeen: number;
  /** When the window ran out, once it has. Never cleared. */
  retiredAt: number | null;
}

export interface RefusedGrant { record: CitizenshipRecord; txId: string; at: number }

export interface CitizenLedger {
  /** By entity id. */
  citizens: Map<string, Citizen>;
  refused: RefusedGrant[];
  /** Coins and promises a grant has used up, kept or refused. */
  usedCoins: Set<string>;
  usedPromises: Set<string>;
  /** Time of the newest block read. */
  at: number;
}

export const emptyLedger = (): CitizenLedger => ({ citizens: new Map(), refused: [], usedCoins: new Set(), usedPromises: new Set(), at: 0 });

export const careTime = (since: number, now: number): { cared: number; left: number; ready: boolean } => {
  const cared = Math.max(0, now - since);
  return { cared, left: Math.max(0, CARE_MS - cared), ready: cared >= CARE_MS };
};

export const citizensOf = (ledger: CitizenLedger, caretakerId: string): Citizen[] =>
  [...ledger.citizens.values()].filter((citizen) => citizen.record.caretaker.id === caretakerId);

export const activeCitizens = (ledger: CitizenLedger, caretakerId: string): Citizen[] =>
  citizensOf(ledger, caretakerId).filter((citizen) => citizen.retiredAt === null);

/**
 * `behind`: nothing of the entity's has been seen for the whole window, but
 * neither has a block from after it. Its activity may be in blocks this
 * device hasn't got, so nothing is settled yet.
 */
export type Standing = 'active' | 'behind' | 'retired';
export function standingAt(citizen: Citizen, now: number): Standing {
  if (citizen.retiredAt !== null) return 'retired';
  return now - citizen.lastSeen > FADEOUT_WINDOW_MS ? 'behind' : 'active';
}

/** The record a founding transfer carries, unchecked. */
export function foundingRecord(tx: Pick<SwarmTransaction, 'type' | 'meta'>): CitizenshipRecord | null {
  const record = tx.type === 'coin_transfer' && tx.meta?.kind === FOUNDING_KIND ? tx.meta.citizenship : null;
  return record && typeof record === 'object' ? record as CitizenshipRecord : null;
}

/** Why a transfer founds nobody, or null. Whether a place is free is for `readBlock`. */
export async function foundingProblem(tx: SwarmTransaction): Promise<string | null> {
  const record = foundingRecord(tx);
  if (!record) return 'This is not a founding transfer.';
  const problem = await recordProblem(record);
  if (problem) return problem;
  if (tx.from !== record.caretaker.id || tx.to !== record.vault || tx.meta?.coinId !== record.coinId) return 'The transfer does not match the promise.';
  if (tx.amount !== 1 || tx.fee !== 0 || tx.tokenId) return 'A founding coin is exactly 1 SWARM.';
  return await ledgerSigner(tx) === record.caretaker.id ? null : 'The caretaker did not sign this transfer.';
}

/** An entity's free daily entry to itself. */
export const isPresence = (tx: Pick<SwarmTransaction, 'type' | 'from' | 'to' | 'meta' | 'amount' | 'fee'>): boolean =>
  tx.type === 'coin_transfer' && tx.meta?.kind === PRESENCE_KIND && isMemberAddress(tx.from) && tx.from === tx.to && !tx.amount && !tx.fee;

/**
 * Whether a founding transfer or a sign of life from a peer may wait here for
 * a block, and travel on. Any miner can then carry it, not just its writer.
 */
export async function mayTravel(tx: SwarmTransaction, now: number, chain: { getSpendableBalance(id: string): number; getPendingTransactions(): SwarmTransaction[] }): Promise<boolean> {
  if (now < CITIZENSHIP_OPENS_MS) return false;
  const waiting = chain.getPendingTransactions().filter((one) => one.from === tx.from && one.type === 'coin_transfer');
  if (foundingRecord(tx)) {
    return chain.getSpendableBalance(tx.from) >= 1 && waiting.filter((one) => foundingRecord(one)).length < MAX_ACTIVE_CITIZENS && !await foundingProblem(tx);
  }
  if (!isPresence(tx) || waiting.some(isPresence)) return false;
  const citizen = (await citizenLedger()).citizens.get(tx.from);
  // One a day is all there is to say, a little early at most.
  return !!citizen && standingAt(citizen, now) !== 'retired' && now - citizen.lastSeen >= DAY_MS / 2 && await ledgerSigner(tx) === tx.from;
}

const retireLapsed = (ledger: CitizenLedger, at: number) => {
  for (const citizen of ledger.citizens.values()) {
    if (citizen.retiredAt === null && at - citizen.lastSeen > FADEOUT_WINDOW_MS) citizen.retiredAt = citizen.lastSeen + FADEOUT_WINDOW_MS;
  }
};

async function takeGrant(ledger: CitizenLedger, tx: SwarmTransaction, at: number): Promise<void> {
  if (await foundingProblem(tx)) return;
  const record = cleanRecord(foundingRecord(tx)!);
  const promise = record.proofs.acceptance.signature;
  const { entity, formerBotId, caretaker, coinId } = record;
  // One coin, one bot and one account each become a citizen once, and a promise that was refused stays refused.
  if (ledger.usedCoins.has(coinId) || ledger.usedPromises.has(promise) || ledger.citizens.has(entity.id)) return;
  if ([...ledger.citizens.values()].some((citizen) => citizen.record.formerBotId === formerBotId)) return;
  ledger.usedCoins.add(coinId);
  ledger.usedPromises.add(promise);
  if (activeCitizens(ledger, caretaker.id).length >= MAX_ACTIVE_CITIZENS) {
    ledger.refused.push({ record, txId: tx.id, at });
    return;
  }
  ledger.citizens.set(entity.id, { record, txId: tx.id, since: at, lastSeen: at, retiredAt: null });
}

/** Read one more block into `ledger`, in chain order. */
export async function readBlock(ledger: CitizenLedger, block: Pick<SwarmBlock, 'timestamp' | 'transactions' | 'miner'>): Promise<void> {
  if (!blockRequiresProof(block)) return;
  const stamped = Date.parse(block.timestamp);
  const at = Number.isFinite(stamped) ? Math.max(stamped, ledger.at) : ledger.at;
  ledger.at = at;
  // First who has lapsed by now: a later sign of life brings nobody back.
  retireLapsed(ledger, at);
  const seen = (id: string | undefined) => {
    const citizen = id ? ledger.citizens.get(id) : undefined;
    if (citizen && citizen.retiredAt === null) citizen.lastSeen = at;
  };
  seen(block.miner);
  for (const tx of block.transactions ?? []) {
    if (foundingRecord(tx)) await takeGrant(ledger, tx, at);
    else if (ledger.citizens.size) {
      for (const id of new Set([tx.from, tx.to])) {
        if (ledger.citizens.has(id) && tx.signature && await ledgerSigner(tx) === id) seen(id);
      }
    }
  }
}

/** Read a whole chain. */
export async function readLedger(blocks: readonly Pick<SwarmBlock, 'timestamp' | 'transactions' | 'miner'>[]): Promise<CitizenLedger> {
  const ledger = emptyLedger();
  for (const block of blocks) await readBlock(ledger, block);
  return ledger;
}

// ── This device's own copy ───────────────────────────────────────────────

let held = emptyLedger();
/** How many blocks `held` has read, and the last one's hash. */
let height = 0;
let tip = '';
let turn: Promise<unknown> = Promise.resolve();

async function catchUp(): Promise<CitizenLedger> {
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  // A chain that was replaced is read anew: a promise it dropped no longer counts.
  const blocks = [...chain.getChain()];
  if (height > blocks.length || (height > 0 && blocks[height - 1].hash !== tip)) {
    held = emptyLedger();
    height = 0;
  }
  for (; height < blocks.length; height++) await readBlock(held, blocks[height]);
  tip = blocks[height - 1]?.hash ?? '';
  return held;
}

/** The citizens on this device's ledger, as far as it reaches now. */
export function citizenLedger(): Promise<CitizenLedger> {
  const next = turn.then(catchUp);
  turn = next.catch(() => undefined);
  return next;
}
