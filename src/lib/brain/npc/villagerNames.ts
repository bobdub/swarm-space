/**
 * villagerNames — what villagers born here are called.
 *
 * A child's `Npc.name` is its birth name, a code such as `AC-aphc` made of
 * its parents' initials and birth hour. Its id, looks, plot, routine and
 * stores all come from that, so it never changes. This keeps a second,
 * friendlier name beside it, for people to read and say. Founders have none:
 * theirs is a name already.
 *
 * The word comes from what the network has learned (`villagerNaming.ts`),
 * which differs per device, so names are told to other players. Between two
 * for one villager the earliest `namedAt` wins, then the name itself, so
 * every device settles on the same one in whatever order they arrive.
 * Records are not signed, and nothing of value hangs on them. For display
 * only: never feed a name to the routine or the ledger.
 */
import { useSyncExternalStore } from 'react';
import { arrivalMs, isVillageBorn } from './villageArrival';
import { villagersAt } from './villageRoster';

export interface VillagerName {
  /** Its birth name (`Npc.name`). */
  villager: string;
  /** What people call it. */
  name: string;
  /** Epoch ms on the network clock. */
  namedAt: number;
}

const KEY = 'brain-villager-names-v1';
/** Names stamped further ahead than this are refused. */
const FUTURE_SLACK_MS = 5 * 60_000;

/** Not something to call anybody. Matched at the start of a word, so its other forms go too. */
const UNKIND = /^(?:anal|anus|arse|ass(?:es|hole)?$|bastard|bitch|boob|bollock|breast|bugger|chink|clit|cock|coon|crap|cum|cunt|death|dick|dildo|dumb|dyke|fag|fool|fuck|gook|hate|hitler|idiot|jerk|jizz|kike|kill|loser|milf|moron|murder|nazi|negro|nigg|nude|orgasm|paki|penis|piss|porn|prick|pussy|rape|rapist|retard|scum|semen|sex|shit|slave|slut|spastic|spic|stupid|suicide|terroris|tit(?:s|ties)?$|tranny|turd|twat|ugly|vagina|victim|wank|whore)/;

/** One capitalised word of 3 to 9 letters that is fit to call somebody. */
export function isVillagerName(name: unknown): name is string {
  return typeof name === 'string' && /^\p{Lu}\p{Ll}{2,8}$/u.test(name) && !UNKIND.test(name.toLowerCase());
}

/** The villagers who can have such a name: those born here and living at `now`. */
export const bornHere = (now: number) => villagersAt(now).filter((v) => isVillageBorn(v.name));

let names: Map<string, VillagerName> | null = null;
const listeners = new Set<() => void>();

function all(): Map<string, VillagerName> {
  if (!names) {
    names = new Map();
    try {
      const rows: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      for (const row of Array.isArray(rows) ? rows : []) {
        const r = read(row);
        if (r) names.set(r.villager, r);
      }
    } catch { /* storage blocked or unreadable: start empty */ }
  }
  return names;
}

function changed(): void {
  for (const fn of [...listeners]) fn();
}

if (typeof window !== 'undefined') {
  // Another tab of this browser wrote: read it again rather than overwrite it.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    names = null;
    changed();
  });
}

function read(raw: unknown): VillagerName | null {
  const r = raw as VillagerName | null;
  if (!r || typeof r !== 'object' || typeof r.villager !== 'string' || !isVillageBorn(r.villager)) return null;
  // Nobody is named before it is born.
  if (!isVillagerName(r.name) || !Number.isFinite(r.namedAt) || r.namedAt < arrivalMs(r.villager)) return null;
  return { villager: r.villager, name: r.name, namedAt: r.namedAt };
}

/** Does `a` win over `b`? A strict order, so two devices never both think so. */
export const isEarlierName = (a: VillagerName, b: VillagerName): boolean =>
  (a.namedAt !== b.namedAt ? a.namedAt < b.namedAt : a.name < b.name);

/** Keep a living villager's name unless an earlier one is held. True when it was taken. */
export function mergeVillagerName(raw: unknown, now: number): boolean {
  const r = read(raw);
  if (!r || r.namedAt > now + FUTURE_SLACK_MS) return false;
  const living = new Set(bornHere(now).map((v) => v.name));
  if (!living.has(r.villager)) return false;
  const held = all().get(r.villager);
  if (held && !isEarlierName(r, held)) return false;
  // Those who have died make room.
  for (const villager of [...all().keys()]) if (!living.has(villager)) all().delete(villager);
  all().set(r.villager, r);
  try { localStorage.setItem(KEY, JSON.stringify([...all().values()])); } catch { /* remembered until reload */ }
  changed();
  return true;
}

/** The names held for villagers living at `now`. */
export function livingNames(now: number): VillagerName[] {
  return bornHere(now).flatMap((v) => all().get(v.name) ?? []);
}

/** What to call a villager anywhere people read it, given its `Npc.name`. */
export const villagerLabel = (villager: string): string => all().get(villager)?.name ?? villager;

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** `villagerLabel`, followed as names are given and settled. */
export function useVillagerLabel(villager: string): string {
  const label = () => villagerLabel(villager);
  return useSyncExternalStore(subscribe, label, label);
}

export function _resetVillagerNamesForTest(forgetStored = true): void {
  names = null;
  if (forgetStored) localStorage.removeItem(KEY);
  changed();
}
