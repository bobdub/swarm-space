/**
 * What a Dragon Master's devices note down about the adventure vault: the
 * Credits set aside for it, and every win and whether it was paid.
 *
 * The notes of two devices join without losing or doubling anything. Each
 * device counts in a row of its own what it set aside and what was won of
 * that, and both numbers only grow; taking everything back starts a new round,
 * and the later round stands. A win keeps the id it is paid under, and once
 * any device has paid it, it is paid.
 */
import { accountDeviceId } from '@/lib/account/deviceId';
import { keep, loadKept } from './sessionSave';
import { isAssetId, isMicros, isTicker } from './vaultPool';

export const CREDITS_ID = 'credits';

/** A win on its way to its winner. */
export interface Owed { id: string; nonce: number; vaultId: string; to: string; asset: string; ticker: string; micros: number; /** The device it was won on. */ by?: string; /** Handed over by the Dragon Master, not won on a square. */ gift?: true }
export interface Win extends Owed { paid?: true }
export interface VaultNotes {
  /** One more each time everything was taken back. */
  round: number;
  /** The vault of the adventure being played. */
  vaultId: string | null;
  /** Credits this round, in micros, by device: set aside, and won. */
  credits: Record<string, [stored: number, won: number]>;
  wins: Win[];
}

const MAX_ROWS = 256;

export const isUserId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{16}$/.test(v);
const isCount = (v: unknown): v is number => v === 0 || isMicros(v);

/**
 * Owed ones first, then paid ones, each by age: the same list on every device.
 * No paid win is ever dropped: a device without its transfer keeps its amount
 * back by this note, and an old copy would bring it back as unpaid.
 */
function tidy(wins: Win[]): Win[] {
  const byAge = [...wins].sort((a, b) => a.nonce - b.nonce || (a.id < b.id ? -1 : 1));
  return [...byAge.filter((w) => !w.paid), ...byAge.filter((w) => w.paid)];
}

export function readNotes(raw: unknown): VaultNotes {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const credits: VaultNotes['credits'] = {};
  const c = (n.credits ?? {}) as Record<string, unknown>;
  if (n.round === undefined) {
    // From before devices shared these: one total, and what was left of it.
    if (isMicros(c.total) && isCount(c.left) && c.left <= c.total) credits[accountDeviceId()] = [c.total, c.total - c.left];
  } else {
    for (const [device, row] of Object.entries(c).slice(0, MAX_ROWS)) {
      if (device !== '__proto__' && Array.isArray(row) && isCount(row[0]) && isCount(row[1])) credits[device] = [row[0], row[1]];
    }
  }
  const wins = [n.wins, n.owed].flatMap((list) => (Array.isArray(list) ? list as unknown[] : [])).filter((raw): raw is Win => {
    const o = raw as Partial<Win> | null;
    return !!o && typeof o.id === 'string' && Number.isSafeInteger(o.nonce)
      && typeof o.vaultId === 'string' && isUserId(o.to) && isAssetId(o.asset) && isTicker(o.ticker) && isMicros(o.micros);
  });
  return {
    round: Number.isSafeInteger(n.round) && (n.round as number) > 0 ? n.round as number : 1,
    vaultId: typeof n.vaultId === 'string' ? n.vaultId : null, credits, wins: tidy(wins),
  };
}

/** The notes of two devices as one. */
export function joinNotes(newer: VaultNotes, older: VaultNotes): VaultNotes {
  const wins = new Map(older.wins.map((w) => [w.id, w]));
  for (const w of newer.wins) wins.set(w.id, wins.get(w.id)?.paid ? { ...w, paid: true } : w);
  const now = older.round > newer.round ? older : newer;
  const credits = { ...now.credits };
  let { vaultId } = now;
  if (newer.round === older.round) {
    vaultId = newer.vaultId ?? older.vaultId;
    for (const [device, [stored, won]] of Object.entries(older.credits)) {
      const row = credits[device] ?? [0, 0];
      credits[device] = [Math.max(row[0], stored), Math.max(row[1], won)];
    }
  }
  return { round: now.round, vaultId, credits, wins: tidy([...wins.values()]) };
}

/** Credits set aside, and still to be won. Two devices apart can promise more than there was: then nothing is left. */
export function creditsIn({ credits }: VaultNotes): { total: number; left: number } {
  const rows = Object.values(credits);
  const total = rows.reduce((sum, [stored]) => sum + stored, 0);
  return { total, left: Math.max(0, total - rows.reduce((sum, [, won]) => sum + won, 0)) };
}

/** Count Credits set aside, or won, on this device. */
export function countCredits(notes: VaultNotes, stored: number, won: number): VaultNotes['credits'] {
  const id = accountDeviceId();
  const row = notes.credits[id] ?? [0, 0];
  return { ...notes.credits, [id]: [row[0] + stored, row[1] + won] };
}

const listeners = new Map<string, Set<() => void>>();

/** Hear of every change to a member's notes, also one made on another of their devices. */
export function subscribeNotes(userId: string, fn: () => void): () => void {
  const all = listeners.get(userId) ?? new Set();
  listeners.set(userId, all.add(fn));
  return () => { all.delete(fn); };
}

export const loadNotes = (userId: string): VaultNotes => readNotes(loadKept('vault', userId));

/** False when this browser has no room for them. */
export function keepNotes(userId: string, notes: VaultNotes): boolean {
  const saved = keep('vault', userId, { ...notes, wins: tidy(notes.wins) });
  listeners.get(userId)?.forEach((fn) => fn());
  return saved;
}
