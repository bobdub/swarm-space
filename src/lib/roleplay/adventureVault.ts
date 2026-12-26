/**
 * The Dragon Master's adventure vault, on their own device: storing rewards,
 * paying the winners, and taking back what is left.
 *
 * - **Tokens** are locked in a hold of their own (`tokenHolds/`): an account
 *   whose key only the Dragon Master can open. What it holds is read from the
 *   ledger, and every payment and refund is an ordinary signed transfer that
 *   each peer checks. Nobody else can pay out of it, whatever they send.
 * - **Credits** have no shared ledger to be locked on. They stay in the wallet,
 *   are only noted down here, and each win is an ordinary Credits transfer.
 *
 * A win is written down (`owed`) before it is sent, so a locked wallet or a
 * reload delays it and never loses it, and one win is never sent twice.
 */
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { getWalletTipAssets, type TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { CREDIT_REWARDS, getCreditBalance, getPendingCreditDelta, transferCredits } from '@/lib/credits';
import { get } from '@/lib/store';
import { emptyVault, payFromVault, storeInVault, vaultPayId } from '@/lib/tokenHolds/holdActions';
import { vaultHoldings, type VaultHolding } from '@/lib/tokenHolds/holdLedger';
import { getHoldRecord, hydrateHolds, listVaults } from '@/lib/tokenHolds/holdStore';
import type { AdventureVaultRecord } from '@/lib/tokenHolds/records';
import { keep, loadKept } from './sessionSave';
import { amountOf, isAssetId, isMicros, isTicker, MAX_VAULT_ASSETS, MICROS, microsOf, type Sum, type VaultAsset } from './vaultPool';

export const CREDITS_ID = 'credits';
/** As many Credits as may be sent in one day. */
export const MAX_VAULT_CREDITS = CREDIT_REWARDS.TRANSFER_RATE_LIMIT.DAILY_AMOUNT_LIMIT;

/** A win on its way to its winner. */
export interface Owed { id: string; nonce: number; vaultId: string; to: string; asset: string; ticker: string; micros: number }
interface Notes {
  /** The vault of the adventure being played. */
  vaultId: string | null;
  credits: { total: number; left: number };
  owed: Owed[];
}

const isUserId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{16}$/.test(v);

function readNotes(raw: unknown): Notes {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const c = (n.credits ?? {}) as Record<string, unknown>;
  const credits = isMicros(c.total) && (c.left === 0 || isMicros(c.left)) && c.left <= c.total ? { total: c.total, left: c.left } : { total: 0, left: 0 };
  const owed = (Array.isArray(n.owed) ? n.owed : []).filter((o): o is Owed => !!o && typeof o.id === 'string' && Number.isSafeInteger(o.nonce)
    && typeof o.vaultId === 'string' && isUserId(o.to) && isAssetId(o.asset) && isTicker(o.ticker) && isMicros(o.micros));
  return { vaultId: typeof n.vaultId === 'string' ? n.vaultId : null, credits, owed };
}

/** The part of a token a payment can be made in, in micros. */
const stepOf = ({ lock }: VaultHolding): number => {
  const decimals = lock.meta?.decimals;
  return typeof decimals === 'number' && decimals < 6 ? 10 ** (6 - decimals) : 1;
};

export class AdventureVault {
  private readonly listeners = new Set<() => void>();
  private creditBalance = 0;
  private lastNonce = 0;
  private paying: Promise<void> | null = null;
  /** Why the last payment did not go out, until one does. */
  private trouble = '';

  constructor(readonly userId: string) {}

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private changed(): void { this.listeners.forEach((fn) => fn()); }

  // Read from the browser each time: another tab may have written since.
  private notes(): Notes { return readNotes(loadKept('vault', this.userId)); }
  private write(edit: (notes: Notes) => Notes): boolean {
    const saved = keep('vault', this.userId, edit(this.notes()));
    this.changed();
    return saved;
  }

  async ready(): Promise<void> {
    await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
    await this.refresh();
  }

  /** Look again at the wallet; the ledger itself is read whenever it is asked. */
  async refresh(): Promise<void> {
    try {
      const [balance, pending] = await Promise.all([getCreditBalance(this.userId), getPendingCreditDelta(this.userId)]);
      // Credits sent while offline are already gone; ones on their way in are not here yet.
      this.creditBalance = balance + Math.min(0, pending);
    } catch { /* the last known balance stands */ }
    this.changed();
  }

  /** What is still owed to winners out of one vault, by asset. */
  private owedFrom(vaultId: string, notes = this.notes()): Record<string, number> {
    const sums: Record<string, number> = {};
    for (const o of notes.owed) {
      if (o.vaultId !== vaultId || getSwarmChain().hasTransaction(txIdOf(o))) continue;
      sums[o.asset] = (sums[o.asset] ?? 0) + o.micros;
    }
    return sums;
  }

  private free(vault: AdventureVaultRecord, notes: Notes): Array<VaultHolding & { free: number }> {
    const owed = this.owedFrom(vault.id, notes);
    return vaultHoldings(getSwarmChain(), vault).map((h) => ({ ...h, free: Math.max(0, h.left - (owed[h.assetId] ?? 0)) }));
  }

  /** The vault being used: this browser's own, or one that was filled elsewhere and still holds something. */
  private current(notes: Notes): AdventureVaultRecord | null {
    const known = notes.vaultId ? getHoldRecord(notes.vaultId) : undefined;
    if (known?.type === 'vault' && known.ownerId === this.userId) return known;
    return listVaults(this.userId).sort((a, b) => b.createdAt - a.createdAt)
      .find((v) => this.free(v, notes).some((h) => h.free > 0)) ?? null;
  }

  /** What the squares may still hold. */
  pool(): VaultAsset[] {
    const notes = this.notes();
    const vault = this.current(notes);
    const tokens = vault ? this.free(vault, notes).map((h) => ({ id: h.assetId, ticker: h.ticker, total: h.total, left: h.free, step: stepOf(h) })) : [];
    const owedCredits = notes.owed.reduce((sum, o) => sum + (o.asset === CREDITS_ID ? o.micros : 0), 0);
    // Credits spent elsewhere in the meantime can't be won.
    const left = Math.max(0, Math.min(notes.credits.left, Math.floor(this.creditBalance) * MICROS - owedCredits));
    return [
      ...(notes.credits.total ? [{ id: CREDITS_ID, ticker: 'Credits', total: notes.credits.total, left, step: MICROS }] : []),
      ...tokens,
    ].slice(0, MAX_VAULT_ASSETS);
  }

  owed(): Owed[] { return this.notes().owed; }
  problem(): string { return this.trouble; }

  /** Credits already set aside here, or on their way to a winner, can't be stored a second time. */
  private storable(asset: TipAsset): number {
    if (asset.id !== CREDITS_ID) return asset.balance;
    const notes = this.notes();
    const spoken = notes.credits.left + notes.owed.reduce((sum, o) => sum + (o.asset === CREDITS_ID ? o.micros : 0), 0);
    return Math.max(0, Math.floor(Math.min(asset.balance, this.creditBalance) - amountOf(spoken)));
  }

  /** What this wallet holds, and how much of it can be stored. */
  async assets(): Promise<TipAsset[]> {
    return (await getWalletTipAssets(this.userId)).map((a) => ({ ...a, balance: this.storable(a) }));
  }

  async store(assetId: string, amount: number): Promise<void> {
    if (getCurrentUser()?.id !== this.userId) throw new Error('Sign in to store rewards.');
    const micros = microsOf(amount);
    if (!isMicros(micros)) throw new Error('Enter an amount above zero.');
    if (amountOf(micros) !== amount) throw new Error('Use at most 6 decimal places.');
    await this.ready();
    const pool = this.pool();
    const held = pool.find((a) => a.id === assetId);
    if (!held && pool.length >= MAX_VAULT_ASSETS) throw new Error(`A vault holds up to ${MAX_VAULT_ASSETS} different rewards.`);
    if (!isMicros((held?.total ?? 0) + micros)) throw new Error('That is more than a vault can count.');
    const asset = (await this.assets()).find((a) => a.id === assetId);
    if (!asset) throw new Error('This asset is not in your wallet.');
    if (asset.unavailable) throw new Error(asset.unavailable);
    if (amount > asset.balance) throw new Error(`You have ${asset.balance} ${asset.ticker} to store.`);
    if (assetId === CREDITS_ID) {
      if (!Number.isInteger(amount)) throw new Error('Credits are whole numbers.');
      if (amountOf(this.notes().credits.left) + amount > MAX_VAULT_CREDITS) throw new Error(`A vault holds up to ${MAX_VAULT_CREDITS.toLocaleString()} Credits, as many as may be sent in a day.`);
      if (!this.write((n) => ({ ...n, credits: { total: n.credits.total + micros, left: n.credits.left + micros } }))) throw new Error('This browser has no room to note it down.');
      return;
    }
    const vault = await storeInVault(this.current(this.notes()), assetId, amount);
    this.write((n) => ({ ...n, vaultId: vault.id }));
  }

  /** Owe a winner this much, and set about paying it. False when it could not be noted down, and nothing was promised. */
  award(to: string, asset: string, micros: number): boolean {
    const notes = this.notes();
    const held = this.pool().find((a) => a.id === asset);
    const vaultId = asset === CREDITS_ID ? CREDITS_ID : this.current(notes)?.id;
    if (!held || !vaultId || !isUserId(to) || to === this.userId || !isMicros(micros) || micros > held.left) return false;
    this.lastNonce = Math.max(Date.now(), this.lastNonce + 1, ...notes.owed.map((o) => o.nonce + 1));
    const win: Owed = { id: crypto.randomUUID(), nonce: this.lastNonce, vaultId, to, asset, ticker: held.ticker, micros };
    const saved = this.write((n) => ({
      ...n,
      credits: asset === CREDITS_ID ? { ...n.credits, left: n.credits.left - micros } : n.credits,
      owed: [...n.owed, win],
    }));
    if (saved) void this.settle();
    return saved;
  }

  /** Send what is owed. What can't go out now stays noted down for the next try. */
  settle(): Promise<void> {
    // One tab at a time, or two would send the same win.
    const run = () => (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('roleplay-vault', () => this.payAll()) as Promise<void> : this.payAll());
    this.paying ??= run().finally(() => { this.paying = null; this.changed(); });
    return this.paying;
  }

  private async payAll(): Promise<void> {
    const failed = new Set<string>();
    for (;;) {
      const win = this.notes().owed.find((o) => !failed.has(o.id));
      if (!win) break;
      try {
        await this.pay(win);
        this.write((n) => ({ ...n, owed: n.owed.filter((o) => o.id !== win.id) }));
      } catch (err) {
        failed.add(win.id);
        this.trouble = err instanceof Error ? err.message : 'A reward could not be sent.';
      }
    }
    if (failed.size === 0) this.trouble = '';
    await this.refresh();
  }

  private async pay(win: Owed): Promise<void> {
    if (getSwarmChain().hasTransaction(txIdOf(win))) return;
    if (win.asset === CREDITS_ID) {
      const id = `roleplay-win:${win.id}`;
      if (await get('creditTransactions', id)) return;
      // Credits leave whichever account is signed in at this moment, so it must be the one that owes them.
      if (getCurrentUser()?.id !== this.userId) throw new Error('Sign in as the Dragon Master who owes this.');
      await transferCredits(win.to, amountOf(win.micros), { id, message: 'Won in a Roleplay adventure' });
      return;
    }
    const vault = getHoldRecord(win.vaultId);
    if (vault?.type !== 'vault') throw new Error('The vault this was won from is not on this device.');
    await payFromVault(vault, { id: win.id, nonce: win.nonce, to: win.to, assetId: win.asset, micros: win.micros });
  }

  /** Pay the winners, then bring everything left back to the wallet. Returns what came back. */
  async close(): Promise<Sum[]> {
    await this.ready();
    await this.settle();
    const notes = this.notes();
    const vault = this.current(notes);
    const back: Sum[] = [];
    const credits = this.pool().find((a) => a.id === CREDITS_ID)?.left ?? 0;
    if (vault) for (const { ticker, micros } of await emptyVault(vault, this.owedFrom(vault.id))) back.push({ ticker, amount: amountOf(micros) });
    if (credits) back.push({ ticker: 'Credits', amount: amountOf(credits) });
    this.write((n) => ({ ...n, vaultId: null, credits: { total: 0, left: 0 } }));
    await this.refresh();
    return back;
  }
}

const txIdOf = (o: Owed): string => vaultPayId(o.vaultId, o.id);

const vaults = new Map<string, AdventureVault>();
export function adventureVaultOf(userId: string): AdventureVault {
  let vault = vaults.get(userId);
  if (!vault) vaults.set(userId, vault = new AdventureVault(userId));
  return vault;
}
