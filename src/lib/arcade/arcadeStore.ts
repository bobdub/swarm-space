/**
 * What this device keeps for the arcade, in a database of its own:
 *
 * - `games`: the full copies of the games its member sells or gives away,
 * - `copies`: games to play here, free ones and ones the member has bought,
 * - `receipts`: the listings of games the member paid for here, for when a game leaves the arcade before its copy came,
 * - `sales`: who has a copy of a game sold from here coming,
 * - `offers`: the prices this device quoted to an account, which it keeps to for a while,
 * - `players`: the coins and best scores each account has here,
 * - `codes`: copy codes the member handed out for sales made elsewhere.
 *
 * Nothing here goes to a peer except through `arcadeHost.ts`.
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
export interface Receipt { id: string; owner: string; game: ArcadeGame & { copy: CopyInfo }; at: number }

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

/** What an account has at the house's machines. Coins stay on the device they were bought on. */
export interface Player { owner: string; coins: number; best: Record<string, number> }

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

export async function saveReceipt(owner: string, game: Receipt['game']): Promise<void> {
  await write([RECEIPTS], (at) => { at(RECEIPTS).put({ id: copyId(game.address, owner), owner, game, at: Date.now() } satisfies Receipt); });
  changed();
}

export async function dropReceipt(address: string, owner: string): Promise<void> {
  await write([RECEIPTS], (at) => { at(RECEIPTS).delete(copyId(address, owner)); });
  changed();
}

export const listReceipts = async (owner: string): Promise<Receipt[]> =>
  (await read<Receipt[]>(RECEIPTS, (s) => s.getAll())).filter((r) => r.owner === owner);

// ── Coins and best scores ────────────────────────────────────────────────

export const getPlayer = async (owner: string): Promise<Player> =>
  await read<Player | undefined>(PLAYERS, (s) => s.get(owner)) ?? { owner, coins: 0, best: {} };

/** Add coins, or take them with a number below zero. False, and nothing changes, when there are too few. */
export async function changeCoins(owner: string, by: number): Promise<boolean> {
  let done = false;
  await write([PLAYERS], (at) => {
    const found = at(PLAYERS).get(owner);
    found.onsuccess = () => {
      const player = found.result as Player | undefined ?? { owner, coins: 0, best: {} };
      if (player.coins + by < 0) return;
      done = true;
      at(PLAYERS).put({ ...player, coins: player.coins + by } satisfies Player);
    };
  });
  if (done) changed();
  return done;
}

export async function saveBest(owner: string, game: string, score: number): Promise<void> {
  await write([PLAYERS], (at) => {
    const found = at(PLAYERS).get(owner);
    found.onsuccess = () => {
      const player = found.result as Player | undefined ?? { owner, coins: 0, best: {} };
      if (score > (player.best[game] ?? 0)) at(PLAYERS).put({ ...player, best: { ...player.best, [game]: score } } satisfies Player);
    };
  });
  changed();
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
