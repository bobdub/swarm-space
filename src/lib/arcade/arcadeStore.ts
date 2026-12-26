/**
 * What this device keeps for the arcade, in a database of its own:
 *
 * - `games`: the full copies of the games its member sells or gives away,
 * - `copies`: games to play here, free ones and ones the member has bought,
 * - `receipts`: the listings of games the member paid for, for when a game leaves the arcade before its copy came,
 * - `sales`: who has a copy of a game sold from here coming,
 * - `offers`: the prices this device quoted to an account, which it keeps to for a while,
 * - `players`: the coins and best scores each account has here,
 * - `codes`: copy codes the member handed out for sales made elsewhere.
 *
 * Nothing here goes to a peer except through `arcadeHost.ts`. The member's own
 * devices share what they bought, their coins and their best scores
 * (`account/recordKinds.ts`), and nothing else of this.
 */
import { networkScoped } from '@/lib/blockchain/network';
import type { ArcadeGame, CopyInfo } from './gameListing';

export interface OwnGame {
  /** `name~authorId` */
  address: string;
  owner: string;
  html: string;
  hash: string;
  /** What a copy costs in SWARM now, or null when it isn't sold for SWARM. */
  priceSwarm: number | null;
}

export interface GameCopy {
  id: string;
  address: string;
  /** Whose copy it is; a free game is anybody's who uses this browser. */
  owner: string | null;
  title: string;
  authorName: string;
  html: string;
  hash: string;
  at: number;
}

/** A game as it was listed when this account bought it. */
export interface Receipt {
  id: string; owner: string; game: ArcadeGame & { copy: CopyInfo }; at: number;
  /** It was paid for, or the copy came. Before that the sale may still come to nothing. */
  sure?: true;
}

export interface GameSale {
  id: string;
  address: string;
  to: string;
  how: 'swarm' | 'code';
  /** The payment's id, or the code. */
  ref: string;
  at: number;
}

/** A price quoted from here to one account. `sale` is the id its sale would have. */
export interface GameOffer { id: string; sale: string; priceSwarm: number; at: number }

export interface CopyCode { code: string; address: string; madeAt: number; usedBy?: string; usedAt?: number }

/** What an account has at the house's machines. */
export interface Player { owner: string; coins: number; best: Record<string, number> }

/**
 * The same as its devices count it. Each has a row of its own, made of what it
 * ever put in and took out. The coins are all that went in less all that went
 * out, so a coin counts once however often the rows are joined.
 */
export interface CoinCount {
  rows: Record<string, [into: number, out: number]>;
  /** Coins that two devices apart both played, and that were let go, so that they don't eat up the next ones bought. Only grows. */
  spared: number;
  best: Record<string, number>;
}
/** As stored. `ownRow` goes with the rows, so a browser that lost them starts a new one. One from before has only `coins`. */
type StoredPlayer = Player & Partial<CoinCount> & { ownRow?: string };

const DB_NAME = networkScoped('swarm-arcade');
const GAMES = 'games';
const COPIES = 'copies';
const RECEIPTS = 'receipts';
const SALES = 'sales';
const OFFERS = 'offers';
const PLAYERS = 'players';
const CODES = 'codes';
type Store = typeof GAMES | typeof COPIES | typeof RECEIPTS | typeof SALES | typeof OFFERS | typeof PLAYERS | typeof CODES;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 2);
      open.onupgradeneeded = ({ oldVersion }) => {
        open.result.createObjectStore(PLAYERS, { keyPath: 'owner' });
        if (oldVersion) return;
        open.result.createObjectStore(GAMES, { keyPath: 'address' });
        open.result.createObjectStore(COPIES, { keyPath: 'id' });
        open.result.createObjectStore(RECEIPTS, { keyPath: 'id' });
        open.result.createObjectStore(SALES, { keyPath: 'id' }).createIndex('address', 'address');
        const offers = open.result.createObjectStore(OFFERS, { keyPath: 'id' });
        offers.createIndex('sale', 'sale');
        offers.createIndex('at', 'at');
        open.result.createObjectStore(CODES, { keyPath: 'code' }).createIndex('address', 'address');
      };
      open.onsuccess = () => {
        // Deleting the account wipes every database: don't hold this one open.
        open.result.onversionchange = () => { open.result.close(); dbPromise = null; };
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

async function read<T>(store: Store, ask: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = ask(db.transaction(store).objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

async function write(stores: Store[], change: (at: (name: Store) => IDBObjectStore) => void): Promise<void> {
  const tx = (await openDb()).transaction(stores, 'readwrite');
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    change((name) => tx.objectStore(name));
  });
}

const listeners = new Set<() => void>();
let tabs: BroadcastChannel | null | undefined;
const tellHere = () => { for (const fn of [...listeners]) fn(); };

function channel(): BroadcastChannel | null {
  if (tabs === undefined) {
    try {
      tabs = new BroadcastChannel(DB_NAME);
      tabs.onmessage = tellHere;
    } catch { tabs = null; }
  }
  return tabs;
}

function changed(): void {
  try { channel()?.postMessage(''); } catch { /* closed: this tab still hears it */ }
  tellHere();
}

/** Games, copies, sales or codes changed, in any tab. */
export function subscribeArcade(fn: () => void): () => void {
  channel();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// ── The member's own games ───────────────────────────────────────────────

export async function getOwnGame(address: string, owner: string | undefined): Promise<OwnGame | undefined> {
  const row = await read<OwnGame | undefined>(GAMES, (s) => s.get(address));
  return row && row.owner === owner ? row : undefined;
}

/** Keep the game as it is given out from now on. */
export async function saveOwnGame(game: OwnGame): Promise<void> {
  await write([GAMES], (at) => { at(GAMES).put(game); });
  changed();
}

// ── Copies to play ───────────────────────────────────────────────────────

const copyId = (address: string, owner: string | null) => `${address}|${owner ?? ''}`;

/** The copy this account can play: one it bought or a free one, whichever came last. A game that was sold may be given away later. */
export async function getCopy(address: string, owner: string | undefined): Promise<GameCopy | undefined> {
  const [bought, free] = await Promise.all([owner, null].map((who) => (who === undefined ? undefined : read<GameCopy | undefined>(COPIES, (s) => s.get(copyId(address, who))))));
  return bought && free ? (free.at > bought.at ? free : bought) : bought ?? free;
}

export async function saveCopy(copy: Omit<GameCopy, 'id'>): Promise<void> {
  await write([COPIES], (at) => { at(COPIES).put({ ...copy, id: copyId(copy.address, copy.owner) } satisfies GameCopy); });
  changed();
}

export async function dropCopy(address: string, owner: string | null): Promise<void> {
  await write([COPIES], (at) => { at(COPIES).delete(copyId(address, owner)); });
  changed();
}

/** Every game this account bought and has here, newest first. They stay when a game leaves the arcade. */
export async function listBought(owner: string): Promise<GameCopy[]> {
  return (await read<GameCopy[]>(COPIES, (s) => s.getAll())).filter((c) => c.owner === owner).sort((a, b) => b.at - a.at);
}

/** Keep what is being bought. `sure` once it is this account's. */
export async function saveReceipt(owner: string, game: Receipt['game'], sure = false): Promise<void> {
  await write([RECEIPTS], (at) => {
    const id = copyId(game.address, owner);
    const found = at(RECEIPTS).get(id);
    found.onsuccess = () => {
      const held = found.result as Receipt | undefined;
      at(RECEIPTS).put({ id, owner, game, at: Date.now(), ...(sure || held?.sure ? { sure: true } : {}) } satisfies Receipt);
    };
  });
  changed();
}

/** The sale came to nothing. What the account has already stays its own. */
export async function dropReceipt(address: string, owner: string): Promise<void> {
  await write([RECEIPTS], (at) => {
    const found = at(RECEIPTS).get(copyId(address, owner));
    found.onsuccess = () => { if (!(found.result as Receipt | undefined)?.sure) at(RECEIPTS).delete(copyId(address, owner)); };
  });
  changed();
}

/** What this account bought or is buying. One whose copy is here is surely bought. */
export async function listReceipts(owner: string): Promise<Receipt[]> {
  const [receipts, copies] = await Promise.all([read<Receipt[]>(RECEIPTS, (s) => s.getAll()), read<IDBValidKey[]>(COPIES, (s) => s.getAllKeys())]);
  return receipts.filter((r) => r.owner === owner).map((r) => (r.sure || !copies.includes(r.id) ? r : { ...r, sure: true }));
}

/** A receipt from another of the account's devices. Pictures stay behind, so one held here is kept. */
export async function takeReceipt(owner: string, sent: Receipt): Promise<void> {
  await write([RECEIPTS], (at) => {
    const id = copyId(sent.game.address, owner);
    const found = at(RECEIPTS).get(id);
    found.onsuccess = () => {
      const cover = sent.game.cover || (found.result as Receipt | undefined)?.game.cover || '';
      at(RECEIPTS).put({ id, owner, game: { ...sent.game, cover }, at: sent.at, sure: true } satisfies Receipt);
    };
  });
  changed();
}

// ── Coins and best scores ────────────────────────────────────────────────

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const MAX_ROWS = 256;

/** A count from another device, or null when it is no such thing. */
export function readCoinCount(raw: unknown): CoinCount | null {
  const { rows, spared, best } = (raw ?? {}) as Record<string, unknown>;
  if (!rows || typeof rows !== 'object' || !isCount(spared) || !best || typeof best !== 'object') return null;
  const known = <T>(from: object, ok: (value: unknown) => value is T): Record<string, T> =>
    Object.fromEntries(Object.entries(from).filter(([key, value]) => key !== '__proto__' && ok(value)).slice(0, MAX_ROWS)) as Record<string, T>;
  return {
    rows: known(rows, (row): row is [number, number] => Array.isArray(row) && row.length === 2 && row.every(isCount)),
    spared, best: known(best, (n): n is number => typeof n === 'number' && Number.isFinite(n)),
  };
}

export function joinCoinCounts(a: CoinCount, b: CoinCount): CoinCount {
  const rows = { ...a.rows };
  for (const [id, [into, out]] of Object.entries(b.rows)) rows[id] = [Math.max(rows[id]?.[0] ?? 0, into), Math.max(rows[id]?.[1] ?? 0, out)];
  const best = { ...a.best };
  for (const [game, score] of Object.entries(b.best)) best[game] = Math.max(best[game] ?? score, score);
  return { rows, spared: Math.max(a.spared, b.spared), best };
}

/** All in, less all out: below zero once two devices apart played the same coins. */
const sumOf = ({ rows, spared }: CoinCount) => Object.values(rows).reduce((sum, [into, out]) => sum + into - out, spared);

function opened(stored: StoredPlayer | undefined, owner: string): StoredPlayer & CoinCount & { ownRow: string } {
  const ownRow = stored?.ownRow ?? crypto.randomUUID();
  return {
    owner, ownRow, coins: stored?.coins ?? 0, best: stored?.best ?? {}, spared: stored?.spared ?? 0,
    rows: stored?.rows ?? (stored?.coins ? { [ownRow]: [stored.coins, 0] } : {}),
  };
}

async function changePlayer(owner: string, change: (player: ReturnType<typeof opened>) => CoinCount | null): Promise<boolean> {
  let done = false;
  await write([PLAYERS], (at) => {
    const found = at(PLAYERS).get(owner);
    found.onsuccess = () => {
      const player = opened(found.result as StoredPlayer | undefined, owner);
      const next = change(player);
      if (!next) return;
      done = true;
      at(PLAYERS).put({ ...player, ...next, coins: Math.max(0, sumOf(next)) } satisfies StoredPlayer);
    };
  });
  if (done) changed();
  return done;
}

export async function getPlayer(owner: string): Promise<Player> {
  const { coins, best } = await read<StoredPlayer | undefined>(PLAYERS, (s) => s.get(owner)) ?? { coins: 0, best: {} };
  return { owner, coins, best };
}

/** Add coins, or take them with a number below zero. False, and nothing changes, when there are too few. */
export function changeCoins(owner: string, by: number): Promise<boolean> {
  return changePlayer(owner, (player) => {
    const held = sumOf(player);
    if (by < 0 && held + by < 0) return null;
    const [into, out] = player.rows[player.ownRow] ?? [0, 0];
    return {
      ...player,
      // Whoever pays for a coin can play it, whatever was played twice before.
      spared: player.spared + (by > 0 ? Math.max(0, -held) : 0),
      rows: { ...player.rows, [player.ownRow]: by > 0 ? [into + by, out] : [into, out - by] },
    };
  });
}

export async function saveBest(owner: string, game: string, score: number): Promise<void> {
  await changePlayer(owner, (player) => (score > (player.best[game] ?? 0) ? { ...player, best: { ...player.best, [game]: score } } : null));
}

/** This account's count, for its other devices; null when none is stored here. */
export async function coinCountOf(owner: string): Promise<CoinCount | null> {
  const stored = await read<StoredPlayer | undefined>(PLAYERS, (s) => s.get(owner));
  if (!stored) return null;
  // From before there were rows: give it one first, under a name that stays.
  if (!stored.ownRow) { await changePlayer(owner, (player) => player); return coinCountOf(owner); }
  const { rows, spared, best } = opened(stored, owner);
  return { rows, spared, best };
}

/** Join in the count of another of the account's devices. */
export async function takeCoinCount(owner: string, sent: CoinCount): Promise<void> {
  await changePlayer(owner, (player) => joinCoinCounts(player, sent));
}

// ── Sales and codes ──────────────────────────────────────────────────────

const saleId = (address: string, to: string) => `${address}|${to}`;

export const salesOf = (address: string): Promise<GameSale[]> => read(SALES, (s) => s.index('address').getAll(address));
export const getSale = (address: string, to: string): Promise<GameSale | undefined> => read(SALES, (s) => s.get(saleId(address, to)));

/** Write a sale down once; what is there already stands. */
export async function addSale(sale: Omit<GameSale, 'id'>): Promise<void> {
  const id = saleId(sale.address, sale.to);
  await write([SALES], (at) => {
    const found = at(SALES).get(id);
    found.onsuccess = () => { if (!found.result) at(SALES).put({ ...sale, id } satisfies GameSale); };
  });
  changed();
}

/** Prices quoted to this account, however long ago. */
export const offersTo = (address: string, to: string): Promise<GameOffer[]> => read(OFFERS, (s) => s.index('sale').getAll(saleId(address, to)));

/** Remember a price quoted to an account, and forget every one from before `oldest`. */
export async function addOffer(address: string, to: string, priceSwarm: number, now: number, oldest: number): Promise<void> {
  const sale = saleId(address, to);
  await write([OFFERS], (at) => {
    const old = at(OFFERS).index('at').openKeyCursor(IDBKeyRange.upperBound(oldest, true));
    old.onsuccess = () => {
      if (!old.result) return;
      at(OFFERS).delete(old.result.primaryKey);
      old.result.continue();
    };
    at(OFFERS).put({ id: `${sale}|${priceSwarm}`, sale, priceSwarm, at: now } satisfies GameOffer);
  });
}

export const codesOf = (address: string): Promise<CopyCode[]> => read(CODES, (s) => s.index('address').getAll(address));

export async function addCodes(codes: CopyCode[]): Promise<void> {
  await write([CODES], (at) => { for (const code of codes) at(CODES).add(code); });
  changed();
}

/** Use a code up for this account, in one step so that it works once. True as well when they used it before. */
export async function redeemCode(address: string, code: string, to: string, now: number): Promise<boolean> {
  let good = false;
  await write([CODES, SALES], (at) => {
    const found = at(CODES).get(code);
    found.onsuccess = () => {
      const row = found.result as CopyCode | undefined;
      if (row?.address !== address || (row.usedBy && row.usedBy !== to)) return;
      good = true;
      if (!row.usedBy) at(CODES).put({ ...row, usedBy: to, usedAt: now } satisfies CopyCode);
      const id = saleId(address, to);
      const sale = at(SALES).get(id);
      sale.onsuccess = () => { if (!sale.result) at(SALES).put({ id, address, to, how: 'code', ref: code, at: now } satisfies GameSale); };
    };
  });
  if (good) changed();
  return good;
}
