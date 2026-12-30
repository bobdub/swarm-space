/**
 * holdLedger — what the ledger says about each hold: whether its tokens are
 * locked, who was paid, and what is left. Everything the screens show about
 * bounties, airdrops and drops is worked out here from signed transfers.
 */
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { creatorTipAssetId, creatorTokenAmount, creatorTokenUnits } from '@/lib/blockchain/wallets/creatorTokenTips';
import { microsOf } from '@/lib/roleplay/vaultPool';
import { networkNow } from '@/lib/time/networkClock';
import { entriesOf, listCampaigns, recordsAbout } from './holdStore';
import { MAX_ACTIVE_BOUNTIES, poolTotal, type Airdrop, type AnyCampaign, type AnyVaultRecord, type Bounty, type Entry, type TokenDrop } from './records';

export type HoldStep = 'lock' | 'pay' | 'claim' | 'reclaim';
/** `meta.holdStep` of a transfer into or out of a hold, or null for any other entry. */
export function holdStepOf(tx: SwarmTransaction): HoldStep | null {
  const step = tx.type === 'wallet_tip' && typeof tx.meta?.holdRef === 'string' ? tx.meta.holdStep : null;
  return step === 'lock' || step === 'pay' || step === 'claim' || step === 'reclaim' ? step : null;
}

export interface LedgerView { getChain(): SwarmBlock[]; getPendingTransactions(): SwarmTransaction[] }
interface Moved { tx: SwarmTransaction; mined: boolean }
type ByAddress = Map<string, { in: Moved[]; out: Moved[] }>;
interface Scan { length: number; tip: string; mined: ByAddress }
const scans = new WeakMap<object, Scan>();

function put(map: ByAddress, tx: SwarmTransaction, mined: boolean): void {
  if (tx.type !== 'wallet_tip') return;
  for (const [address, side] of [[tx.from, 'out'], [tx.to, 'in']] as const) {
    let at = map.get(address);
    if (!at) map.set(address, at = { in: [], out: [] });
    at[side].push({ tx, mined });
  }
}

/** Moves in and out of one address. Mined blocks are read once and carried on from the last tip. */
function moves(ledger: LedgerView, address: string): { in: Moved[]; out: Moved[] } {
  const chain = ledger.getChain();
  let scan = scans.get(ledger);
  if (!scan || scan.length === 0 || chain[scan.length - 1]?.hash !== scan.tip) scan = { length: 0, tip: '', mined: new Map() };
  for (let i = scan.length; i < chain.length; i++) for (const tx of chain[i].transactions ?? []) put(scan.mined, tx, true);
  scan.length = chain.length;
  scan.tip = chain[chain.length - 1]?.hash ?? '';
  scans.set(ledger, scan);
  const found = scan.mined.get(address);
  const all = { in: [...(found?.in ?? [])], out: [...(found?.out ?? [])] };
  for (const tx of ledger.getPendingTransactions()) {
    if (tx.type !== 'wallet_tip') continue;
    if (tx.to === address) all.in.push({ tx, mined: false });
    if (tx.from === address) all.out.push({ tx, mined: false });
  }
  return all;
}

/** Every signed transfer to this address, mined ones first. */
export const receivedBy = (ledger: LedgerView, address: string): SwarmTransaction[] => moves(ledger, address).in.map(({ tx }) => tx);

// ── Bounties and airdrops ───────────────────────────────────────────────

export interface CampaignView<C extends AnyCampaign = AnyCampaign> {
  campaign: C;
  /** The whole pool is locked on this ledger. Nothing counts before it is. */
  funded: boolean;
  paid: ReadonlySet<string>;
  /** Tokens still in the hold. */
  left: number;
  cancelledAt: number | null;
  reclaimed: boolean;
  /** Each person's latest entry, oldest first. */
  entries: Entry[];
  declined: ReadonlySet<string>;
}

export function campaignView<C extends AnyCampaign>(ledger: LedgerView, campaign: C): CampaignView<C> {
  const asset = creatorTipAssetId(campaign.tokenId);
  const { in: arrived, out } = moves(ledger, campaign.holdId);
  const unitsOf = (list: Moved[]) => list.filter((m) => m.tx.meta?.assetId === asset)
    .reduce((sum, m) => sum + BigInt(String(m.tx.meta?.amountUnits ?? 0)), 0n);
  const locked = unitsOf(arrived.filter((m) => m.tx.from === campaign.ownerId));
  const latest = new Map<string, Entry>();
  for (const e of entriesOf(campaign.id)) {
    const known = latest.get(e.ownerId);
    if (!known || e.createdAt > known.createdAt) latest.set(e.ownerId, e);
  }
  const about = recordsAbout(campaign.id);
  const cancels = about.filter((r) => r.type === 'cancel').map((r) => r.createdAt);
  return {
    campaign,
    funded: locked >= creatorTokenUnits(poolTotal(campaign.reward, campaign.slots) ?? 0) && locked > 0n,
    paid: new Set(out.filter((m) => m.tx.to !== campaign.ownerId).map((m) => m.tx.to)),
    left: creatorTokenAmount(unitsOf(arrived) - unitsOf(out)),
    cancelledAt: cancels.length ? Math.min(...cancels) : null,
    reclaimed: out.some((m) => m.tx.to === campaign.ownerId),
    entries: [...latest.values()].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)),
    declined: new Set(about.flatMap((r) => (r.type === 'decline' ? [r.entryId] : []))),
  };
}

export const slotsLeft = (v: CampaignView) => Math.max(0, v.campaign.slots - v.paid.size);

export const isBountyOpen = (v: CampaignView<Bounty>) => v.funded && v.cancelledAt === null && !v.reclaimed && slotsLeft(v) > 0;

/** Submissions waiting for the creator. */
export const pendingEntries = (v: CampaignView) => v.entries.filter((e) => !v.paid.has(e.ownerId) && !v.declined.has(e.id));

/** How one person stands with a bounty: paid, waiting for review, declined at the last try, or not in it. */
export function standingOf(v: CampaignView, userId: string): 'paid' | 'waiting' | 'declined' | 'none' {
  if (v.paid.has(userId)) return 'paid';
  const mine = v.entries.find((e) => e.ownerId === userId);
  if (!mine) return 'none';
  return v.declined.has(mine.id) ? 'declined' : 'waiting';
}

/** Places nobody has claimed yet; a claim holds its place before it is paid. */
export function airdropPlacesLeft(v: CampaignView<Airdrop>): number {
  return Math.max(0, v.campaign.slots - new Set([...v.paid, ...v.entries.map((e) => e.ownerId)]).size);
}
export const airdropEnded = (v: CampaignView<Airdrop>, now = networkNow()) => now >= v.campaign.endsAt || v.reclaimed;
export const isAirdropOpen = (v: CampaignView<Airdrop>, now = networkNow()) => v.funded && !airdropEnded(v, now) && airdropPlacesLeft(v) > 0;

/** Claims the creator's device still owes, first come first served. */
export function owedClaims(v: CampaignView<Airdrop>): Entry[] {
  return v.funded && !v.reclaimed ? pendingEntries(v).slice(0, slotsLeft(v)) : [];
}

/** Can the creator take back what is left? A cancelled bounty, or an airdrop that has ended. */
export function canReclaim(v: CampaignView): boolean {
  if (!v.funded || !(v.left > 0)) return false;
  return v.campaign.type === 'bounty' ? v.cancelledAt !== null : airdropEnded(v as CampaignView<Airdrop>);
}

const viewsOf = <T extends AnyCampaign['type']>(ledger: LedgerView, type: T, ownerId?: string) => listCampaigns()
  .filter((c): c is Extract<AnyCampaign, { type: T }> => c.type === type && (!ownerId || c.ownerId === ownerId))
  .map((c) => campaignView(ledger, c))
  .filter((v) => v.funded)
  .sort((a, b) => a.campaign.createdAt - b.campaign.createdAt);

/** Open bounties, oldest first: one creator's, or everybody's. No device shows more than ten of one creator, whatever arrives. */
export function activeBounties(ledger: LedgerView, ownerId?: string): CampaignView<Bounty>[] {
  const shown = new Map<string, number>();
  return viewsOf(ledger, 'bounty', ownerId).filter(isBountyOpen).filter(({ campaign: { ownerId: owner } }) => {
    const n = (shown.get(owner) ?? 0) + 1;
    shown.set(owner, n);
    return n <= MAX_ACTIVE_BOUNTIES;
  });
}
export const bountiesOf = (ledger: LedgerView, ownerId: string): CampaignView<Bounty>[] => viewsOf(ledger, 'bounty', ownerId);
export const airdropsOf = (ledger: LedgerView, ownerId?: string): CampaignView<Airdrop>[] => viewsOf(ledger, 'airdrop', ownerId);

// ── Vaults ────────────────────────────────────────────────────

export interface VaultHolding {
  assetId: string;
  ticker: string;
  /** Ever stored, and still there; in micros. */
  total: number;
  left: number;
  /** The same in the asset's own exact units, for assets that have them. */
  units: bigint;
  /** The first transfer that brought it in; a payout names the asset the same way. */
  lock: SwarmTransaction;
}

const unitsIn = (tx: SwarmTransaction) => BigInt(String(tx.meta?.amountUnits ?? 0));

/** What a vault holds of each asset, by its owner's transfers into it and every transfer out. */
export function vaultHoldings(ledger: LedgerView, vault: AnyVaultRecord): VaultHolding[] {
  const { in: arrived, out } = moves(ledger, vault.holdId);
  const held = new Map<string, VaultHolding>();
  for (const { tx } of arrived) {
    const assetId = String(tx.meta?.assetId ?? '');
    if (tx.from !== vault.ownerId || !assetId) continue;
    const known = held.get(assetId) ?? { assetId, ticker: String(tx.meta?.ticker ?? ''), total: 0, left: 0, units: 0n, lock: tx };
    const amount = microsOf(tx.amount ?? 0);
    held.set(assetId, { ...known, total: known.total + amount, left: known.left + amount, units: known.units + unitsIn(tx) });
  }
  for (const { tx } of out) {
    const known = held.get(String(tx.meta?.assetId ?? ''));
    if (!known) continue;
    known.left -= microsOf(tx.amount ?? 0);
    known.units -= unitsIn(tx);
  }
  return [...held.values()];
}

/** Every payment a vault has made to this person. */
export const vaultPaysTo = (ledger: LedgerView, vault: AnyVaultRecord, userId: string): SwarmTransaction[] =>
  moves(ledger, vault.holdId).out.map(({ tx }) => tx).filter((tx) => tx.to === userId && holdStepOf(tx) === 'pay');

// ── Drops ───────────────────────────────────────────────────────────────

export interface DropView {
  drop: TokenDrop;
  /** The dropper's transfer into the hold, when it matches the record. */
  lock: SwarmTransaction | null;
  /** The transfer that emptied it. A mined one goes before one still waiting. */
  claim: SwarmTransaction | null;
  claimMined: boolean;
}

export function dropView(ledger: LedgerView, drop: TokenDrop): DropView {
  const { in: arrived, out } = moves(ledger, drop.holdId);
  const lock = arrived.find(({ tx }) => tx.from === drop.ownerId && tx.meta?.assetId === drop.assetId && tx.amount === drop.amount)?.tx ?? null;
  const claim = out.find((m) => m.mined) ?? out[0];
  return { drop, lock, claim: claim?.tx ?? null, claimMined: !!claim?.mined };
}
export const isDropOpen = (v: DropView) => v.lock !== null && v.claim === null;

/** Has a block already given this drop to somebody else? Then a claim still waiting here can never land. */
export function lostClaims(ledger: LedgerView): SwarmTransaction[] {
  return ledger.getPendingTransactions().filter((tx) => holdStepOf(tx) === 'claim'
    && moves(ledger, tx.from).out.some((m) => m.mined && m.tx.id !== tx.id));
}

/** A drop's claim counts for good only once a block holds it: until then a faster finder may still win. */
export const isUnsettledClaim = (tx: SwarmTransaction, ledger: LedgerView) => holdStepOf(tx) === 'claim'
  && !moves(ledger, tx.from).out.some((m) => m.mined && m.tx.id === tx.id);
