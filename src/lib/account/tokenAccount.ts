/**
 * tokenAccount — one holding of a creator token for an account on several devices.
 *
 * Holdings are kept on each member's own devices (`profileTokenBalance.ts`),
 * as a single amount that says nothing of where it came from. Beside it this
 * keeps what the amount is made of, so two devices can be added up without
 * counting anything twice:
 *
 *   base  what was held before the devices first compared. Each has its own
 *         idea of it, and only one can be right: the latest, but any over the
 *         free starting tokens that a new browser gives itself, and those over
 *         a copy that a peer handed back or that only tips made (dated 0).
 *   tips  signed tips from the ledger, which every device applies by itself,
 *         each once by its id
 *   rows  what each device has added or taken since, the newest of each
 *
 * What may be sold is still capped by the ledger (`provenHolding.ts`).
 */
import { creatorTipMove } from '@/lib/blockchain/wallets/creatorTokenTips';
import { _allTransactionsForExternalLedger as allTransactions } from '@/lib/blockchain/wallets/walletLink';
import { getProfileTokenHolding, getUserProfileTokenHoldings, replaceProfileTokenHolding, type ProfileTokenHolding } from '@/lib/blockchain/profileTokenBalance';
import { CREATOR_TOKEN_INITIAL_CREATOR_SEED } from '@/lib/blockchain/types';
import { get, put } from '@/lib/store';

export interface SharedHolding {
  ticker: string;
  creatorUserId: string;
  base: { v: number; at: number };
  /** What each tip added (or took), by its id. */
  tips: Record<string, number>;
  rows: Record<string, { v: number; rev: number }>;
}
interface Parts { ownRow: string; shared: SharedHolding }

const MAX_ROWS = 256;
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;
const sum = (ns: number[]) => ns.reduce((total, n) => total + n, 0);
const partsKey = (userId: string, tokenId: string) => `token-parts:${userId}:${tokenId}`;
const totalOf = ({ base, tips, rows }: SharedHolding) => tidy(base.v + sum(Object.values(tips)) + sum(Object.values(rows).map((r) => r.v)));

/**
 * What this holding is made of, with whatever changed since the last look put in this device's row.
 * Null while it counts a tip that neither the ledger here nor `known` has yet: the tip would pass for something else.
 */
async function partsOf(holding: ProfileTokenHolding, known: SharedHolding['tips'] = {}): Promise<Parts | null> {
  const key = partsKey(holding.userId, holding.tokenId);
  const saved = (await get<{ k: string; v: Parts }>('meta', key))?.v;
  const tips = { ...saved?.shared.tips };
  const lacking = () => (holding.ledgerTips ?? []).filter((id) => !(id in tips));
  for (const id of lacking()) if (id in known) tips[id] = known[id];
  const unknown = lacking();
  if (unknown.length > 0) {
    const wanted = new Set(unknown);
    for (const tx of allTransactions()) {
      const move = wanted.has(tx.id) ? creatorTipMove(tx) : null;
      if (move) tips[move.id] = move.to === holding.userId ? move.amount : -move.amount;
    }
    if (lacking().length > 0) return null;
  }
  const parts: Parts = saved
    ? { ownRow: saved.ownRow, shared: { ...saved.shared, tips, rows: { ...saved.shared.rows } } }
    : {
        ownRow: crypto.randomUUID(),
        shared: {
          ticker: holding.ticker, creatorUserId: holding.creatorUserId, tips, rows: {},
          base: { v: tidy(holding.amount - sum(Object.values(tips))), at: holding.fromPeer ? 0 : Date.parse(holding.lastUpdated) || 0 },
        },
      };
  const { rows } = parts.shared;
  const v = tidy((rows[parts.ownRow]?.v ?? 0) + holding.amount - Math.max(0, totalOf(parts.shared)));
  if (v !== (rows[parts.ownRow]?.v ?? 0)) rows[parts.ownRow] = { v, rev: (rows[parts.ownRow]?.rev ?? 0) + 1 };
  if (JSON.stringify(parts) !== JSON.stringify(saved)) await put('meta', { k: key, v: parts });
  return parts;
}

const standing = ({ base }: SharedHolding) => (base.at === 0 ? 0 : base.v === CREATOR_TOKEN_INITIAL_CREATOR_SEED ? 1 : 2);

/** The same whichever way round, and however often. */
export function joinHoldings(a: SharedHolding, b: SharedHolding): SharedHolding {
  const aFirst = standing(a) !== standing(b) ? standing(a) > standing(b) : a.base.at !== b.base.at ? a.base.at > b.base.at : a.base.v >= b.base.v;
  const rows = { ...a.rows };
  for (const [who, row] of Object.entries(b.rows)) if (!(rows[who]?.rev >= row.rev)) rows[who] = row;
  return { ...(aFirst ? a : b), tips: { ...b.tips, ...a.tips }, rows };
}

export function isSharedHolding(raw: unknown): raw is SharedHolding {
  const h = raw as SharedHolding | null;
  const plain = (o: unknown): o is Record<string, unknown> => !!o && typeof o === 'object' && !Array.isArray(o);
  return plain(h) && typeof h.ticker === 'string' && typeof h.creatorUserId === 'string'
    && Number.isFinite(h.base?.v) && Number.isFinite(h.base?.at)
    && plain(h.tips) && Object.values(h.tips).every(Number.isFinite)
    && plain(h.rows) && Object.keys(h.rows).length <= MAX_ROWS
    && Object.values(h.rows).every((r) => Number.isFinite(r?.v) && Number.isSafeInteger(r?.rev) && r.rev > 0);
}

/** This account's holdings, by token; undefined for one that has to wait for the ledger. */
export async function sharedHoldings(userId: string): Promise<Map<string, SharedHolding | undefined>> {
  const out = new Map<string, SharedHolding | undefined>();
  for (const holding of await getUserProfileTokenHoldings(userId)) out.set(holding.tokenId, (await partsOf(holding))?.shared);
  return out;
}

/** Add up with what another device of this account has. One that waits for the ledger is left as it is, and told once it no longer does. */
export async function acceptSharedHolding(userId: string, tokenId: string, sent: SharedHolding): Promise<void> {
  for (;;) {
    const held = await getProfileTokenHolding(userId, tokenId);
    const parts = held ? await partsOf(held, sent.tips) : null;
    if (held && !parts) return;
    const shared = parts ? joinHoldings(parts.shared, sent) : sent;
    const next: ProfileTokenHolding = {
      ...held, userId, tokenId, ticker: shared.ticker, creatorUserId: shared.creatorUserId,
      amount: Math.max(0, totalOf(shared)),
      lastUpdated: new Date(Math.max(Date.parse(held?.lastUpdated ?? '') || 0, shared.base.at)).toISOString(),
      ledgerTips: [...new Set([...(held?.ledgerTips ?? []), ...Object.keys(shared.tips)])],
    };
    // Bought or sent in the meantime: look again.
    if (!await replaceProfileTokenHolding(held, next, { k: partsKey(userId, tokenId), v: { ownRow: parts?.ownRow ?? crypto.randomUUID(), shared } })) continue;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('creator-vault-update', { detail: { tokenId, source: 'mirror' } }));
    return;
  }
}
