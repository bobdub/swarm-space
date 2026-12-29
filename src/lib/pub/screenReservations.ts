/**
 * screenReservations: paid time on the lounge's big screen.
 *
 * The payment is the reservation. Its signed ledger entry carries a
 * fingerprint of which Brain's screen it is for and when, so nobody can make
 * one in another member's name or use one payment for two screens, and the
 * public ledger never names a private project.
 *
 * Every device works out the same timetable from the reservations it holds:
 * in order of start, each beginning when the one before it is over. While
 * somebody has the screen, anybody else can pay for the next spot, which begins
 * when all the time paid for so far is over. When two people pay at the same
 * moment, the later one gets the time straight after, so nobody pays for nothing.
 *
 * SWARM payments count once this device's ledger holds them. Credits live on
 * each member's own device, so peers can check only the buyer's signature and
 * the amount, as with land sales.
 */
import { useSyncExternalStore } from 'react';
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { networkScoped } from '@/lib/blockchain/network';
import { COMMUNITY_POOL, VAULT_CREDITS_CURRENCY } from '@/lib/blockchain/poolLedger';
import { CREDIT_TO_SWARM_RATIO, type SwarmTransaction } from '@/lib/blockchain/types';
import { payVault, vaultPrice, type VaultCurrency, type VaultPrice } from '@/lib/blockchain/vaultSale';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { getActiveUniverse } from '@/lib/world/worldPlacementsStore';

/** What a quarter of an hour costs, in SWARM. In Credits it is the same value at the Market's rate. */
export const QUARTER_SWARM = 5;
export const QUARTER_MS = 15 * 60_000;
/** How many quarters can be bought at once. */
export const QUARTER_PACKS = [1, 2, 3, 4] as const;
/** Nobody can hold the screen further ahead than this. */
export const MAX_AHEAD_MS = 2 * 60 * 60_000;
/** Clocks may differ this much, and a payment may take this long. */
const SLACK_MS = 2 * 60_000;
/** Kept this long after the end, so late arrivals work out the same timetable. */
const KEEP_MS = 60 * 60_000;
/** One that began before this is of no use to any timetable. */
const OLDEST_MS = 24 * 60 * 60_000;
/** Most reservations kept for one screen, and sent in one message. */
export const MAX_RESERVATIONS = 24;
const MAX_NAME = 40;

export interface ScreenReservation {
  /** Which Brain's screen (universe key). */
  scope: string;
  startsAt: number;
  quarters: number;
  /** The member's name when they paid (display only). */
  name: string;
  /** Random, so the fingerprint on the ledger can't be guessed back to a Brain. */
  salt: string;
  /** The signed ledger entry that paid for it. */
  payment: SwarmTransaction;
}

/** Somebody's time on the screen. Back-to-back reservations of one member are one slot. */
export interface ScreenSlot { ownerId: string; name: string; from: number; until: number }

const STORAGE_KEY = networkScoped('swarm:pub-screen-reservations');
/** Keyed by the payment's signature, which nobody else can make. */
const held = new Map<string, ScreenReservation>();
let timetables = new Map<string, readonly ScreenSlot[]>();
const listeners = new Set<() => void>();
let hydrated = false;

const paidAt = (r: ScreenReservation) => Date.parse(r.payment.timestamp);
const inOrder = (a: ScreenReservation, b: ScreenReservation) =>
  a.startsAt - b.startsAt || paidAt(a) - paidAt(b) || (a.payment.signature < b.payment.signature ? -1 : 1);

// ── Checking ────────────────────────────────────────────────────────────

async function fingerprint(r: Omit<ScreenReservation, 'payment'>): Promise<string> {
  const { scope, startsAt, quarters, name, salt } = r;
  const hash = await crypto.subtle.digest('SHA-256', canonicalJsonBytes({ scope, startsAt, quarters, name, salt }) as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function covers(tx: SwarmTransaction, quarters: number): boolean {
  if (tx.to !== COMMUNITY_POOL || tx.meta?.marketVault !== true || tx.fee !== 0) return false;
  const swarm = quarters * QUARTER_SWARM;
  if (tx.type === 'token_transfer') return Number(tx.amount) >= swarm - 1e-9;
  // The rate moves with the Market, never below this (`spotCreditsPerSwarm`).
  return tx.type === 'custom_token_transfer' && tx.meta.currency === VAULT_CREDITS_CURRENCY && Number(tx.amount) >= swarm * CREDIT_TO_SWARM_RATIO;
}

/** Rebuilt field by field from what a peer or the disk says. Signatures are checked apart. */
function readReservation(raw: unknown): ScreenReservation | null {
  const r = raw as Partial<ScreenReservation> | null | undefined;
  const tx = r?.payment;
  if (!r || !tx || typeof tx !== 'object') return null;
  if (typeof r.scope !== 'string' || !r.scope || r.scope.length > 200) return null;
  if (!Number.isSafeInteger(r.startsAt) || !(QUARTER_PACKS as readonly number[]).includes(r.quarters!)) return null;
  if (typeof r.name !== 'string' || !r.name || r.name.length > MAX_NAME) return null;
  if (typeof r.salt !== 'string' || !/^[a-f0-9]{32}$/.test(r.salt)) return null;
  if (typeof tx.id !== 'string' || !tx.id || tx.id.length > 128 || typeof tx.from !== 'string' || !tx.from || typeof tx.signature !== 'string') return null;
  const paid = Date.parse(tx.timestamp);
  if (!Number.isFinite(paid) || r.startsAt! < paid - SLACK_MS || r.startsAt! > paid + MAX_AHEAD_MS) return null;
  if (!covers(tx, r.quarters!)) return null;
  // A payment is under 2 KB; nothing longer is kept or passed on.
  if (JSON.stringify(tx).length > 4000) return null;
  return { scope: r.scope, startsAt: r.startsAt!, quarters: r.quarters!, name: r.name, salt: r.salt, payment: tx };
}

/** Whether the ledger here holds the payment, taking a signed and funded one in. */
async function isPaid(tx: SwarmTransaction): Promise<boolean> {
  if (tx.type !== 'token_transfer') return true;
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  if (!chain.hasTransaction(tx.id)) return chain.acceptSwarmTransfer(tx);
  // It must be this very payment: anybody can sign a new one under an old id.
  const same = (t: SwarmTransaction) => t.id === tx.id && t.signature === tx.signature;
  return chain.getPendingTransactions().some(same) || chain.getChain().some((block) => block.transactions.some(same));
}

/**
 * Take a peer's reservations for this screen. True when one is new here and
 * holds up. They are kept together, since one can depend on another's time.
 */
export async function acceptPeerReservations(list: unknown, scope: string): Promise<boolean> {
  hydrate();
  if (!Array.isArray(list)) return false;
  const good: ScreenReservation[] = [];
  for (const raw of list.slice(0, MAX_RESERVATIONS)) {
    const r = await checked(raw, scope);
    if (r) good.push(r);
  }
  return good.length > 0 && add(good);
}

async function checked(raw: unknown, scope: string): Promise<ScreenReservation | null> {
  const r = readReservation(raw);
  if (!r || r.scope !== scope || held.has(r.payment.signature)) return null;
  const now = networkNow();
  if (paidAt(r) > now + SLACK_MS || r.startsAt + OLDEST_MS < now) return null;
  if (r.payment.meta?.screenTime !== await fingerprint(r)) return null;
  const { verifyLedgerSignature, verifySwarmTransfer } = await import('@/lib/blockchain/wallets/tipSignature');
  const signed = r.payment.type === 'token_transfer' ? await verifySwarmTransfer(r.payment) : await verifyLedgerSignature(r.payment);
  return signed && await isPaid(r.payment) ? r : null;
}

// ── Keeping ─────────────────────────────────────────────────────────────

function load(): void {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored ones were verified when they arrived; shape-check only.
    if (Array.isArray(list)) for (const raw of list) { const r = readReservation(raw); if (r) held.set(r.payment.signature, r); }
  } catch { /* storage blocked or corrupt */ }
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  load();
}

/** Keep these, and forget what no longer matters. True when one of them is worth keeping. */
function add(fresh: ScreenReservation[]): boolean {
  // Another tab may have written since.
  load();
  for (const r of fresh) held.set(r.payment.signature, r);
  timetables = new Map();
  for (const scope of new Set([...held.values()].map((x) => x.scope))) {
    const placed = place(scope);
    // One that pushed the next one back stays, or everything after it would move.
    let gone = 0;
    placed.forEach((p, i) => { if (p.until + KEEP_MS < networkNow() && !(placed[i + 1]?.reservation.startsAt < p.until)) gone = i + 1; });
    for (const p of [...placed.slice(0, gone), ...placed.slice(gone + MAX_RESERVATIONS)]) held.delete(p.reservation.payment.signature);
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...held.values()])); } catch { /* storage blocked or full */ }
  listeners.forEach((l) => { try { l(); } catch { /* ignore */ } });
  return fresh.some((r) => held.has(r.payment.signature));
}

/** What this device holds for one screen, to pass on. */
export function listReservations(scope: string): ScreenReservation[] {
  hydrate();
  return [...held.values()].filter((r) => r.scope === scope).sort(inOrder);
}

// ── The timetable ───────────────────────────────────────────────────────

function place(scope: string): Array<{ reservation: ScreenReservation; from: number; until: number }> {
  let free = -Infinity;
  return listReservations(scope).map((reservation) => {
    const from = Math.max(reservation.startsAt, free);
    free = from + reservation.quarters * QUARTER_MS;
    return { reservation, from, until: free };
  });
}

export function screenSlots(scope: string = getActiveUniverse()): readonly ScreenSlot[] {
  hydrate();
  const known = timetables.get(scope);
  if (known) return known;
  const slots: ScreenSlot[] = [];
  for (const { reservation: { payment, name }, from, until } of place(scope)) {
    const last = slots[slots.length - 1];
    if (last && last.ownerId === payment.from && last.until === from) last.until = until;
    else slots.push({ ownerId: payment.from, name, from, until });
  }
  timetables.set(scope, slots);
  return slots;
}

/** Whose screen it is right now, or null when it is free for everyone. */
export function screenHolder(scope: string = getActiveUniverse(), now: number = networkNow()): ScreenSlot | null {
  return screenSlots(scope).find((s) => s.from <= now && now < s.until) ?? null;
}

/** The time a member has paid for that has not begun: they reserved the next spot, or somebody paid a moment before them. */
export function waitingSlot(ownerId: string | undefined, now: number = networkNow()): ScreenSlot | null {
  return screenSlots().find((s) => s.ownerId === ownerId && s.from > now) ?? null;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  // A slot begins and ends by itself.
  const timer = setInterval(cb, 1000);
  return () => { listeners.delete(cb); clearInterval(timer); };
}

/** Whose screen it is, drawn again whenever the minutes left change. */
export function useScreenHolder(): ScreenSlot | null {
  const holder = useSyncExternalStore(subscribe, () => screenHolder(), () => null);
  useSyncExternalStore(subscribe, () => (holder ? minutesLeft(holder.until) : ''), () => '');
  return holder;
}

// ── Paying ──────────────────────────────────────────────────────────────

export const reservationPrice = (quarters: number): Promise<VaultPrice> => vaultPrice(quarters * QUARTER_SWARM);

/** Why this member can't reserve that much right now, or null. */
export function reserveProblem(quarters: number): string | null {
  const user = getCurrentUser();
  if (!user || isGuestUser(user)) return 'Sign in with an account to reserve the screen.';
  if (!(QUARTER_PACKS as readonly number[]).includes(quarters)) return 'The screen is not reserved for that long at once.';
  const now = networkNow();
  // Somebody else's time is no obstacle: this one begins when the last one paid for is over.
  if (nextFree(now) + quarters * QUARTER_MS > now + MAX_AHEAD_MS) {
    return nextFree(now) > now && screenSlots().some((s) => s.until > now && s.ownerId !== user.id)
      ? 'The screen is taken for the next two hours. Try again when some of that time has passed.'
      : 'The screen can be held for two hours at most. Add more time later.';
  }
  return null;
}

const nextFree = (now: number) => Math.max(now, screenSlots().at(-1)?.until ?? 0);

/** When time paid for now would begin: at once, or when the last time anybody paid for is over. */
export const nextSpot = (now: number = networkNow()): number => nextFree(now);

/** Everybody's time that is still to come, the earliest first. */
export function comingSlots(now: number = networkNow()): readonly ScreenSlot[] {
  return screenSlots().filter((s) => s.from > now);
}

/** How long until then, in real minutes, which is what is paid for. The village's own clock runs seven times faster. */
export function minutesLeft(until: number): string {
  const minutes = Math.max(1, Math.ceil((until - networkNow()) / 60_000));
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/**
 * Reserve the active Brain's screen for the signed-in member, or add to the
 * time they have, at the price they were shown. Throws, and charges nothing,
 * when it can't be done.
 */
export async function buyScreenTime(quarters: number, currency: VaultCurrency, price: VaultPrice, byName: string): Promise<void> {
  const buy = async () => {
    const problem = reserveProblem(quarters) ?? offlineSpendProblem('reserve the screen');
    if (problem) throw new Error(problem);
    const { id: userId } = getCurrentUser()!;
    // Without the key the payment would go out unsigned, and nobody would honour it.
    if (!await getCachedPrivateKey()) throw new Error('Your wallet is locked. Sign in again to unlock it; nothing was charged.');
    if (currency === 'SWARM') {
      const { swarmSpendProblem } = await import('@/lib/blockchain/token');
      const short = await swarmSpendProblem(userId, price.swarm, 'spent');
      if (short) throw new Error(short);
    }
    const terms = {
      scope: getActiveUniverse(),
      startsAt: Math.round(nextFree(networkNow())),
      quarters,
      name: byName.trim().slice(0, MAX_NAME).trim() || 'Someone',
      salt: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''),
    };
    const payment = await payVault(userId, price, currency, `Lounge screen: ${quarters * 15} minutes`, { screenTime: await fingerprint(terms) });
    add([{ ...terms, payment }]);
  };
  await (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('swarm-screen-reserve', buy) : buy());
}

/** Test-only reset. */
export function __resetReservations(): void {
  held.clear();
  timetables = new Map();
  hydrated = false;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
