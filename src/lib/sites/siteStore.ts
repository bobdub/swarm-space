/**
 * siteStore — the sites this device knows and the copies it keeps.
 *
 * Each address has its newest signed record and, apart from that, the last
 * whole page this device holds. When a newer version is known but nobody
 * online has it, the older page can still be read. A record is checked here
 * before it is kept, whoever hands it over.
 *
 * Copies of the member's own sites, and of sites they opened or pinned, stay.
 * Copies held only to pass on share a budget, oldest out first. Nothing that is
 * blocked here (`siteBlocks`) is kept at all.
 */
import { assertMayAct } from '@/lib/agents/citizenship/mayAct';
import { getCurrentUser } from '@/lib/auth';
import { networkScoped } from '@/lib/blockchain/network';
import { isAccountRetired, onAccountRetired } from '@/lib/p2p/contentLifecycle';
import { stableText } from '@/lib/p2p/identityProof';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import {
  composeSiteDocument, normalizeSiteAddress, siteAddressProblem, siteBytes, siteContentProblem, sitePage,
  SITE_MAX_BYTES, type SiteContent, type SiteMedia,
} from './siteDocument';
import { draftMedia, listDrafts } from './siteDrafts';
import { dropUnusedMedia, hasMedia, hydrateMedia, mediaUrls, putMedia, readMedia } from './siteMedia';
import { siteViewAddress } from './siteSandbox';
import { addBlock, blockOn, removeBlock } from './siteBlocks';
import {
  cleanContent,
  contentText,
  hashBytes,
  parseSiteTarget,
  readContent,
  readHead,
  shownAuthorName,
  siteAddress,
  signedAtOf,
  signHead,
  supersedes,
  verifyHead,
  SITE_MAX_TEXT_BYTES,
  type SiteHead,
  type UnsignedHead,
} from './siteRecord';

/** A site whose page this device holds. */
export interface SwarmSite {
  /** `name~authorId`: the form to share, since a short name alone may belong to several people. */
  address: string;
  name: string;
  authorId: string;
  authorName: string;
  version: number;
  updatedAt: number;
  content: SiteContent;
  /** The author's signed record of this version. */
  head: SiteHead;
}

/** A site this device knows of, whether or not it holds the page. */
export type SiteListing = Omit<SwarmSite, 'content' | 'head'> & {
  title: string;
  /** The member asked this device to keep it and share it. */
  pinned?: true;
};

export type PublishFailure = 'taken' | 'signed-out' | 'invalid' | 'too-large' | 'failed';
export type PublishResult = { ok: true; site: SwarmSite } | { ok: false; reason: PublishFailure; message: string };
export type BlockResult = { ok: true } | { ok: false; message: string };
export type RemoveResult = { ok: true } | { ok: false; reason: 'signed-out' | 'not-yours' | 'failed'; message: string };

type MediaRef = Pick<SiteMedia, 'hash' | 'size'>;

interface Row {
  address: string;
  head: SiteHead;
  heldAt: number;
  /** The version the held page belongs to. */
  copy?: SiteHead;
  /** The files the held page uses. Only a site that is kept has them fetched. */
  media?: MediaRef[];
  /** When the member first opened it. */
  openedAt?: number;
  /** A pin from before pins belonged to an account. `takeOldPins` moves it to `pins`. */
  pinnedAt?: number;
  /** A page let go of to save room: not fetched again until somebody opens it. */
  dropped?: string;
}

/** Told to other tabs in place of an address, which always has a `~`. */
const BLOCKS = 'blocks';
const PINS = 'pins';
/** An account's pins: address to when it was pinned. All of them are one record among the pages, under `PINS`. */
type Pins = Record<string, number>;
const DB_NAME = networkScoped('swarm-sites');
const ROWS = 'rows';
const PAGES = 'pages';
export const MAX_SITES_PER_AUTHOR = 20;
/** Counts removed sites too: their records stay, so an old copy can't bring them back. */
const MAX_NAMES_PER_AUTHOR = 100;
/** Live and removed sites are counted apart, so that new ones never push out the record of a removal. */
export const storeLimits = { live: 2000, removed: 4000, passingBytes: 40 * 1024 * 1024 };

/** Browsers refuse an address over 2 MB, and the desktop app opens a page as one. */
export const SITE_VIEW_MAX = 2_000_000;

const rows = new Map<string, Row>();
/** Held pages that an earlier release kept without their extra pages and files: to be fetched again. */
const cut = new Set<string>();
/**
 * Pins by account; '' for guests. A pinned site is kept, brought up to date and
 * shared until it is unpinned. It may be one this device has yet to hear of.
 */
let pins: Record<string, Pins> = {};
let pinnedByAnyone = new Set<string>();
const listeners = new Set<() => void>();
let hydration: Promise<void> | null = null;
let watchingRetired: (() => void) | null = null;
let gossip: ((head: SiteHead) => void) | null = null;
let askPeers: (() => void) | null = null;
let tabs: BroadcastChannel | null = null;
let queue: Promise<unknown> = Promise.resolve();

// ── Storage ──────────────────────────────────────────────────────────────

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(ROWS, { keyPath: 'address' });
      req.result.createObjectStore(PAGES);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function read<T>(store: string, ask: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = ask(db.transaction(store, 'readonly').objectStore(store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}

async function write(change: (rowStore: IDBObjectStore, pages: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([ROWS, PAGES], 'readwrite');
      change(tx.objectStore(ROWS), tx.objectStore(PAGES));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

/** One change at a time, so each one sees what the last one left. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(hydrateSites).then(job);
  queue = run.catch(() => undefined);
  return run;
}

function changed(address: string): void {
  try { tabs?.postMessage(address); } catch { /* channel closed */ }
  notify();
}

function notify(): void {
  for (const fn of listeners) { try { fn(); } catch { /* one screen's trouble is its own */ } }
}

export function hydrateSites(): Promise<void> {
  hydration ??= (async () => {
    // Listening first, then checking: an account may close before, during or after this.
    watchingRetired ??= onAccountRetired((authorId) => { void forgetAuthor(authorId).catch(() => { /* store busy */ }); });
    for (const row of await read<Row[]>(ROWS, (s) => s.getAll())) rows.set(row.address, row);
    await readPins();
    await takeOldPins();
    for (const authorId of new Set([...rows.values()].map((row) => row.head.authorId))) {
      if (await isAccountRetired(authorId)) await dropAuthor(authorId);
    }
    // Blocked while another tab could not finish letting go of it.
    await dropBlocked();
    await hydrateMedia();
    sweepMedia();
    if (typeof BroadcastChannel !== 'undefined') {
      tabs = new BroadcastChannel(DB_NAME);
      tabs.onmessage = (event: MessageEvent<string>) => { void reload(event.data).catch(() => { /* read again next time */ }); };
    }
  })().catch((err) => { hydration = null; throw err; });
  return hydration;
}

/** Another tab changed this site, or the list of blocks. Its tab may have no peers of its own, so this one asks for it. */
async function reload(address: string): Promise<void> {
  if (address === BLOCKS) {
    // A save under way here may have put back what the other tab let go of.
    await inTurn(dropBlocked);
    askPeers?.();
    notify();
    return;
  }
  // Only the tab that is connected can fetch what was just opened or pinned in another.
  if (address === PINS) {
    // In turn, so that a page isn't let go of here just as it is pinned there.
    const before = await inTurn(async () => { const held = pinnedByAnyone; await readPins(); return held; });
    notify();
    if ([...pinnedByAnyone].some((pinned) => !before.has(pinned) && (!rows.has(pinned) || lacksAnything(pinned)))) askPeers?.();
    return;
  }
  const row = await read<Row | undefined>(ROWS, (s) => s.get(address));
  const before = rows.get(address);
  const wanted = !!row && isKept(row) && !(before && isKept(before) && before.dropped === row.dropped);
  if (row) rows.set(address, row);
  else rows.delete(address);
  await hydrateMedia();
  notify();
  if (wanted && lacksAnything(address)) askPeers?.();
}

async function drop(address: string): Promise<void> {
  await write((rowStore, pages) => { rowStore.delete(address); pages.delete(address); });
  const hadMedia = !!rows.get(address)?.media;
  rows.delete(address);
  changed(address);
  if (hadMedia) sweepMedia();
}

/** Deletes files that no site or draft here uses any more, once the change under way is done. */
function sweepMedia(): void {
  queue = queue.then(async () => {
    const used = await draftMedia();
    for (const { media } of rows.values()) for (const { hash } of media ?? []) used.add(hash);
    await dropUnusedMedia(used);
  }).catch((err) => console.warn('[sites] unused files were left in place', err));
}

/** An account that was closed takes its sites with it. */
const forgetAuthor = (authorId: string): Promise<void> => inTurn(() => dropAuthor(authorId));

async function dropAuthor(authorId: string): Promise<void> {
  for (const row of [...rows.values()]) if (row.head.authorId === authorId) await drop(row.address);
}

async function dropBlocked(): Promise<void> {
  for (const row of [...rows.values()]) if (blockOn(row.head)) await drop(row.address);
}

// ── Reading ──────────────────────────────────────────────────────────────

const myId = (): string | undefined => getCurrentUser()?.id;

/** Whose pins count now: the member's, or '' for guests and signed-out visitors. */
function pinner(): string {
  const user = getCurrentUser();
  return user && !isGuestUser(user) ? user.id : '';
}

function myPins(): Pins {
  const me = pinner();
  const held = pins[me];
  if (held || !me) return held ?? {};
  // Pinned before this, or as a guest: they go to the one who signs in, once.
  const { '': loose, ...rest } = pins;
  if (!loose) return {};
  setPins({ ...rest, [me]: loose });
  void write((_rows, pages) => { pages.put(pins, PINS); }).catch((err) => console.warn('[sites] pins were not moved', err));
  return loose;
}

function setPins(next: Record<string, Pins>): void {
  pins = next;
  pinnedByAnyone = new Set(Object.values(next).flatMap((held) => Object.keys(held)));
}

const readPins = async (): Promise<void> => setPins((await read<Record<string, Pins> | undefined>(PAGES, (s) => s.get(PINS))) ?? {});

/** Another tab may have pinned something meanwhile, so this looks before it writes. */
async function savePins(owner: string, change: (held: Pins) => Pins): Promise<void> {
  await readPins();
  if (owner === pinner()) myPins();
  const next = { ...pins, [owner]: change(pins[owner] ?? {}) };
  await write((_rows, pages) => { pages.put(next, PINS); });
  setPins(next);
  changed(PINS);
}

const without = (held: Pins, address: string): Pins => { const { [address]: _gone, ...rest } = held; return rest; };

/** Pins used to sit on the sites, for whoever used the browser. */
async function takeOldPins(): Promise<void> {
  const old = [...rows.values()].filter((row) => row.pinnedAt !== undefined);
  if (old.length === 0) return;
  const loose: Pins = { ...pins[''] };
  for (const { address, pinnedAt } of old) loose[address] = pinnedAt!;
  const next = old.map(({ pinnedAt: _moved, ...row }): Row => row);
  await write((rowStore, pages) => { for (const row of next) rowStore.put(row); pages.put({ ...pins, '': loose }, PINS); });
  for (const row of next) rows.set(row.address, row);
  setPins({ ...pins, '': loose });
}

const isKept = (row: Row): boolean => row.openedAt !== undefined || pinnedByAnyone.has(row.address) || row.head.authorId === myId();

const listing = ({ address, head }: Row): SiteListing => ({
  address,
  name: head.name,
  authorId: head.authorId,
  authorName: head.authorName,
  title: head.title,
  version: head.version,
  updatedAt: signedAtOf(head),
  ...(isPinned(address) && { pinned: true as const }),
});

/** Every live site known under a typed address: one at most for a full address, any number for a short name. */
export async function findSites(input: string): Promise<SiteListing[]> {
  const target = parseSiteTarget(input);
  if (!target) return [];
  await hydrateSites();
  return [...rows.values()]
    .filter(({ head }) => !head.removed && head.name === target.name && (!target.authorId || head.authorId === target.authorId))
    .map(listing);
}

/** The one of these the member has settled on by opening it before, if there is just one. */
export function openedBefore(sites: SiteListing[]): SiteListing | undefined {
  const opened = sites.filter(({ address }) => rows.get(address)?.openedAt !== undefined);
  return opened.length === 1 ? opened[0] : undefined;
}

/** The hash of the page held here for a site, or undefined when there is none. */
export const heldPage = (address: string): string | undefined => rows.get(address)?.copy?.hash;

/** Every live site this device knows of, by anybody, whether or not the page is here. Newest first. */
export async function listKnownSites(): Promise<SiteListing[]> {
  await hydrateSites();
  return [...rows.values()].filter((row) => !row.head.removed).map(listing).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function siteFrom(row: Row | undefined): Promise<SwarmSite | null> {
  if (!row?.copy || row.head.removed) return null;
  // The page and its record are one write, so read them as one: a newer page may land in between.
  const page = await read<{ hash: string; content: SiteContent } | undefined>(PAGES, (s) => s.get(row.address));
  const head = [row.copy, rows.get(row.address)?.copy].find((h) => h && h.hash === page?.hash);
  if (!page || !head) return null;
  if (head.hash === rows.get(row.address)?.copy?.hash && encode(page.content).length !== head.size) cut.add(row.address);
  const { address, name, authorId, authorName, version, updatedAt } = listing({ ...row, head });
  return { address, name, authorId, authorName, version, updatedAt, content: page.content, head };
}

/**
 * The page held on this device, without asking anybody. A short name gives the
 * member's own site first, then the only one known; use `loadSite` to visit.
 */
export async function getSite(input: string): Promise<SwarmSite | null> {
  const found = await findSites(input);
  const pick = found.find((site) => site.authorId === myId()) ?? (found.length === 1 ? found[0] : undefined);
  return pick ? siteFrom(rows.get(pick.address)) : null;
}

export async function listMySites(): Promise<SwarmSite[]> {
  await hydrateSites();
  const me = myId();
  const mine = me ? [...rows.values()].filter((row) => row.head.authorId === me) : [];
  const sites = await Promise.all(mine.map(siteFrom));
  return sites.filter((site): site is SwarmSite => site !== null).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Every live site this account pinned, whether or not its page has arrived. Last pinned first. */
export async function listPinned(): Promise<SiteListing[]> {
  await hydrateSites();
  const mine = myPins();
  return [...rows.values()]
    .filter((row) => row.address in mine && !row.head.removed)
    .sort((a, b) => mine[b.address] - mine[a.address])
    .map(listing);
}

export const isPinned = (address: string): boolean => address in myPins();

/** Sites by others that the member has opened, whose pages stay on this device. Newest first. */
export async function listSites(): Promise<SwarmSite[]> {
  await hydrateSites();
  const me = myId();
  const visited = [...rows.values()].filter((row) => row.openedAt !== undefined && row.head.authorId !== me);
  const sites = await Promise.all(visited.map(siteFrom));
  return sites.filter((site): site is SwarmSite => site !== null).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function subscribeSites(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The member opens this site: its page is kept from now on, so say so before fetching it. */
export function markOpened(address: string): Promise<void> {
  return inTurn(async () => {
    const row = rows.get(address);
    if (row && row.openedAt === undefined) await saveRow({ ...row, openedAt: networkNow() });
  });
}

// ── Pinning and blocking ─────────────────────────────────────────────────

/** Keep this site here, follow its new versions and give it to whoever asks. False when it isn't known here. */
export async function pinSite(address: string): Promise<boolean> {
  const pinned = await inTurn(async () => {
    const row = rows.get(address);
    if (!row || row.head.removed) return false;
    if (isPinned(address)) return true;
    await savePins(pinner(), (held) => ({ ...held, [address]: networkNow() }));
    if (row.dropped) await saveRow({ ...row, dropped: undefined });
    return true;
  });
  if (pinned && lacksAnything(address)) askPeers?.();
  return pinned;
}

export function unpinSite(address: string): Promise<void> {
  return inTurn(async () => {
    if (!isPinned(address)) return;
    await savePins(pinner(), (held) => without(held, address));
    await trimPassing();
  });
}

/** This account's pins by address; null when none were ever stored here. */
export function pinsOf(owner: string): Promise<Pins | null> {
  return inTurn(async () => {
    if (owner === pinner()) myPins();
    return pins[owner] ?? null;
  });
}

/**
 * Pin or unpin as another of the account's devices did. A site that isn't
 * known here yet is kept from the moment a peer brings it.
 */
export async function takePin(owner: string, address: string, at: number | null): Promise<void> {
  await inTurn(async () => {
    await savePins(owner, (held) => (at === null ? without(held, address) : { ...held, [address]: at }));
    const row = rows.get(address);
    if (at === null) await trimPassing();
    else if (row?.dropped) await saveRow({ ...row, dropped: undefined });
  });
  if (at !== null && (!rows.has(address) || lacksAnything(address))) askPeers?.();
}

/**
 * Let go of a site, or of everything by its author, and take nothing of it from
 * peers again. The block is written first: whatever arrives meanwhile is refused.
 */
async function block(kind: 'site' | 'author', site: { name: string; authorId: string }, label: string): Promise<BlockResult> {
  if (site.authorId === myId()) return { ok: false, message: 'You can’t block your own sites.' };
  try {
    addBlock({ kind, id: kind === 'site' ? siteAddress(site) : site.authorId, label, at: Date.now() });
    await inTurn(dropBlocked);
    changed(BLOCKS);
    return { ok: true };
  } catch (err) {
    console.warn('[sites] block failed', err);
    return { ok: false, message: 'The block could not be saved on this device.' };
  }
}

export const blockSite = (site: { name: string; authorId: string }, label: string) => block('site', site, label);
export const blockAuthor = (site: { name: string; authorId: string }, label: string) => block('author', site, label);

/** Lift a block by its id. What it kept out comes back from peers that have it. */
export function unblock(id: string): BlockResult {
  try { removeBlock(id); } catch (err) {
    console.warn('[sites] unblock failed', err);
    return { ok: false, message: 'The change could not be saved on this device.' };
  }
  changed(BLOCKS);
  askPeers?.();
  return { ok: true };
}

// ── Publishing ───────────────────────────────────────────────────────────

const fail = <R extends string>(reason: R, message: string) => ({ ok: false as const, reason, message });

const author = () => {
  const user = getCurrentUser();
  return user && !isGuestUser(user) ? user : null;
};

const LOCKED = 'Unlock your wallet first: your key signs every version of your site.';

/** Always later than the version it replaces, whatever this clock says. */
const nextSignedAt = (held: SiteHead | undefined): number => Math.max(networkNow(), held ? signedAtOf(held) + 1 : 0);

/** Sign and keep a new version of the member's site, and tell connected peers. */
export async function publishSite({ address, content }: { address: string; content: SiteContent }): Promise<PublishResult> {
  const user = author();
  if (!user) return fail('signed-out', 'Sign in with an account to publish a site.');
  const typed = normalizeSiteAddress(address);
  const target = parseSiteTarget(typed);
  if (!target || target.page) return fail('invalid', siteAddressProblem(typed) ?? 'That address can’t be used.');
  if (target.authorId && target.authorId !== user.id) return fail('taken', 'That site belongs to someone else.');
  try { await assertMayAct(); } catch (error) { return fail('signed-out', (error as Error).message); }
  const page = cleanContent(content);
  const problem = siteContentProblem(page);
  if (problem) return fail(siteBytes(page) > SITE_MAX_BYTES ? 'too-large' : 'invalid', problem);
  const bytes = encode(page);
  if (bytes.length > SITE_MAX_TEXT_BYTES) return fail('too-large', 'Your page is too large to send.');

  try {
    const heavy = await filesProblem(page);
    if (heavy) return fail('invalid', heavy);
    return await inTurn(async () => {
      const full = siteAddress({ name: target.name, authorId: user.id });
      const row = rows.get(full);
      if (!row || row.head.removed) {
        const known = [...rows.values()].filter(({ head }) => !head.removed);
        if (known.some(({ head }) => head.name === target.name)) return fail('taken', 'Someone else already uses that address. Choose another.');
        if (known.filter(({ head }) => head.authorId === user.id).length >= MAX_SITES_PER_AUTHOR) {
          return fail('invalid', `You can have ${MAX_SITES_PER_AUTHOR} sites. Remove one first.`);
        }
        if (!row && namesOf(user.id) >= MAX_NAMES_PER_AUTHOR) return fail('invalid', 'You have used too many addresses. Reuse one of your old ones.');
      }
      const head: UnsignedHead = {
        v: 1,
        name: target.name,
        authorId: user.id,
        authorName: shownAuthorName(user.displayName || user.username),
        title: page.title,
        version: (row?.head.version ?? 0) + 1,
        hash: await hashBytes(bytes),
        size: bytes.length,
      };
      const signed = await signHead(head, nextSignedAt(row?.head));
      if (!signed) return fail('signed-out', LOCKED);
      const next: Row = { ...row, address: full, head: signed, copy: signed, heldAt: networkNow(), dropped: undefined };
      await saveRow(next, page);
      // Blocked here before its author signed in on this device: their own site would go with the next start.
      if (blockOn(signed)) for (const id of [user.id, full]) removeBlock(id);
      gossip?.(signed);
      const { title: _title, ...shown } = listing(next);
      return { ok: true as const, site: { ...shown, content: page, head: signed } };
    });
  } catch (err) {
    console.warn('[sites] publish failed', err);
    return fail('failed', 'Your site could not be saved on this device.');
  }
}

const encode = (content: SiteContent) => new TextEncoder().encode(contentText(content));

/** Why the files can't go out with these pages, or null when they can. */
async function filesProblem(content: SiteContent): Promise<string | null> {
  if (!content.media) return null;
  const urls = await mediaUrls(content.media);
  const missing = content.media.find(({ name }) => !urls.has(name));
  if (missing) return `${missing.name} isn’t on this device. Wait until it comes in from a peer, or remove it and add it again.`;
  for (const path of ['', ...(content.pages ?? []).map((page) => page.path)]) {
    const page = sitePage(content, path)!;
    if (siteViewAddress(composeSiteDocument(page, urls)).length > SITE_VIEW_MAX) {
      return `“${page.title}” shows too many files for one page, which can hold about 1 MB of them. Spread them over more pages.`;
    }
  }
  return null;
}

/** Take the member's site down. The signed record of that stays, so an old copy can't bring it back. */
export async function removeSite(address: string): Promise<RemoveResult> {
  const user = author();
  if (!user) return fail('signed-out', 'Sign in with your account first.');
  const target = parseSiteTarget(address);
  if (!target || (target.authorId && target.authorId !== user.id)) return fail('not-yours', 'That site isn’t yours.');
  try {
    return await inTurn(async () => {
      const row = rows.get(siteAddress({ name: target.name, authorId: user.id }));
      if (!row) return fail('not-yours', 'That site isn’t yours.');
      if (row.head.removed) return { ok: true as const };
      const { proof: _proof, ...last } = row.head;
      const head = await signHead({ ...last, version: last.version + 1, title: '', hash: '', size: 0, removed: true }, nextSignedAt(row.head));
      if (!head) return fail('signed-out', LOCKED);
      await saveRemoved(row.address, head);
      gossip?.(head);
      return { ok: true as const };
    });
  } catch (err) {
    console.warn('[sites] remove failed', err);
    return fail('failed', 'Your site could not be removed.');
  }
}

async function saveRow(next: Row, content?: SiteContent): Promise<void> {
  const row = content ? { ...next, media: content.media?.map(({ hash, size }) => ({ hash, size })) } : next;
  const old = rows.get(row.address)?.media;
  await write((rowStore, pages) => {
    rowStore.put(row);
    if (content && row.copy) pages.put({ hash: row.copy.hash, content }, row.address);
  });
  rows.set(row.address, row);
  if (content) cut.delete(row.address);
  changed(row.address);
  if (content && old) sweepMedia();
}

async function saveRemoved(address: string, head: SiteHead): Promise<void> {
  // A pin outlives the removal, in case the author puts the site back up.
  const row: Row = { address, head, heldAt: networkNow() };
  const hadMedia = !!rows.get(address)?.media;
  await write((rowStore, pages) => { rowStore.put(row); pages.delete(address); });
  rows.set(address, row);
  changed(address);
  if (hadMedia) sweepMedia();
}

const namesOf = (authorId: string, live = false): number =>
  [...rows.values()].filter(({ head }) => head.authorId === authorId && !(live && head.removed)).length;

// ── For the sync layer ───────────────────────────────────────────────────

/** `tell` hears of every version published or removed here; `ask` is called when peers may have something this device now wants. */
export function attachSiteGossip(tell: (head: SiteHead) => void, ask: () => void): void {
  gossip = tell;
  askPeers = ask;
}

/** Settle a record a peer sent: `new` when it replaced what was here, `held` when it was here already. */
export async function acceptHead(raw: unknown): Promise<{ head: SiteHead; result: 'new' | 'held' } | null> {
  const head = readHead(raw);
  if (!head || blockOn(head)) return null;
  const address = siteAddress(head);
  await hydrateSites();
  const same = (held: SiteHead | undefined) => !!held && stableText(held) === stableText(head);
  if (same(rows.get(address)?.head)) return { head, result: 'held' };
  if (!supersedes(head, rows.get(address)?.head)) return null;
  if (!(await verifyHead(head, networkNow())) || (await isAccountRetired(head.authorId))) return null;
  return inTurn(async () => {
    if (blockOn(head)) return null;
    const row = rows.get(address);
    if (same(row?.head)) return { head, result: 'held' as const };
    if (!supersedes(head, row?.head)) return null;
    if (!row && !withinShare(head)) return null;
    if (row?.head.removed && !head.removed && head.authorId !== myId() && namesOf(head.authorId, true) >= MAX_SITES_PER_AUTHOR) return null;
    if (head.removed) await saveRemoved(address, head);
    // The page held so far stays readable until the new one is here.
    else await saveRow({ ...row, address, head, heldAt: networkNow(), copy: row?.copy?.hash === head.hash ? head : row?.copy });
    await trimRecords();
    return rows.has(address) ? { head, result: 'new' as const } : null;
  });
}

/** Whether an author not signed in here may have one more address on this device. */
function withinShare(head: SiteHead): boolean {
  if (head.authorId === myId() || pinnedByAnyone.has(siteAddress(head))) return true;
  if (namesOf(head.authorId) >= MAX_NAMES_PER_AUTHOR) return false;
  return !!head.removed || namesOf(head.authorId, true) < MAX_SITES_PER_AUTHOR;
}

/** Past its limit, each kind of record loses the oldest that nobody here made, opened or pinned. */
async function trimRecords(): Promise<void> {
  for (const kind of ['live', 'removed'] as const) {
    const limit = storeLimits[kind];
    const same = [...rows.values()].filter(({ head }) => (kind === 'removed') === !!head.removed);
    if (same.length <= limit) continue;
    const spare = same.filter((row) => !isKept(row)).sort((x, y) => x.heldAt - y.heldAt);
    for (const row of spare.slice(0, same.length - limit)) await drop(row.address);
  }
}

/** Keep a page a peer sent for the newest version known here. False when it isn't that page. */
export async function acceptPage(address: string, bytes: Uint8Array): Promise<boolean> {
  await hydrateSites();
  const head = rows.get(address)?.head;
  const content = head && !head.removed ? await readContent(head, bytes) : null;
  if (!head || !content) return false;
  return inTurn(async () => {
    const row = rows.get(address);
    if (!row || row.head.hash !== head.hash) return false;
    // Fetched again after it was let go of, a page counts as new, or it would be the first to go once more.
    await saveRow({ ...row, copy: row.head, heldAt: row.dropped ? networkNow() : row.heldAt, dropped: undefined }, content);
    await trimPassing();
    return true;
  });
}

/** Lets go of the oldest pages that nobody here opened or pinned once they pass their budget. */
async function trimPassing(): Promise<void> {
  const passing = [...rows.values()].filter((row) => row.copy && !isKept(row)).sort((a, b) => a.heldAt - b.heldAt);
  const weight = ({ copy, media = [] }: Row) => (copy?.size ?? 0) + media.reduce((sum, { hash, size }) => sum + (hasMedia(hash) ? size : 0), 0);
  let total = passing.reduce((sum, row) => sum + weight(row), 0);
  for (const row of passing) {
    if (total <= storeLimits.passingBytes) return;
    total -= weight(row);
    const next: Row = { ...row, copy: undefined, media: undefined, dropped: row.head.hash };
    await write((rowStore, pages) => { rowStore.put(next); pages.delete(row.address); });
    rows.set(row.address, next);
    changed(row.address);
    if (row.media) sweepMedia();
  }
}

/** The newest record known for an address, removed or not. */
export const headOf = (address: string): SiteHead | undefined => rows.get(address)?.head;

/** Every record, removed ones too, in address order. */
export async function allHeads(): Promise<SiteHead[]> {
  await hydrateSites();
  return [...rows.keys()].sort().map((address) => rows.get(address)!.head);
}

/** True while the newest version's page is not on this device. */
export function lacksPage(address: string): boolean {
  const row = rows.get(address);
  return !!row && !row.head.removed && (row.copy?.hash !== row.head.hash || cut.has(address));
}

/** Addresses whose newest page is worth fetching without being asked. A pin asks, even one from a tab that had yet to hear the page was let go of. */
export async function wantedPages(): Promise<string[]> {
  await hydrateSites();
  return [...rows.values()]
    .filter((row) => lacksPage(row.address) && (row.dropped !== row.head.hash || pinnedByAnyone.has(row.address)))
    .map((row) => row.address);
}

/** Every site whose newest page is not here, those let go of included, with the size of that page. */
export async function missingPages(): Promise<{ address: string; size: number }[]> {
  await hydrateSites();
  return [...rows.values()].filter((row) => lacksPage(row.address)).map(({ address, head }) => ({ address, size: head.size }));
}

/** The files a site that is kept here still lacks. */
export function lackedMedia(address: string): MediaRef[] {
  const row = rows.get(address);
  return row && isKept(row) ? (row.media ?? []).filter(({ hash }) => !hasMedia(hash)) : [];
}

const lacksAnything = (address: string): boolean => lacksPage(address) || lackedMedia(address).length > 0;

/** Sites with files worth fetching without being asked. */
export async function wantedMedia(): Promise<string[]> {
  await hydrateSites();
  return [...rows.keys()].filter((address) => lackedMedia(address).length);
}

/** Keep a file a peer sent for a site. False when it isn't one that site lacks. */
export async function acceptMedia(address: string, hash: string, bytes: Uint8Array): Promise<boolean> {
  if (!lackedMedia(address).some((file) => file.hash === hash && file.size === bytes.length) || (await hashBytes(bytes)) !== hash) return false;
  return inTurn(async () => {
    if (!rows.get(address)?.media?.some((file) => file.hash === hash)) return false;
    await putMedia(bytes);
    changed(address);
    return true;
  });
}

/** The files the member's drafts name that are not on this device. */
export async function filesDraftsLack(owner: string): Promise<MediaRef[]> {
  const named = (await listDrafts(owner)).flatMap((draft) => draft.content.media ?? []);
  if (named.every(({ hash }) => hasMedia(hash))) return [];
  await hydrateMedia();
  return [...new Map(named.filter(({ hash }) => !hasMedia(hash)).map(({ hash, size }) => [hash, { hash, size }])).values()];
}

/** Keep a file another of the member's devices sent for a draft. False when no draft here lacks it. */
export async function acceptDraftFile(owner: string, hash: string, bytes: Uint8Array): Promise<boolean> {
  if ((await hashBytes(bytes)) !== hash) return false;
  return inTurn(async () => {
    if (!(await filesDraftsLack(owner)).some((file) => file.hash === hash && file.size === bytes.length)) return false;
    await putMedia(bytes);
    // No site's address: every tab looks again at the files it holds.
    changed('');
    return true;
  });
}

/** A file one of the member's drafts uses, for another of their devices. */
export async function draftFile(owner: string, hash: string): Promise<Uint8Array | null> {
  const used = (await listDrafts(owner)).some(({ content }) => content.media?.some((file) => file.hash === hash));
  return used ? readMedia(hash) : null;
}

/** The page held for `hash`, or a file of it, as it travels, or null. */
export async function pageBytes(address: string, hash: string): Promise<Uint8Array | null> {
  await hydrateSites();
  const row = rows.get(address);
  if (row?.media?.some((file) => file.hash === hash)) return readMedia(hash);
  if (row?.copy?.hash !== hash) return null;
  const site = await siteFrom(row);
  if (site?.head.hash !== hash) return null;
  const bytes = encode(site.content);
  return bytes.length === site.head.size ? bytes : null;
}
