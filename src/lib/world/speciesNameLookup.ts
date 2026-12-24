/**
 * speciesNameLookup — asking connected players whether a species has a name,
 * answering them, and sharing a name given here.
 *
 * Only one species is ever asked about at a time, when it is discovered or its
 * unnamed entry is looked at; name lists are never exchanged. A peer that
 * holds no name stays silent, so "no name" means nobody answered in
 * `LOOKUP_WAIT_MS`. A named species is asked about too, quietly, so two names
 * given apart meet: whoever holds the earlier one tells the other. The mesh itself is attached by `p2pPlacementBridge.ts`.
 */
import { networkNow } from '@/lib/time/networkClock';
import { isOnlinePlay, subscribePlayMode } from '@/lib/world/playMode';
import {
  cleanSpeciesName, getSpeciesName, isDiscovered, isEarlier, isSpeciesId, mergeSpeciesName, type SpeciesName,
} from '@/lib/world/speciesNamesStore';

export interface SpeciesNameQuery { type: 'species-name-query'; speciesId: number }
export interface SpeciesNameRecord extends SpeciesName { type: 'species-name-record' }
export type SpeciesNameMessage = SpeciesNameQuery | SpeciesNameRecord;

/** How long peers get to answer. */
export const LOOKUP_WAIT_MS = 2_500;
/** An unanswered check counts this long; after that, looking at the entry asks again. */
export const LOOKUP_FRESH_MS = 60_000;
/** Checks under way at once. */
const MAX_ASKING = 8;

/** 'open': peers were asked and none knows a name, so it may be named here. */
export type LookupState = 'unasked' | 'asking' | 'open';

let broadcast: ((msg: SpeciesNameMessage) => void) | null = null;
const asking = new Map<number, ReturnType<typeof setTimeout>>();
const queue: number[] = [];
/** When each check ended without an answer. */
const unanswered = new Map<number, number>();
/** When peers were last asked about a species that has a name here. */
const compared = new Map<number, number>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  for (const fn of [...listeners]) fn();
}

export function subscribeSpeciesLookups(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function speciesLookupsVersion(): number {
  return version;
}

export function lookupState(speciesId: number): LookupState {
  if (asking.has(speciesId) || queue.includes(speciesId)) return 'asking';
  return unanswered.has(speciesId) ? 'open' : 'unasked';
}

function forgetChecks(): void {
  for (const timer of asking.values()) clearTimeout(timer);
  asking.clear();
  queue.length = 0;
  unanswered.clear();
  compared.clear();
  changed();
}

// What nobody knew before a break in the connection says nothing after it.
subscribePlayMode(() => { if (!isOnlinePlay()) forgetChecks(); });

function askNext(): void {
  while (broadcast && asking.size < MAX_ASKING && queue.length > 0) {
    const speciesId = queue.shift()!;
    if (getSpeciesName(speciesId)) continue;
    asking.set(speciesId, setTimeout(() => {
      asking.delete(speciesId);
      if (!getSpeciesName(speciesId)) unanswered.set(speciesId, Date.now());
      askNext();
      changed();
    }, LOOKUP_WAIT_MS));
    broadcast({ type: 'species-name-query', speciesId });
  }
}

/** Ask connected peers for a species' name, or whether they hold an earlier one, unless just asked. */
export function requestSpeciesName(speciesId: number): void {
  if (!broadcast || !isOnlinePlay() || lookupState(speciesId) === 'asking') return;
  if (getSpeciesName(speciesId)) {
    if (Date.now() - (compared.get(speciesId) ?? -Infinity) < LOOKUP_FRESH_MS) return;
    compared.set(speciesId, Date.now());
    broadcast({ type: 'species-name-query', speciesId });
    return;
  }
  const last = unanswered.get(speciesId);
  if (last !== undefined && Date.now() - last < LOOKUP_FRESH_MS) return;
  unanswered.delete(speciesId);
  queue.push(speciesId);
  askNext();
  changed();
}

/** Name a discovered species and tell connected peers. Returns what stopped it, or null when it is named. */
export function nameSpecies(speciesId: number, rawName: string, namedBy: string): string | null {
  const name = cleanSpeciesName(rawName);
  if (!name) return 'Type a name first.';
  const held = getSpeciesName(speciesId);
  if (held) return `It is already named ${held.name}.`;
  if (!isDiscovered(speciesId)) return 'Discover it first.';
  if (!broadcast || !isOnlinePlay()) return 'Connect with other players to name it.';
  if (lookupState(speciesId) !== 'open') return 'Still asking other players. Try again in a moment.';
  const now = networkNow();
  if (!mergeSpeciesName({ speciesId, name, namedBy, namedAt: now }, now)) return 'The name could not be saved.';
  unanswered.delete(speciesId);
  broadcast({ type: 'species-name-record', speciesId, name, namedBy, namedAt: now });
  return null;
}

/** A message from a peer. A query is answered through `reply` when the name is known here. */
export function acceptSpeciesNameMessage(payload: unknown, reply: (msg: SpeciesNameRecord) => void): void {
  const msg = payload as SpeciesNameMessage | null;
  if (!msg || typeof msg !== 'object' || !isSpeciesId(msg.speciesId)) return;
  if (msg.type === 'species-name-query') {
    const held = getSpeciesName(msg.speciesId);
    if (held) reply({ type: 'species-name-record', ...held });
    return;
  }
  if (msg.type !== 'species-name-record') return;
  if (!mergeSpeciesName(msg, networkNow())) {
    // The sender holds a later name than ours: tell it, so both end up with the same one.
    const held = getSpeciesName(msg.speciesId);
    if (held && isEarlier(held, msg)) reply({ type: 'species-name-record', ...held });
    return;
  }
  const timer = asking.get(msg.speciesId);
  if (timer !== undefined) clearTimeout(timer);
  asking.delete(msg.speciesId);
  unanswered.delete(msg.speciesId);
  askNext();
  changed();
}

/** Attach the mesh; null detaches it. */
export function attachSpeciesNameGossip(fn: ((msg: SpeciesNameMessage) => void) | null): void {
  broadcast = fn;
  changed();
}

export function _resetSpeciesLookupsForTest(): void {
  forgetChecks();
  broadcast = null;
  listeners.clear();
}
