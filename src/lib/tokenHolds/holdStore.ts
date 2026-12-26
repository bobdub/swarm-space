/**
 * holdStore — every signed bounty, airdrop and drop record this device knows.
 *
 * Kept in a small database of its own and held in memory for the screens.
 * What a peer sends is checked here before it is kept; whether a record
 * counts for anything is up to the ledger (`holdLedger.ts`).
 */
import { networkScoped } from "@/lib/blockchain/network";
import { networkNow } from '@/lib/time/networkClock';
import { verifyRecord, type AdventureVaultRecord, type AnyCampaign, type Entry, type HoldRecord, type PageVaultRecord, type TokenDrop } from './records';

const DB_NAME = networkScoped('swarm-token-holds');
const STORE = 'records';
const TABS = networkScoped('swarm-token-holds');
const FUTURE_SLACK_MS = 5 * 60_000;
const MAX_RECORDS = 20_000;
const MAX_CAMPAIGNS_PER_OWNER = 200;
const MAX_DROPS_PER_OWNER = 200;
const MAX_VAULTS_PER_OWNER = 200;
const MAX_ENTRIES_PER_CAMPAIGN = 1000;
/** Declined people may try again, this many times in all. */
export const MAX_TRIES = 5;

const records = new Map<string, HoldRecord>();
const byCampaign = new Map<string, HoldRecord[]>();
const listeners = new Set<() => void>();
let version = 0;
let hydration: Promise<void> | null = null;
let gossip: ((fresh: HoldRecord[]) => void) | null = null;
let tabs: BroadcastChannel | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      change(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function notifyHolds(): void {
  version++;
  for (const fn of listeners) { try { fn(); } catch { /* one screen's trouble is its own */ } }
}
export const holdsVersion = () => version;
export function subscribeHolds(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function keep(r: HoldRecord): void {
  records.set(r.id, r);
  if ('campaignId' in r) byCampaign.set(r.campaignId, [...(byCampaign.get(r.campaignId) ?? []), r]);
}

export function hydrateHolds(): Promise<void> {
  hydration ??= (async () => {
    try {
      const db = await openDb();
      const stored = await new Promise<HoldRecord[]>((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result as HoldRecord[]);
        req.onerror = () => reject(req.error);
      });
      db.close();
      // Checked when they arrived.
      for (const r of stored) if (!records.has(r.id)) keep(r);
    } catch (err) { console.warn('[tokenHolds] could not read stored records', err); }
    if (typeof BroadcastChannel !== 'undefined') {
      tabs = new BroadcastChannel(TABS);
      tabs.onmessage = (e) => { void acceptRecords(e.data, 'tab'); };
    }
    notifyHolds();
  })();
  return hydration;
}

export const getHoldRecord = (id: string) => records.get(id);
export const listHoldRecords = (): HoldRecord[] => [...records.values()];
export const listCampaigns = (): AnyCampaign[] => listHoldRecords().filter((r): r is AnyCampaign => r.type === 'bounty' || r.type === 'airdrop');
export const listDrops = (): TokenDrop[] => listHoldRecords().filter((r): r is TokenDrop => r.type === 'drop');
export const listVaults = (ownerId: string): AdventureVaultRecord[] =>
  listHoldRecords().filter((r): r is AdventureVaultRecord => r.type === 'vault' && r.ownerId === ownerId);
export const listPageVaults = (ownerId: string): PageVaultRecord[] =>
  listHoldRecords().filter((r): r is PageVaultRecord => r.type === 'page-vault' && r.ownerId === ownerId);
export const recordsAbout = (campaignId: string): readonly HoldRecord[] => byCampaign.get(campaignId) ?? [];
export const entriesOf = (campaignId: string): Entry[] => recordsAbout(campaignId).filter((r): r is Entry => r.type === 'entry');

export function getCampaign(id: string): AnyCampaign | null {
  const r = records.get(id);
  return r?.type === 'bounty' || r?.type === 'airdrop' ? r : null;
}

/** Does this verified record belong here, next to what is already known? */
function fits(r: HoldRecord): boolean {
  if (records.size >= MAX_RECORDS || r.createdAt > networkNow() + FUTURE_SLACK_MS) return false;
  if (r.type === 'bounty' || r.type === 'airdrop') return listCampaigns().filter((c) => c.ownerId === r.ownerId).length < MAX_CAMPAIGNS_PER_OWNER;
  if (r.type === 'drop') return listDrops().filter((d) => d.ownerId === r.ownerId).length < MAX_DROPS_PER_OWNER;
  if (r.type === 'vault') return listVaults(r.ownerId).length < MAX_VAULTS_PER_OWNER;
  if (r.type === 'page-vault') return listPageVaults(r.ownerId).length < MAX_VAULTS_PER_OWNER;
  const campaign = getCampaign(r.campaignId);
  if (!campaign) return false;
  if (r.type !== 'entry') return r.ownerId === campaign.ownerId;
  if (r.ownerId === campaign.ownerId || r.createdAt < campaign.createdAt) return false;
  if (campaign.type === 'airdrop' && r.createdAt > campaign.endsAt) return false;
  if (campaign.type === 'bounty' && !r.note.trim()) return false;
  const all = entriesOf(campaign.id);
  return all.length < MAX_ENTRIES_PER_CAMPAIGN && all.filter((e) => e.ownerId === r.ownerId).length < (campaign.type === 'airdrop' ? 1 : MAX_TRIES);
}

/** A campaign comes before what is said about it. */
const rank = (r: unknown) => (typeof (r as { campaignId?: unknown } | null)?.campaignId === 'string' ? 1 : 0);

/** Take in records made here, in another tab or by a peer. Returns the ones that were new. */
export async function acceptRecords(payload: unknown, from: 'here' | 'tab' | 'peer' = 'peer'): Promise<HoldRecord[]> {
  await hydrateHolds();
  const fresh: HoldRecord[] = [];
  const list = (Array.isArray(payload) ? payload : [payload]).slice(0, 2000).sort((a, b) => rank(a) - rank(b));
  for (const raw of list) {
    const id = (raw as HoldRecord | null)?.id;
    if (typeof id !== 'string' || records.has(id)) continue;
    const r = await verifyRecord(raw);
    if (!r || records.has(r.id) || !fits(r)) continue;
    keep(r);
    fresh.push(r);
  }
  if (fresh.length === 0) return fresh;
  if (from !== 'tab') {
    const saved = write((store) => { for (const r of fresh) store.put(r); });
    // A hold's key lives in its record: never go on to fund one that isn't saved.
    if (from === 'here') {
      try { await saved; } catch { forget(fresh.map((r) => r.id)); throw new Error('This device could not save it. Free up some space and try again.'); }
    } else saved.catch((err) => console.warn('[tokenHolds] could not store records', err));
    try { tabs?.postMessage(fresh); } catch { /* other tabs read it on their next start */ }
  }
  notifyHolds();
  if (from !== 'tab') gossip?.(fresh);
  return fresh;
}

function forget(ids: readonly string[]): void {
  for (const id of ids) {
    const r = records.get(id);
    records.delete(id);
    byCampaign.delete(id);
    if (r && 'campaignId' in r) byCampaign.set(r.campaignId, recordsAbout(r.campaignId).filter((x) => x.id !== id));
  }
}

export async function removeRecords(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  forget(ids);
  await write((store) => { for (const id of ids) store.delete(id); }).catch(() => undefined);
  notifyHolds();
}

export function attachHoldGossip(fn: ((fresh: HoldRecord[]) => void) | null): void { gossip = fn; }

export function _resetHoldsForTest(): void {
  records.clear();
  byCampaign.clear();
  listeners.clear();
  tabs?.close();
  tabs = null;
  gossip = null;
  hydration = Promise.resolve();
}
