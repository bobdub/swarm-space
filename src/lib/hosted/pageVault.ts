/**
 * A hosted page's vault: filling it, paying winners within its limits, and
 * taking back what is left.
 *
 * The tokens are in a hold of their own (`tokenHolds/`), whose key only the
 * page's author can open. Every payment is an ordinary signed transfer that
 * peers check, named after the vault, the player and which of their wins it
 * is, so the ledger itself takes each win once. Credits are left out: they
 * have no shared ledger to be locked on.
 */
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import type { TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { sha256 } from '@/lib/crypto';
import { isMicros, microsOf } from '@/lib/roleplay/vaultPool';
import { droppableAssets, emptyVault, payFromVault, storeInVault, vaultPayId } from '@/lib/tokenHolds/holdActions';
import { vaultHoldings, vaultPaysTo, type VaultHolding } from '@/lib/tokenHolds/holdLedger';
import { getHoldRecord, hydrateHolds, listPageVaults } from '@/lib/tokenHolds/holdStore';
import type { PageVaultRecord } from '@/lib/tokenHolds/records';
import type { Win } from './gameRounds';
import { allWins, changeHosted, getHosted, hostedChanged, saveWin, winsOn, type HostedWin, type PageVaultSetup, type VaultLimits } from './hostedStore';

export const MAX_WINS_PER_PLAYER = 1000;
export const MAX_COOLDOWN_MS = 30 * 24 * 60 * 60_000;

/** Why a win paid nothing. */
export type Refusal = 'own' | 'limit' | 'cooldown' | 'empty' | 'failed';
export type Award = { micros: number; ticker: string } | { refused: Refusal };

/** What a player may know about the vault. */
export interface VaultNotice { ticker: string; leftMicros: number; maxMicros: number; perPlayer: number; cooldownMs: number }

export interface VaultView {
  setup: PageVaultSetup | null;
  /** What the hold has of each asset, less what winners are still owed. */
  held: Array<{ assetId: string; ticker: string; micros: number }>;
  owed: number;
  problem: string;
}

/** Why the last payment did not go out, until one does. */
let trouble = '';

/** One change to the vaults at a time, over all of this browser's tabs. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const locked = () => (typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('swarm-page-vaults', job) as Promise<T> : job());
  const run = turn.then(locked, locked);
  turn = run.catch(() => undefined);
  return run;
}

const ready = () => Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);

/** The vault of a page, from whichever device it was filled. */
function recordFor(address: string, setup: PageVaultSetup | undefined): PageVaultRecord | null {
  const known = setup && getHoldRecord(setup.recordId);
  if (known?.type === 'page-vault' && known.page === address) return known;
  const owner = address.split('~')[1] ?? '';
  return listPageVaults(owner).filter((v) => v.page === address).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

const onLedger = (win: HostedWin) => getSwarmChain().hasTransaction(vaultPayId(win.recordId, payName(win)));
const payName = ({ to, nth }: Pick<HostedWin, 'to' | 'nth'>) => `${to}:${nth}`;

function owedFrom(record: PageVaultRecord, wins: readonly HostedWin[]): Record<string, number> {
  const owed: Record<string, number> = {};
  for (const w of wins) if (w.recordId === record.id && !w.paid && !onLedger(w)) owed[w.assetId] = (owed[w.assetId] ?? 0) + w.micros;
  return owed;
}

const free = (h: VaultHolding, owed: Record<string, number>) => Math.max(0, h.left - (owed[h.assetId] ?? 0));

/** The part of a token a payment can be made in, in micros. */
const stepOf = ({ lock }: VaultHolding): number => {
  const decimals = lock.meta?.decimals;
  return typeof decimals === 'number' && decimals < 6 ? 10 ** (6 - decimals) : 1;
};

export async function readVault(address: string): Promise<VaultView> {
  await ready();
  const [row, wins] = await Promise.all([getHosted(address, getCurrentUser()?.id), winsOn(address)]);
  const record = recordFor(address, row?.vault);
  const owed = record ? owedFrom(record, wins) : {};
  const held = record ? vaultHoldings(getSwarmChain(), record).map((h) => ({ assetId: h.assetId, ticker: h.ticker, micros: free(h, owed) })) : [];
  return {
    setup: row?.vault ?? null, held: held.filter((h) => h.micros > 0),
    owed: wins.filter((w) => !w.paid && !onLedger(w)).length, problem: trouble,
  };
}

export async function vaultNotice(address: string): Promise<VaultNotice | null> {
  const { setup, held } = await readVault(address);
  if (!setup) return null;
  const { ticker, maxMicros, perPlayer, cooldownMs, assetId } = setup;
  return { ticker, maxMicros, perPlayer, cooldownMs, leftMicros: held.find((h) => h.assetId === assetId)?.micros ?? 0 };
}

/** Everything in the wallet that can be locked. */
export const vaultAssets = (userId: string): Promise<TipAsset[]> => droppableAssets(userId);

function checkLimits({ maxMicros, perPlayer, cooldownMs }: VaultLimits): void {
  if (!isMicros(maxMicros)) throw new Error('Enter a reward above zero, with at most 6 decimal places.');
  if (!Number.isInteger(perPlayer) || perPlayer < 1 || perPlayer > MAX_WINS_PER_PLAYER) throw new Error(`Allow each player from 1 to ${MAX_WINS_PER_PLAYER} wins.`);
  if (!Number.isFinite(cooldownMs) || cooldownMs < 0 || cooldownMs > MAX_COOLDOWN_MS) throw new Error('The wait between wins can be up to 30 days.');
}

/** Lock tokens in the page's vault and set its limits. One vault pays one kind of token at a time. */
export function fillVault(address: string, asset: { id: string; ticker: string }, amount: number, limits: VaultLimits): Promise<void> {
  return inTurn(async () => {
    checkLimits(limits);
    const micros = microsOf(amount);
    if (!isMicros(micros) || micros / 1e6 !== amount) throw new Error('Enter an amount above zero, with at most 6 decimal places.');
    await ready();
    const me = getCurrentUser()?.id;
    const row = await getHosted(address, me);
    if (!row || !me) throw new Error('Publish the page from this device first.');
    const record = recordFor(address, row.vault);
    if (record && vaultHoldings(getSwarmChain(), record).some((h) => h.left > 0 && h.assetId !== asset.id)) {
      throw new Error('This vault holds another token. Take it back first.');
    }
    const wallet = (await vaultAssets(me)).find((a) => a.id === asset.id);
    if (!wallet) throw new Error('This token is not in your wallet, or it can’t be locked.');
    if (amount > wallet.balance) throw new Error(`You have ${wallet.balance} ${wallet.ticker} to lock.`);
    const vault = await storeInVault(record, asset.id, amount, address);
    await changeHosted(address, (now) => now && { ...now, vault: { ...limits, recordId: vault.id, assetId: asset.id, ticker: wallet.ticker } });
  });
}

export function setLimits(address: string, limits: VaultLimits): Promise<void> {
  return inTurn(async () => {
    checkLimits(limits);
    await changeHosted(address, (row) => row?.vault && row.owner === getCurrentUser()?.id ? { ...row, vault: { ...row.vault, ...limits } } : row);
  });
}

/** The checks between a win the rules declared and any payment. What passes is written down, then sent. */
export function award(address: string, to: string, win: Win): Promise<Award | null> {
  return inTurn(async () => {
    await ready();
    const owner = getCurrentUser()?.id;
    const setup = (await getHosted(address, owner))?.vault;
    if (!setup) return null;
    if (to === owner) return { refused: 'own' as const };
    const record = recordFor(address, setup);
    if (record?.id !== setup.recordId || !/^[0-9a-f]{16}$/.test(to)) return { refused: 'failed' as const };
    const wins = await winsOn(address);
    const theirs = wins.filter((w) => w.to === to);
    // The ledger may know of wins this browser has lost.
    const payments = vaultPaysTo(getSwarmChain(), record, to);
    const before = Math.max(theirs.length, payments.length, ...theirs.map((w) => w.nth));
    if (before >= setup.perPlayer) return { refused: 'limit' as const };
    const at = Date.now();
    const noted = new Set(theirs.map((w) => vaultPayId(w.recordId, payName(w))));
    // A noted win counts from when it was won: its payment may have gone out much later.
    const wonAt = [...theirs.map((w) => w.at), ...payments.filter((tx) => !noted.has(tx.id)).map((tx) => Date.parse(tx.timestamp))];
    if (setup.cooldownMs > 0 && wonAt.some((then) => at - then < setup.cooldownMs)) return { refused: 'cooldown' as const };
    const held = vaultHoldings(getSwarmChain(), record).find((h) => h.assetId === setup.assetId);
    if (!held) return { refused: 'empty' as const };
    const step = stepOf(held);
    const asked = win === true ? setup.maxMicros : Math.min(microsOf(win), setup.maxMicros);
    const micros = Math.floor(Math.min(asked, free(held, owedFrom(record, wins))) / step) * step;
    if (!isMicros(micros)) return { refused: 'empty' as const };
    const nth = before + 1;
    await saveWin({
      id: `${record.id}:${payName({ to, nth })}`, address, recordId: record.id, to, nth, assetId: setup.assetId, ticker: setup.ticker, micros, at, paid: false,
    });
    void settleWins().catch((error) => console.warn('[hosted] a win could not be sent', error));
    return { micros, ticker: setup.ticker };
  });
}

/** The same win always takes the same place in the ledger's order, so two devices can't both pay it. */
const nonceFor = async (win: HostedWin) => 1000 + parseInt((await sha256(new TextEncoder().encode(win.id))).slice(0, 12), 16);

/** Send every win still owed. What can't go out now stays written down for the next try. */
export const settleWins = (): Promise<void> => inTurn(payAll);

async function payAll(): Promise<void> {
  const owner = getCurrentUser()?.id;
  const due = (await allWins()).filter((w) => !w.paid && w.address.endsWith(`~${owner}`));
  if (!due.length) { trouble = ''; return; }
  await ready();
  let failed = '';
  for (const win of due) {
    try {
      if (!onLedger(win)) {
        const vault = getHoldRecord(win.recordId);
        if (vault?.type !== 'page-vault') throw new Error('The vault this was won from is not on this device.');
        await payFromVault(vault, { id: payName(win), nonce: await nonceFor(win), to: win.to, assetId: win.assetId, micros: win.micros });
      }
      await saveWin({ ...win, paid: true });
    } catch (error) {
      failed = error instanceof Error ? error.message : 'A reward could not be sent.';
    }
  }
  if (trouble !== failed) { trouble = failed; hostedChanged(); }
}

/** Pay the winners, close the vault, and bring the rest back to the wallet. */
export function takeBack(address: string): Promise<Array<{ ticker: string; micros: number }>> {
  return inTurn(async () => {
    await ready();
    await payAll();
    const row = await getHosted(address, getCurrentUser()?.id);
    const record = recordFor(address, row?.vault);
    // No more wins from here on, even if only some of it comes back.
    if (row?.vault) await changeHosted(address, (now) => now && { ...now, vault: undefined });
    if (!record) return [];
    const back = await emptyVault(record, owedFrom(record, await winsOn(address)));
    hostedChanged();
    return back;
  });
}

/** Whether a page still has tokens in its vault, so it must stay hosted. */
export async function vaultHoldsTokens(address: string): Promise<boolean> {
  const { held, owed } = await readVault(address);
  return held.length > 0 || owed > 0;
}
