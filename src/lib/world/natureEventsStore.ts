/**
 * natureEventsStore — the shared record of what players did to nature that
 * every peer must agree on: which trees were felled, when the honey
 * hive was chopped, and which sharks were caught (a caught shark is gone
 * from the sea for everyone for a while, see `sea/sharks.ts`).
 *
 * Each event is a small immutable fact. Peers gossip new ones over the
 * mesh and hand a newcomer the full list (see p2pPlacementBridge), so the
 * set converges; everything built on it (which trees stand, where the hive
 * hangs) is a pure function of the set and the clock. Kept in
 * localStorage so a reload alone does not bring a felled tree back.
 *
 * Events are never expired by age: a regrown tree's id comes from the
 * felling before it, and the hive is replayed from its first host, so
 * history must stay whole for peers to agree. Only a size cap applies,
 * far above what a village sees.
 *
 * The exceptions are `hen-caught` and `shark-caught`: a caught hen is back
 * with her flock after a few minutes and a caught shark after ten, so once
 * a catch is older than `HEN_EVENT_TTL_MS` it
 * no longer changes anything and every peer drops it (and refuses it from
 * a backfill), keeping the list small however many hens are hunted.
 *
 * A caught pond fish (`fish-caught`) is kept for five hours, longer than any
 * fish lives.
 *
 * Every newly learned event is passed on to the other connected peers, so
 * it reaches peers that are not directly connected to whoever made it.
 * Peers drop events they already hold, so the relay stops by itself.
 */

export type NatureEventKind = 'fell' | 'hive-down' | 'hen-caught' | 'shark-caught' | 'egg-taken' | 'fish-caught';

/**
 * Catches and taken eggs only matter for minutes, and a felled wild tree
 * (out in the open land, anchor `wild:<patch>`, see nature/wildLand.ts)
 * grows back after an hour, as does the wild hive someone broke there
 * (nature/wildHives.ts); they are all dropped after an hour.
 */
function isShortLived(e: Pick<NatureEvent, 'kind' | 'anchorPeerId'>): boolean {
  return e.kind === 'hen-caught' || e.kind === 'shark-caught' || e.kind === 'egg-taken'
    || e.kind === 'fish-caught'
    || ((e.kind === 'fell' || e.kind === 'hive-down') && typeof e.anchorPeerId === 'string' && e.anchorPeerId.startsWith(WILD_ANCHOR_PREFIX));
}

/** Anchor prefix of the open land's wild patches (nature/wildLand.ts). */
export const WILD_ANCHOR_PREFIX = 'wild:';

/** Hen catches older than this are forgotten (well past any respawn). */
export const HEN_EVENT_TTL_MS = 60 * 60_000;
/**
 * A pond fish's catch counts for as long as the fish could still have been
 * alive (`evolution/pondFishLife.ts`), or it would be back in the water.
 */
export const FISH_EVENT_TTL_MS = 5 * 60 * 60_000;

/** True once a short-lived event no longer changes anything. */
function isSpent(e: NatureEvent, now: number): boolean {
  return isShortLived(e) && now - e.at > (e.kind === 'fish-caught' ? FISH_EVENT_TTL_MS : HEN_EVENT_TTL_MS);
}

export interface NatureEvent {
  /** Unique: `${kind}:${blockId}:${at}`. */
  id: string;
  kind: NatureEventKind;
  /** Block body id the event is about, e.g. `tree:tree-3` or `hive:hive-0`. */
  blockId: string;
  /** Biome anchor the block belongs to. */
  anchorPeerId: string;
  /** When it happened (ms, shared clock). */
  at: number;
  /** Where the block stood (right / forward offset from the anchor). */
  x: number;
  z: number;
}

const MAX_EVENTS = 5000;
const STORAGE_KEY = 'brain.natureEvents.v1';

type Listener = () => void;
type Gossip = (evt: NatureEvent) => void;

const events = new Map<string, NatureEvent>();
const listeners = new Set<Listener>();
let gossip: Gossip | null = null;
let hydrated = false;

function isEvent(v: unknown): v is NatureEvent {
  const e = v as NatureEvent | null;
  return !!e
    && typeof e.id === 'string'
    && (e.kind === 'fell' || e.kind === 'hive-down' || e.kind === 'hen-caught' || e.kind === 'shark-caught' || e.kind === 'egg-taken' || e.kind === 'fish-caught')
    && typeof e.blockId === 'string' && e.blockId.length > 0 && e.blockId.length < 200
    && typeof e.anchorPeerId === 'string' && e.anchorPeerId.length < 200
    && Number.isFinite(e.at)
    && Number.isFinite(e.x) && Number.isFinite(e.z)
    && e.id === eventId(e.kind, e.blockId, e.at);
}

export function eventId(kind: NatureEventKind, blockId: string, at: number): string {
  return `${kind}:${blockId}:${at}`;
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return;
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return;
    for (const e of list) if (isEvent(e)) events.set(e.id, e);
    prune();
  } catch { /* storage blocked or corrupt */ }
}

function persist(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...events.values()]));
  } catch { /* storage blocked */ }
}

function prune(now = Date.now()): void {
  for (const e of events.values()) {
    if (isSpent(e, now)) events.delete(e.id);
  }
  if (events.size > MAX_EVENTS) {
    const oldest = [...events.values()].sort((a, b) => a.at - b.at).slice(0, events.size - MAX_EVENTS);
    for (const e of oldest) events.delete(e.id);
  }
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* noop */ }
  }
}

function add(e: NatureEvent, now: number): boolean {
  if (events.has(e.id)) return false;
  // Ignore anything claiming to come from the future.
  if (e.at - now > 5 * 60_000) return false;
  // A long-past hen catch changes nothing: the hen is back.
  if (isSpent(e, now)) return false;
  events.set(e.id, e);
  prune(now);
  persist();
  return true;
}

/** Record something this player did, and tell the other peers. */
export function recordNatureEvent(
  kind: NatureEventKind,
  blockId: string,
  anchorPeerId: string,
  x: number,
  z: number,
  at = Date.now(),
): NatureEvent {
  hydrate();
  const e: NatureEvent = { id: eventId(kind, blockId, at), kind, blockId, anchorPeerId, at, x, z };
  if (add(e, at)) {
    notify();
    try { gossip?.(e); } catch { /* noop */ }
  }
  return e;
}

/** An event from another peer. Returns true if it was new. */
export function acceptPeerNatureEvent(payload: unknown, now = Date.now()): boolean {
  hydrate();
  if (!isEvent(payload)) return false;
  const e = { ...payload };
  const ok = add(e, now);
  if (ok) {
    notify();
    relay(e);
  }
  return ok;
}

/** Merge a peer's full list (newcomer backfill). Returns how many were new. */
export function mergeNatureEvents(payload: unknown, now = Date.now()): number {
  hydrate();
  if (!Array.isArray(payload)) return 0;
  const fresh: NatureEvent[] = [];
  for (const e of payload.slice(0, MAX_EVENTS)) {
    if (!isEvent(e)) continue;
    const copy = { ...e };
    if (add(copy, now)) fresh.push(copy);
  }
  if (fresh.length > 0) {
    notify();
    for (const e of fresh) relay(e);
  }
  return fresh.length;
}

export function listNatureEvents(anchorPeerId?: string): NatureEvent[] {
  hydrate();
  const all = [...events.values()];
  return (anchorPeerId ? all.filter((e) => e.anchorPeerId === anchorPeerId) : all)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Earliest time `blockId` was felled, if it was. */
export function felledAt(blockId: string): number | undefined {
  hydrate();
  let best: number | undefined;
  for (const e of events.values()) {
    if (e.kind === 'fell' && e.blockId === blockId && (best === undefined || e.at < best)) best = e.at;
  }
  return best;
}

/** Is this very event known here? */
export function hasNatureEvent(kind: NatureEventKind, blockId: string, at: number): boolean {
  hydrate();
  return events.has(eventId(kind, blockId, at));
}

/** Latest time `blockId` was caught (sharks), if it was. */
export function lastCaughtAt(blockId: string): number | undefined {
  hydrate();
  let best: number | undefined;
  for (const e of events.values()) {
    if (e.kind === 'shark-caught' && e.blockId === blockId && (best === undefined || e.at > best)) best = e.at;
  }
  return best;
}

/** Pass a newly learned event on to the peers we are connected to. */
function relay(e: NatureEvent): void {
  try { gossip?.(e); } catch { /* noop */ }
}

export function attachNatureEventGossip(fn: Gossip): void {
  gossip = fn;
}

export function subscribeNatureEvents(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function _resetNatureEventsForTest(): void {
  events.clear();
  listeners.clear();
  gossip = null;
  hydrated = true;
}
