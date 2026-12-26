/**
 * speciesNamesStore — the species this member has discovered among evolved
 * life, and the names players have given species. Discoveries belong to the
 * account and go to its own devices (`account/recordKinds.ts`); names are
 * everybody's and stay with the browser.
 *
 * Both are keyed by the deterministic `speciesId` of the evolution kernel
 * (`lib/brain/evolution/lineage.ts`), so every device means the same species
 * by the same number. Nothing here ever reaches a genome, lineage or colony.
 *
 * A name is locked in once given: it can't be edited or taken off. When two
 * players named the same species apart, the earliest `namedAt` wins (then
 * `namedBy`, then the name itself), so every device settles on the same one
 * whatever order the records arrive in. Records are not signed: who named a
 * species is what the sending peer says, and nothing of value hangs on it.
 *
 * Asking peers and answering them is `speciesNameLookup.ts`.
 */

import { AccountValue } from '@/lib/account/accountValue';

/** Shown for a species without a name. Never its closest kin. */
export const UNKNOWN_SPECIES = 'Unknown species';
export const MAX_SPECIES_NAME = 32;
/** Oldest entries make room beyond these. */
export const MAX_DISCOVERIES = 1000;
export const MAX_SPECIES_NAMES = 4000;
/** No species could be named before naming existed, so an older stamp is false. */
export const NAMING_SINCE_MS = Date.UTC(2026, 11, 24);
/** Names stamped further ahead than this are refused. */
const FUTURE_SLACK_MS = 5 * 60_000;

const FOUND_KEY = 'brain-species-found-v1';
const NAMES_KEY = 'brain-species-names-v1';

/** What can be seen of a species, as the body first met showed it. */
export interface SpeciesTraits {
  /** Its colour, "#rrggbb". */
  swatch: string;
  /** Stays in one place, like a plant. */
  rooted: boolean;
  /** Share of each of [H, C, N, O, P, S] in its body; they sum to 1. */
  elements: number[];
}

export interface Discovery extends SpeciesTraits {
  speciesId: number;
  /** Epoch ms. */
  discoveredAt: number;
}

export interface SpeciesName {
  speciesId: number;
  name: string;
  namedBy: string;
  /** Epoch ms on the network clock. */
  namedAt: number;
}

let names: Map<number, SpeciesName> | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function isSpeciesId(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
}

/** A name fit to show: one line of visible characters, or null. */
export function cleanSpeciesName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  // Control and format characters (line breaks, zero width, text direction) go.
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  const cut = [...name].slice(0, MAX_SPECIES_NAME).join('').trim();
  return cut || null;
}

export function isDiscovery(v: unknown): v is Discovery {
  const d = v as Discovery | null;
  return !!d && isSpeciesId(d.speciesId) && Number.isFinite(d.discoveredAt)
    && typeof d.swatch === 'string' && /^#[0-9a-f]{6}$/i.test(d.swatch) && typeof d.rooted === 'boolean'
    && Array.isArray(d.elements) && d.elements.length === 6 && d.elements.every((e) => Number.isFinite(e));
}

function readName(v: unknown): SpeciesName | null {
  const r = v as SpeciesName | null;
  if (!r || !isSpeciesId(r.speciesId) || !Number.isFinite(r.namedAt) || r.namedAt < NAMING_SINCE_MS) return null;
  if (typeof r.namedBy !== 'string' || !r.namedBy || r.namedBy.length > 200) return null;
  const name = cleanSpeciesName(r.name);
  return name ? { speciesId: r.speciesId, name, namedBy: r.namedBy, namedAt: r.namedAt } : null;
}

function read(key: string): unknown[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; /* storage blocked or unreadable: start empty */ }
}

function write(key: string, rows: Iterable<unknown>): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify([...rows]));
  } catch { /* storage blocked or full: remembered until reload */ }
}

const found = new AccountValue<Map<number, Discovery>>({
  key: FOUND_KEY,
  parse: (raw) => new Map((Array.isArray(raw) ? raw : []).filter(isDiscovery).map((d) => [d.speciesId, d])),
  store: (all) => [...all.values()],
});
found.subscribe(changed);

function nameMap(): Map<number, SpeciesName> {
  if (!names) {
    names = new Map();
    for (const row of read(NAMES_KEY)) {
      const r = readName(row);
      if (r) names.set(r.speciesId, r);
    }
  }
  return names;
}

function changed(): void {
  version++;
  for (const fn of [...listeners]) {
    try { fn(); } catch (err) { console.warn('[speciesNames] listener error', err); }
  }
}

if (typeof window !== 'undefined') {
  // Another tab of this browser wrote: read it again rather than overwrite it.
  window.addEventListener('storage', (e) => {
    if (e.key !== NAMES_KEY) return;
    names = null;
    changed();
  });
}

export function subscribeSpeciesNames(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Changes whenever a discovery or a name does (for `useSyncExternalStore`). */
export function speciesNamesVersion(): number {
  return version;
}

/** Everything discovered here, newest first. */
export function listDiscoveries(): Discovery[] {
  return [...found.get().values()].sort((a, b) => a.discoveredAt - b.discoveredAt).reverse();
}

export function isDiscovered(speciesId: number): boolean {
  return found.get().has(speciesId);
}

/** With one more in it. Past the limit the oldest without a name goes first, the same one on every device of the account. */
function withDiscovery(held: Map<number, Discovery>, entry: Discovery): Map<number, Discovery> {
  const all = new Map(held).set(entry.speciesId, entry);
  if (all.size > MAX_DISCOVERIES) {
    const oldest = [...all.values()].sort((a, b) => a.discoveredAt - b.discoveredAt || a.speciesId - b.speciesId);
    all.delete((oldest.find(({ speciesId }) => !nameMap().has(speciesId)) ?? oldest[0]).speciesId);
  }
  return all;
}

/** Enter a species in the wiki. False when it was there already. */
export function recordDiscovery(speciesId: number, traits: SpeciesTraits, at: number): boolean {
  if (isDiscovered(speciesId)) return false;
  const entry: Discovery = { speciesId, swatch: traits.swatch, rooted: traits.rooted, elements: [...traits.elements], discoveredAt: at };
  if (!isDiscovery(entry)) return false;
  found.set((all) => withDiscovery(all, entry));
  return true;
}

/** What this account has discovered; null when nothing was ever stored here. */
export const discoveriesOf = (userId: string): Map<number, Discovery> | null => found.of(userId);

/** Enter what another of the account's devices discovered. */
export function takeDiscovery(userId: string, { speciesId, swatch, rooted, elements, discoveredAt }: Discovery): void {
  found.put(userId, withDiscovery(found.of(userId) ?? new Map(), { speciesId, swatch, rooted, elements: [...elements], discoveredAt }));
}

export function getSpeciesName(speciesId: number): SpeciesName | undefined {
  return nameMap().get(speciesId);
}

/** What to call a species anywhere in the app: its name, or "Unknown species". */
export function speciesLabel(speciesId: number): string {
  return getSpeciesName(speciesId)?.name ?? UNKNOWN_SPECIES;
}

/** Does `a` win over `b`? A strict order, so two devices never both think so. */
export function isEarlier(a: SpeciesName, b: SpeciesName): boolean {
  if (a.namedAt !== b.namedAt) return a.namedAt < b.namedAt;
  if (a.namedBy !== b.namedBy) return a.namedBy < b.namedBy;
  return a.name < b.name;
}

/** Keep a name if it is valid and no earlier one is held. True when it was taken. */
export function mergeSpeciesName(record: unknown, now: number): boolean {
  const r = readName(record);
  if (!r || r.namedAt > now + FUTURE_SLACK_MS) return false;
  const all = nameMap();
  const held = all.get(r.speciesId);
  if (held && !isEarlier(r, held)) return false;
  all.set(r.speciesId, r);
  if (all.size > MAX_SPECIES_NAMES) {
    // Names of species never met here go first.
    const old = [...all.keys()].find((id) => id !== r.speciesId && !isDiscovered(id)) ?? all.keys().next().value;
    if (old !== undefined) all.delete(old);
  }
  write(NAMES_KEY, all.values());
  changed();
  return true;
}

export function _resetSpeciesNamesForTest(forgetStored = true): void {
  names = null;
  listeners.clear();
  if (forgetStored) try { localStorage.removeItem(FOUND_KEY); localStorage.removeItem(NAMES_KEY); } catch { /* storage blocked */ }
  found.reread();
}
