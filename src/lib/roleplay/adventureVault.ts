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
 * reload delays it and never loses it, and one win is never sent twice. The
 * member's other devices keep the same notes (`vaultNotes.ts`): any of them can
 * pay a win, under the same id, and none takes back what is owed.
 */
import { accountDeviceId } from '@/lib/account/deviceId';
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { getWalletTipAssets, type TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { CREDIT_REWARDS, getCreditBalance, tipUser, transferCredits } from '@/lib/credits';
import { get } from '@/lib/store';
import { emptyVault, payFromVault, storeInVault, vaultPayId } from '@/lib/tokenHolds/holdActions';
import { vaultHoldings, type VaultHolding } from '@/lib/tokenHolds/holdLedger';
import { getHoldRecord, hydrateHolds, listVaults } from '@/lib/tokenHolds/holdStore';
import type { AdventureVaultRecord } from '@/lib/tokenHolds/records';
import { countCredits, creditsIn, CREDITS_ID, isUserId, keepNotes, loadNotes, subscribeNotes, type Owed, type VaultNotes } from './vaultNotes';
import { amountOf, isMicros, MAX_VAULT_ASSETS, MICROS, microsOf, type Sum, type VaultAsset } from './vaultPool';

export { CREDITS_ID, type Owed };
/** As many Credits as may be sent in one day. */
export const MAX_VAULT_CREDITS = CREDIT_REWARDS.TRANSFER_RATE_LIMIT.DAILY_AMOUNT_LIMIT;

/** How long the device a win was made on has it to itself, before another of the member's devices pays it. */
const PAY_FOR_OTHER_MS = 60_000;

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

  constructor(readonly userId: string) { subscribeNotes(userId, () => this.changed()); }

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private changed(): void { this.listeners.forEach((fn) => fn()); }

  // Read from the browser each time: another tab may have written since.
  private notes(): VaultNotes { return loadNotes(this.userId); }
  private write(edit: (notes: VaultNotes) => VaultNotes): boolean { return keepNotes(this.userId, edit(this.notes())); }

  async ready(): Promise<void> {
    await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
    await this.refresh();
  }

  /** Look again at the wallet; the ledger itself is read whenever it is asked. */
  async refresh(): Promise<void> {
    try {
      this.creditBalance = await getCreditBalance(this.userId);
    } catch { /* the last known balance stands */ }
    this.changed();
  }

  /** What of one vault belongs to winners, by asset: owed, or paid by another device in a transfer that isn't here yet. */
  private owedFrom(vaultId: string, notes = this.notes()): Record<string, number> {
    const sums: Record<string, number> = {};
    for (const o of notes.wins) {
      if (o.vaultId !== vaultId || getSwarmChain().hasTransaction(txIdOf(o))) continue;
      sums[o.asset] = (sums[o.asset] ?? 0) + o.micros;
    }
    return sums;
  }

  private free(vault: AdventureVaultRecord, notes: VaultNotes): Array<VaultHolding & { free: number }> {
    const owed = this.owedFrom(vault.id, notes);
    return vaultHoldings(getSwarmChain(), vault).map((h) => ({ ...h, free: Math.max(0, h.left - (owed[h.assetId] ?? 0)) }));
  }

  /** The vault being used: this browser's own, or one that was filled elsewhere and still holds something. */
  private current(notes: VaultNotes): AdventureVaultRecord | null {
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
    const credits = creditsIn(notes);
    const owedCredits = owedOf(notes).reduce((sum, o) => sum + (o.asset === CREDITS_ID ? o.micros : 0), 0);
    // Credits spent elsewhere in the meantime can't be won.
    const left = Math.max(0, Math.min(credits.left, Math.floor(this.creditBalance) * MICROS - owedCredits));
    return [
      ...(credits.total ? [{ id: CREDITS_ID, ticker: 'Credits', total: credits.total, left, step: MICROS }] : []),
      ...tokens,
    ].slice(0, MAX_VAULT_ASSETS);
  }

  owed(): Owed[] { return owedOf(this.notes()); }
  problem(): string { return this.trouble; }

  /** Credits already set aside here, or on their way to a winner, can't be stored a second time. */
  private storable(asset: TipAsset): number {
    if (asset.id !== CREDITS_ID) return asset.balance;
    const notes = this.notes();
    const spoken = creditsIn(notes).left + owedOf(notes).reduce((sum, o) => sum + (o.asset === CREDITS_ID ? o.micros : 0), 0);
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
      if (amountOf(creditsIn(this.notes()).left) + amount > MAX_VAULT_CREDITS) throw new Error(`A vault holds up to ${MAX_VAULT_CREDITS.toLocaleString()} Credits, as many as may be sent in a day.`);
      if (!this.write((n) => ({ ...n, credits: countCredits(n, micros, 0) }))) throw new Error('This browser has no room to note it down.');
      return;
    }
    const vault = await storeInVault(this.current(this.notes()), assetId, amount);
    this.write((n) => ({ ...n, vaultId: vault.id }));
  }

  /** Owe a winner, or whoever is given a gift, this much, and set about paying it. False when it could not be noted down, and nothing was promised. */
  award(to: string, asset: string, micros: number, gift = false): boolean {
    const notes = this.notes();
    const held = this.pool().find((a) => a.id === asset);
    const vaultId = asset === CREDITS_ID ? CREDITS_ID : this.current(notes)?.id;
    if (!held || !vaultId || !isUserId(to) || to === this.userId || !isMicros(micros) || micros > held.left) return false;
    this.lastNonce = Math.max(Date.now(), this.lastNonce + 1, ...notes.wins.map((o) => o.nonce + 1));
    const win: Owed = { id: crypto.randomUUID(), nonce: this.lastNonce, vaultId, to, asset, ticker: held.ticker, micros, by: accountDeviceId(), ...(gift ? { gift: true as const } : {}) };
    const saved = this.write((n) => ({
      ...n,
      credits: asset === CREDITS_ID ? countCredits(n, 0, micros) : n.credits,
      wins: [...n.wins, win],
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
      const win = this.owed().find((o) => !failed.has(o.id) && !isBeingPaid(o));
      if (!win) break;
      try {
        await this.pay(win);
        this.write((n) => ({ ...n, wins: n.wins.map((o) => (o.id === win.id ? { ...o, paid: true } : o)) }));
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
      const amount = amountOf(win.micros);
      // A gift is a tip; one larger than a tip may be goes as a transfer.
      if (win.gift && amount <= CREDIT_REWARDS.TIP_MAX) await tipUser(win.to, amount, { id, message: 'A gift in a Roleplay adventure' });
      else await transferCredits(win.to, amount, { id, message: win.gift ? 'A gift in a Roleplay adventure' : 'Won in a Roleplay adventure' });
      return;
    }
    const vault = getHoldRecord(win.vaultId);
    if (vault?.type !== 'vault') throw new Error('The vault this was won from is not on this device.');
    await payFromVault(vault, { id: win.id, nonce: win.nonce, to: win.to, assetId: win.asset, micros: win.micros, gift: win.gift });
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
    this.write((n) => ({ ...n, round: n.round + 1, vaultId: null, credits: {} }));
    await this.refresh();
    return back;
  }
}

const owedOf = (notes: VaultNotes): Owed[] => notes.wins.filter((w) => !w.paid);
/** Won a moment ago on another device, which is most likely paying it now. */
const isBeingPaid = (o: Owed): boolean => !!o.by && o.by !== accountDeviceId() && Math.abs(Date.now() - o.nonce) < PAY_FOR_OTHER_MS;
const txIdOf = (o: Owed): string => vaultPayId(o.vaultId, o.id);

const vaults = new Map<string, AdventureVault>();
export function adventureVaultOf(userId: string): AdventureVault {
  let vault = vaults.get(userId);
  if (!vault) vaults.set(userId, vault = new AdventureVault(userId));
  return vault;
}
