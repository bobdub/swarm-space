/** What the ledger says about a token or sub-chain launch, and whether its owner really signed it. */
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { ledgerSigner } from '@/lib/blockchain/wallets/tipSignature';
import type { LedgerView } from '@/lib/tokenHolds/holdLedger';

export type LaunchKind = 'token' | 'chain';
export interface LaunchEntry { tx: SwarmTransaction; mined: boolean }
export interface Launch { name: string; ticker: string; at: number; mined: boolean }

const TYPE = { token: 'profile_token_deploy', chain: 'coin_deploy' } as const;
const keyOf = (tx: SwarmTransaction) => `${tx.type}:${tx.from}:${tx.tokenId}`;
const isLaunch = (tx: SwarmTransaction) => tx.type === TYPE.token || tx.type === TYPE.chain;

interface Scan { length: number; tip: string; mined: Map<string, SwarmTransaction[]> }
const scans = new WeakMap<object, Scan>();

/** Launches in blocks. Each block is read once and the walk carries on from the last tip. */
function minedLaunches(ledger: LedgerView): Scan['mined'] {
  const chain: SwarmBlock[] = ledger.getChain();
  let scan = scans.get(ledger);
  if (!scan || scan.length === 0 || chain[scan.length - 1]?.hash !== scan.tip) scan = { length: 0, tip: '', mined: new Map() };
  for (let i = scan.length; i < chain.length; i++) {
    for (const tx of chain[i].transactions ?? []) {
      if (isLaunch(tx)) scan.mined.set(keyOf(tx), [...(scan.mined.get(keyOf(tx)) ?? []), tx]);
    }
  }
  scan.length = chain.length;
  scan.tip = chain[chain.length - 1]?.hash ?? '';
  scans.set(ledger, scan);
  return scan.mined;
}

/** Every entry that says `ownerId` launched `id`, newest first. */
export function launchEntries(ledger: LedgerView, kind: LaunchKind, ownerId: string, id: string): LaunchEntry[] {
  const key = `${TYPE[kind]}:${ownerId}:${id}`;
  return [
    ...ledger.getPendingTransactions().filter((tx) => isLaunch(tx) && keyOf(tx) === key).map((tx) => ({ tx, mined: false })),
    ...(minedLaunches(ledger).get(key) ?? []).map((tx) => ({ tx, mined: true })).reverse(),
  ];
}

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The launch as its owner signed it. Blocks from before the entry-proof fork may hold entries nobody signed: those don't count. */
export async function provenLaunch(entries: readonly LaunchEntry[], ownerId: string): Promise<Launch | null> {
  for (const { tx, mined } of entries) {
    if (tx.from !== ownerId || await ledgerSigner(tx) !== ownerId) continue;
    const ticker = words(tx.meta?.ticker, 6);
    if (!/^[A-Z]{3,6}$/.test(ticker)) continue;
    return { ticker, name: words(tx.meta?.tokenName ?? tx.meta?.chainName, 60) || ticker, at: Date.parse(tx.timestamp), mined };
  }
  return null;
}
