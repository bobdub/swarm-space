/**
 * siteSync — carries signed sites between peers over the mesh, and loads one
 * for the browser.
 *
 * Records are small and go to everybody: live when a site changes, and on
 * every new connection, where each side says what it holds and is sent
 * whatever it lacks. Pages follow on request, from any peer that holds them,
 * so an author need not be online. A record is passed on once its page has
 * been fetched, so whoever hears of a site can usually get it from the teller.
 *
 * Every message fits the relay's size limit, so peers with no direct link are
 * served too.
 */
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';
import { networkScoped } from '@/lib/blockchain/network';
import {
  acceptHead,
  acceptMedia,
  acceptPage,
  allHeads,
  attachSiteGossip,
  findSites,
  getSite,
  headOf,
  lackedMedia,
  heldPage,
  lacksPage,
  markOpened,
  openedBefore,
  pageBytes,
  storeLimits,
  subscribeSites,
  wantedMedia,
  wantedPages,
  type SiteListing,
  type SwarmSite,
} from './siteStore';
import { sharesFiles, waitToShare } from '@/lib/p2p/backgroundSharing';
import { blockOn, type SiteBlock } from './siteBlocks';
import { parseSiteTarget, siteAddress, signedAtOf, type SiteHead } from './siteRecord';

export const SITES_CHANNEL = networkScoped('sites');

/** A page part before base64, which must stay under the relay's 48 KB a message. */
const PART_BYTES = 24 * 1024;
/** A message of records is closed once it holds about this many characters. */
const HEADS_CHARS = 30_000;
const MAX_HEADS_PER_MESSAGE = 200;
const HAVE_PER_MESSAGE = 400;
/** Pages come and go in bursts; peers are told once it settles. */
const TELL_PAGES_MS = 500;
const TELL_TABS_MS = 200;
const PART_WAIT_MS = 10_000;
const FIND_WAIT_MS = 4_000;
/** How long a visit waits for a newer page before showing the one held here. */
const REFRESH_WAIT_MS = 6_000;
/** How long a visit waits for a site's files. Later ones still arrive behind it. */
const MEDIA_WAIT_MS = 8_000;
/** How often pages still missing are asked for again, from peers that didn't have them before. */
export const RETRY_MS = 10 * 60_000;

/** The mark tells apart two versions signed in the same millisecond, on two devices of one author. */
type Held = [address: string, signedAt: number, mark: string];
/** An address, and the start of the hash of the page held for it. */
type Page = [address: string, page: string];
const PAGE_MARK = 12;
const ADDRESS_MAX = 100;
const markOf = (head: SiteHead) => head.proof.signature.slice(0, 8);

type SiteMessage =
  /** The addresses held from just after `after` up to `upTo` (null: to the end), each with its version's time and signature mark. */
  | { kind: 'have'; after: string; upTo: string | null; held: Held[] }
  | { kind: 'heads'; heads: SiteHead[]; id?: string }
  | { kind: 'find'; id: string; query: string }
  | { kind: 'get'; id: string; address: string; hash: string; offset: number }
  | { kind: 'part'; id: string; data: string }
  | { kind: 'none'; id: string }
  /** The sites whose newest known page is with the sender: `fresh` starts the list again, later ones say what changed. */
  | { kind: 'pages'; fresh?: boolean; has: Page[]; gone: string[] };

export interface SiteMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  /** Everyone reachable now, over a direct link or the relay. */
  getPeerIds: () => string[];
  onPeersChange: (handler: () => void) => () => void;
}

/** What a visit to an address comes to. */
export type LoadResult =
  /** `offline` is true when this may not be the newest version: nobody online could confirm or send it. */
  | { status: 'ok'; site: SwarmSite; offline: boolean }
  /** Several authors use this short name and none was opened before: let the reader pick. */
  | { status: 'choose'; sites: SiteListing[] }
  /** Its author took it down. */
  | { status: 'removed' }
  /** The reader blocked it, or everything by its author. */
  | { status: 'blocked'; by: SiteBlock['kind'] }
  /** Nobody online holds it, and neither does this device. */
  | { status: 'missing' }
  | { status: 'invalid' };

let mesh: SiteMesh | null = null;
const waiting = new Map<string, { peerId: string; answer: (msg: SiteMessage | null) => void }>();
/** By peer and address, the page a peer could not give, until it mentions the site again or reconnects. */
const without = new Map<string, Map<string, string>>();
const fetching = new Map<string, Promise<string | null>>();
const fetchingMedia = new Map<string, Promise<void>>();
/** By peer, the pages it says it holds. A claim, good for showing how widely a site is kept and nothing more. */
const holding = new Map<string, Map<string, string>>();
const spreadListeners = new Set<() => void>();
let pumping: Promise<void> | null = null;
let pumpAgain = false;

function send(peerId: string, msg: SiteMessage): void {
  void mesh?.send(SITES_CHANNEL, peerId, msg).catch(() => { /* peer gone */ });
}

/** Ask one peer and wait for its answer: null when it has none, or is gone. */
function ask(peerId: string, msg: SiteMessage & { id: string }, waitMs: number): Promise<SiteMessage | null> {
  return new Promise((resolve) => {
    const answer = (got: SiteMessage | null) => {
      clearTimeout(timer);
      waiting.delete(msg.id);
      resolve(got);
    };
    const timer = setTimeout(() => answer(null), waitMs);
    waiting.set(msg.id, { peerId, answer });
    if (!mesh) { answer(null); return; }
    mesh.send(SITES_CHANNEL, peerId, msg).then((sent) => { if (!sent) answer(null); }, () => answer(null));
  });
}

function sendHeads(peerId: string, heads: SiteHead[], id?: string): void {
  let page: SiteHead[] = [];
  let chars = 0;
  for (const head of heads) {
    const size = JSON.stringify(head).length;
    if (page.length && (chars + size > HEADS_CHARS || page.length >= MAX_HEADS_PER_MESSAGE)) {
      send(peerId, { kind: 'heads', heads: page });
      page = [];
      chars = 0;
    }
    page.push(head);
    chars += size;
  }
  // The last page carries the id: messages arrive in order, so by then all have.
  if (page.length || id) send(peerId, { kind: 'heads', heads: page, ...(id ? { id } : {}) });
}

function tellOthers(head: SiteHead, except?: string): void {
  for (const peerId of mesh?.getPeerIds() ?? []) if (peerId !== except) sendHeads(peerId, [head]);
}

/** Say what this device holds, so the peer can send what is missing here. */
async function sayWhatIsHeld(peerId: string): Promise<void> {
  const held = (await allHeads()).map((head): Held => [siteAddress(head), signedAtOf(head), markOf(head)]);
  let after = '';
  for (let i = 0; i === 0 || i < held.length; i += HAVE_PER_MESSAGE) {
    const page = held.slice(i, i + HAVE_PER_MESSAGE);
    const upTo = i + HAVE_PER_MESSAGE < held.length ? page[page.length - 1][0] : null;
    send(peerId, { kind: 'have', after, upTo, held: page });
    after = upTo ?? '';
  }
}

// ── Who holds a page ─────────────────────────────────────────────────────

/**
 * Peers say which pages they hold instead of being asked: a question would
 * tell them what is being read here. Pages are held unread too, to pass on, so
 * holding one doesn't say that anybody opened it.
 */
async function pagesHere(): Promise<Map<string, string>> {
  const here = new Map<string, string>();
  for (const head of await allHeads()) {
    const address = siteAddress(head);
    if (!head.removed && !lacksPage(address)) here.set(address, head.hash.slice(0, PAGE_MARK));
  }
  return here;
}

function sendPages(peerId: string, has: Page[], gone: string[], fresh = false): void {
  for (let i = 0; i === 0 || i < Math.max(has.length, gone.length); i += HAVE_PER_MESSAGE) {
    send(peerId, {
      kind: 'pages',
      ...(fresh && i === 0 ? { fresh } : {}),
      has: has.slice(i, i + HAVE_PER_MESSAGE),
      gone: gone.slice(i, i + HAVE_PER_MESSAGE),
    });
  }
}

function takePages(peerId: string, msg: Extract<SiteMessage, { kind: 'pages' }>): void {
  if (!Array.isArray(msg.has) || !Array.isArray(msg.gone)) return;
  const theirs = (msg.fresh !== true && holding.get(peerId)) || new Map<string, string>();
  for (const address of msg.gone.slice(0, HAVE_PER_MESSAGE)) theirs.delete(address);
  for (const page of msg.has.slice(0, HAVE_PER_MESSAGE)) {
    const [address, mark] = Array.isArray(page) ? page : [];
    if (typeof address !== 'string' || address.length > ADDRESS_MAX || typeof mark !== 'string' || mark.length !== PAGE_MARK) continue;
    if (theirs.has(address) || theirs.size < storeLimits.live) theirs.set(address, mark);
  }
  holding.set(peerId, theirs);
  spreadChanged();
}

function spreadChanged(): void {
  tellTabs?.();
  notifySpread();
}

function notifySpread(): void {
  for (const fn of spreadListeners) { try { fn(); } catch { /* one screen's trouble is its own */ } }
}

export interface SiteSpread {
  /** The page on this device: the newest version known, an older one, or none. */
  here: 'newest' | 'older' | 'none';
  /** Connected peers who say they hold the newest page. */
  holders: number;
  /** Everyone connected now. */
  peers: number;
}

/** Where the newest page of a site is, as far as this device knows. Asks nobody. */
export function siteSpread(address: string): SiteSpread {
  const here = !heldPage(address) ? 'none' : lacksPage(address) ? 'older' : 'newest';
  const peers = peersNow();
  if (!peers.length && otherTab) {
    const [mark, count] = otherTab.pages.get(address) ?? [];
    return { here, holders: count && mark === pageMark(address) ? count : 0, peers: otherTab.peers };
  }
  return { here, holders: holdersAmong(peers, address), peers: peers.length };
}

const pageMark = (address: string): string => headOf(address)?.hash.slice(0, PAGE_MARK) ?? '';
const peersNow = (): string[] => [...new Set(mesh?.getPeerIds() ?? [])];

function holdersAmong(peers: string[], address: string): number {
  const mark = pageMark(address);
  return mark ? peers.filter((peerId) => holding.get(peerId)?.get(address) === mark).length : 0;
}

/**
 * One browser has one peer ID, so only one of its tabs is connected. That tab
 * tells the others, or a page opened beside the editor would seem offline.
 */
type TabReport = { peers: number; pages: Map<string, [mark: string, holders: number]> };
let otherTab: TabReport | null = null;
let tellTabs: (() => void) | null = null;

function shareSpreadWithTabs(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => { /* nothing to share with */ };
  const tabs = new BroadcastChannel(networkScoped('site-spread'));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reported = false;
  const report = async () => {
    const heads = await allHeads();
    const peers = peersNow();
    // A tab that was never connected has nothing to say over one that is.
    if (!peers.length && !reported) return;
    reported = peers.length > 0;
    const pages: TabReport['pages'] = new Map();
    for (const head of heads) {
      const address = siteAddress(head);
      const holders = holdersAmong(peers, address);
      if (holders) pages.set(address, [pageMark(address), holders]);
    }
    tabs.postMessage({ peers: peers.length, pages } satisfies TabReport);
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { void report().catch(() => { /* channel closed */ }); }, TELL_TABS_MS);
  };
  const leaving = () => { if (reported) tabs.postMessage({ peers: 0, pages: new Map() } satisfies TabReport); };
  tabs.onmessage = ({ data }: MessageEvent<TabReport | 'ask'>) => {
    if (data === 'ask') { soon(); return; }
    otherTab = data.peers ? data : null;
    notifySpread();
  };
  tellTabs = soon;
  window.addEventListener('pagehide', leaving);
  window.addEventListener('pageshow', soon);
  tabs.postMessage('ask');
  return () => {
    leaving();
    clearTimeout(timer);
    window.removeEventListener('pagehide', leaving);
    window.removeEventListener('pageshow', soon);
    tabs.close();
    tellTabs = null;
    otherTab = null;
  };
}

/** Told when a site, a peer or what a peer holds changes. */
export function subscribeSiteSpread(fn: () => void): () => void {
  spreadListeners.add(fn);
  const stop = subscribeSites(fn);
  return () => { spreadListeners.delete(fn); stop(); };
}

// ── Fetching pages ───────────────────────────────────────────────────────

/** A page or a file of a site, whole but not yet checked, or null when this peer can't give it. */
async function fetchFrom(peerId: string, address: string, { hash, size }: { hash: string; size: number }): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const got = await ask(peerId, { kind: 'get', id: crypto.randomUUID(), address, hash, offset }, PART_WAIT_MS);
    if (got?.kind !== 'part') return null;
    let part: Uint8Array;
    try { part = new Uint8Array(base64ToArrayBuffer(got.data)); } catch { return null; }
    if (part.length !== Math.min(PART_BYTES, size - offset)) return null;
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

async function fetchPageFrom(peerId: string, address: string, head: SiteHead): Promise<boolean> {
  const bytes = await fetchFrom(peerId, address, head);
  return bytes !== null && acceptPage(address, bytes);
}

const markWithout = (peerId: string, address: string, hash: string) => {
  if (!without.has(peerId)) without.set(peerId, new Map());
  without.get(peerId)!.set(address, hash);
};

/** Get the newest page of a site: the peer it came from, or null when nobody had it. */
function fetchPage(address: string, askAll = false): Promise<string | null> {
  const running = fetching.get(address);
  if (running) return running;
  const job = (async () => {
    for (const peerId of mesh?.getPeerIds() ?? []) {
      let head: SiteHead | undefined;
      do {
        head = headOf(address);
        if (!head || !lacksPage(address)) return null;
        if (!askAll && without.get(peerId)?.get(address) === head.hash) break;
        if (await fetchPageFrom(peerId, address, head)) return peerId;
        markWithout(peerId, address, head.hash);
        // A newer version may have come in meanwhile: this peer is likely to have that one.
      } while (headOf(address)?.hash !== head.hash);
    }
    return null;
  })().finally(() => { fetching.delete(address); });
  fetching.set(address, job);
  return job;
}

/** Get the files a kept site lacks, each from the first peer that has it. */
function fetchMedia(address: string, askAll = false): Promise<void> {
  const running = fetchingMedia.get(address);
  if (running) return running;
  const job = (async () => {
    for (const file of lackedMedia(address)) {
      const key = `${address}/${file.hash}`;
      for (const peerId of mesh?.getPeerIds() ?? []) {
        if (!askAll && without.get(peerId)?.has(key)) continue;
        const bytes = await fetchFrom(peerId, address, file);
        if (bytes && await acceptMedia(address, file.hash, bytes)) break;
        markWithout(peerId, key, file.hash);
      }
    }
  })().finally(() => { fetchingMedia.delete(address); });
  fetchingMedia.set(address, job);
  return job;
}

/**
 * Fetch pages nobody has opened yet so that no peer is asked for only some of
 * them: a peer known to lack one is asked for none, and once a peer has given
 * any, the rest is left to the ordinary sync. Gives the addresses that arrived.
 */
export async function fetchTogether(addresses: string[]): Promise<string[]> {
  for (const peerId of mesh?.getPeerIds() ?? []) {
    const heads = addresses.flatMap((address) => (lacksPage(address) ? headOf(address) ?? [] : []));
    if (heads.length < addresses.length) return [];
    if (heads.some((head) => without.get(peerId)?.get(siteAddress(head)) === head.hash)) continue;
    const got: string[] = [];
    for (const head of heads) {
      const address = siteAddress(head);
      if (await fetchPageFrom(peerId, address, head)) {
        got.push(address);
        tellOthers(head, peerId);
      } else markWithout(peerId, address, head.hash);
    }
    if (got.length) return got;
  }
  return [];
}

/** Fetch every page still missing here, one site at a time, and pass on each one that arrives. */
function pump(): void {
  pumpAgain = true;
  pumping ??= (async () => {
    while (pumpAgain) {
      pumpAgain = false;
      for (const address of await wantedPages()) {
        const from = await fetchPage(address);
        const head = headOf(address);
        if (from && head) tellOthers(head, from);
      }
      for (const address of await wantedMedia()) await fetchMedia(address);
    }
  })()
    .catch((err) => console.warn('[sites] fetching pages failed', err))
    .finally(() => { pumping = null; if (pumpAgain) pump(); });
}

// ── Messages ─────────────────────────────────────────────────────────────

async function takeHeads(peerId: string, heads: unknown): Promise<void> {
  for (const raw of Array.isArray(heads) ? heads.slice(0, MAX_HEADS_PER_MESSAGE) : []) {
    const taken = await acceptHead(raw);
    if (!taken) continue;
    const address = siteAddress(taken.head);
    // Hearing of a site again means the teller has its page by now.
    without.get(peerId)?.delete(address);
    // A page is fetched before its record goes on; a removal has none to wait for.
    if (taken.result === 'new' && !lacksPage(address)) tellOthers(taken.head, peerId);
  }
  pump();
}

async function answerHave(peerId: string, msg: Extract<SiteMessage, { kind: 'have' }>): Promise<void> {
  if (typeof msg.after !== 'string' || (msg.upTo !== null && typeof msg.upTo !== 'string') || !Array.isArray(msg.held)) return;
  const theirs = new Map(msg.held.slice(0, HAVE_PER_MESSAGE).filter(Array.isArray).map((held) => [held[0], held]));
  sendHeads(peerId, (await allHeads()).filter((head) => {
    const address = siteAddress(head);
    if (address <= msg.after || (msg.upTo !== null && address > msg.upTo)) return false;
    const [, at, mark] = theirs.get(address) ?? [];
    return typeof at !== 'number' || at < signedAtOf(head) || (at === signedAtOf(head) && mark !== markOf(head));
  }));
}

async function answerFind(peerId: string, id: string, query: string): Promise<void> {
  const target = parseSiteTarget(query);
  if (!target) return;
  const heads = (await allHeads()).filter((head) => head.name === target.name && (!target.authorId || head.authorId === target.authorId));
  sendHeads(peerId, heads, id);
}

async function answerGet(peerId: string, { id, address, hash, offset }: Extract<SiteMessage, { kind: 'get' }>): Promise<void> {
  if (typeof address !== 'string' || typeof hash !== 'string' || !Number.isInteger(offset) || offset < 0) return;
  const bytes = sharesFiles() ? await pageBytes(address, hash) : null;
  const size = Math.min(PART_BYTES, (bytes?.length ?? 0) - offset);
  if (!bytes || size <= 0 || !(await waitToShare(Math.ceil(size * 4 / 3)))) { send(peerId, { kind: 'none', id }); return; }
  const part = bytes.slice(offset, offset + PART_BYTES);
  send(peerId, { kind: 'part', id, data: arrayBufferToBase64(part.buffer) });
}

async function handle(peerId: string, payload: unknown): Promise<void> {
  const msg = payload as SiteMessage | null | undefined;
  if (!msg || typeof msg !== 'object') return;
  const id = 'id' in msg && typeof msg.id === 'string' && msg.id.length <= 64 ? msg.id : null;
  const answers = id ? waiting.get(id) : undefined;
  switch (msg.kind) {
    case 'have': return answerHave(peerId, msg);
    case 'find': if (id && typeof msg.query === 'string') await answerFind(peerId, id, msg.query); return;
    case 'get': if (id) await answerGet(peerId, msg); return;
    case 'heads':
      await takeHeads(peerId, msg.heads);
      if (answers?.peerId === peerId) answers.answer(msg);
      return;
    case 'part':
      if (answers?.peerId === peerId) answers.answer(typeof msg.data === 'string' ? msg : null);
      return;
    case 'pages': takePages(peerId, msg); return;
    case 'none': if (answers?.peerId === peerId) answers.answer(null); return;
    default:
  }
}

// ── Visiting ─────────────────────────────────────────────────────────────

const within = <T>(job: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([job, new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), ms); })]);

/** Ask every connected peer what it knows under an address. A full address is settled by the first that knows it. */
async function askAround(query: string, full: string | null): Promise<void> {
  let settled = () => { /* replaced below */ };
  const first = new Promise<void>((resolve) => { settled = resolve; });
  const asked = (mesh?.getPeerIds() ?? []).map(async (peerId) => {
    await ask(peerId, { kind: 'find', id: crypto.randomUUID(), query }, FIND_WAIT_MS);
    if (full && headOf(full)) settled();
  });
  await Promise.race([first, Promise.all(asked)]);
}

/**
 * Visit a site: `name~authorId`, or a short name alone, with or without
 * `swarm://`. Shows the newest version anyone online holds, else the copy on
 * this device. An opened site stays readable offline.
 */
export async function loadSite(input: string): Promise<LoadResult> {
  const target = parseSiteTarget(input);
  if (!target) return { status: 'invalid' };
  const full = target.authorId ? siteAddress({ name: target.name, authorId: target.authorId }) : null;
  const by = target.authorId ? blockOn({ name: target.name, authorId: target.authorId }) : null;
  if (by) return { status: 'blocked', by };
  let found = await findSites(input);
  if (!found.length && !(full && headOf(full)?.removed)) {
    await askAround(full ?? target.name, full);
    found = await findSites(input);
  }
  if (!found.length) return { status: full && headOf(full)?.removed ? 'removed' : 'missing' };
  // Dates can be made up, so they never decide whose a shared short name is.
  const pick = found.length === 1 ? found[0] : openedBefore(found);
  if (!pick) return { status: 'choose', sites: found };

  const { address } = pick;
  await markOpened(address);
  // Reading the copy also shows whether an earlier release cut it short.
  await getSite(address);
  if (lacksPage(address)) {
    // With an older page to show, a slow peer isn't worth a long wait; the new one still arrives behind it.
    const job = fetchPage(address, true);
    await ((await getSite(address)) ? within(job, REFRESH_WAIT_MS) : job);
  }
  const site = await getSite(address);
  if (!site) return { status: headOf(address)?.removed ? 'removed' : 'missing' };
  if (lackedMedia(address).length) await within(fetchMedia(address, true), MEDIA_WAIT_MS);
  return { status: 'ok', site, offline: lacksPage(address) || !mesh?.getPeerIds().length };
}

// ── Wiring ───────────────────────────────────────────────────────────────

/** Attach site sync to a mesh. Safe to call again; returns how to let go. */
export function wireSiteSync(to: SiteMesh): () => void {
  if (mesh) return () => { /* the first caller lets go */ };
  mesh = to;
  attachSiteGossip((head) => tellOthers(head), () => {
    without.clear();
    for (const peerId of to.getPeerIds()) void sayWhatIsHeld(peerId).catch((err) => console.warn('[sites] asking peers failed', err));
    pump();
  });
  const retry = setInterval(() => { without.clear(); pump(); }, RETRY_MS);
  const stopMessages = to.onMessage(SITES_CHANNEL, (peerId, payload) => {
    void handle(peerId, payload).catch((err) => console.warn('[sites] message failed', err));
  });
  const seen = new Set<string>();
  /** By peer, the pages it has been told are held here. */
  const told = new Map<string, Map<string, string>>();
  const greet = async (peerId: string) => {
    await sayWhatIsHeld(peerId);
    const here = await pagesHere();
    if (!seen.has(peerId)) return;
    told.set(peerId, here);
    sendPages(peerId, [...here], [], true);
  };
  let tellTimer: ReturnType<typeof setTimeout> | undefined;
  const tellPages = async () => {
    const here = await pagesHere();
    for (const [peerId, known] of told) {
      const has = [...here].filter(([address, mark]) => known.get(address) !== mark);
      const gone = [...known.keys()].filter((address) => !here.has(address));
      told.set(peerId, here);
      if (has.length || gone.length) sendPages(peerId, has, gone);
    }
  };
  const stopTabs = shareSpreadWithTabs();
  const stopSites = subscribeSites(() => {
    tellTabs?.();
    clearTimeout(tellTimer);
    tellTimer = setTimeout(() => { void tellPages().catch((err) => console.warn('[sites] telling pages failed', err)); }, TELL_PAGES_MS);
  });
  const stopPeers = to.onPeersChange(() => {
    const now = new Set(to.getPeerIds());
    for (const peerId of [...seen]) {
      if (now.has(peerId)) continue;
      seen.delete(peerId);
      without.delete(peerId);
      holding.delete(peerId);
      told.delete(peerId);
      for (const { peerId: from, answer } of [...waiting.values()]) if (from === peerId) answer(null);
    }
    let fresh = false;
    for (const peerId of now) {
      if (seen.has(peerId)) continue;
      seen.add(peerId);
      fresh = true;
      void greet(peerId).catch((err) => console.warn('[sites] greeting failed', err));
    }
    if (fresh) pump();
    spreadChanged();
  });
  return () => {
    clearInterval(retry);
    stopMessages();
    stopPeers();
    stopSites();
    stopTabs();
    clearTimeout(tellTimer);
    holding.clear();
    mesh = null;
  };
}
