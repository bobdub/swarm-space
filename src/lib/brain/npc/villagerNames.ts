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
 * which differs per device, so names are told to other players. Every record
 * for a living villager is kept, and who is called what is read off them all
 * (`settle`): the earliest first, one name a villager and one villager a name.
 * So every device settles on the same names in whatever order they arrive, and
 * one whose only name went to somebody else is given another.
 * Records are not signed, and nothing of value hangs on them. For display
 * only: never feed a name to the routine or the ledger.
 */
import { useSyncExternalStore } from 'react';
import { arrivalMs, isVillageBorn } from './villageArrival';
import { villagersAt } from './villageRoster';
import { INITIAL_NPCS } from './seedCommunity';
import { NPC_CAP } from './npcTypes';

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

/**
 * The earliest records kept for one villager; normally there are one or two.
 * As many names as villagers can live here, so the others can never hold them
 * all and one is always left for it.
 */
export const MAX_PER_VILLAGER = NPC_CAP;
const FOUNDER_NAMES = new Set(INITIAL_NPCS.map((n) => n.name));

/** Not something to call anybody. Matched at the start of a word, so its other forms go too. */
const UNKIND = /^(?:anal|anus|arse|ass(?:es|hole)?$|bastard|bitch|boob|bollock|breast|bugger|chink|clit|cock|coon|crap|crazy|cum|cunt|death|dick|dildo|dirty|dumb|dyke|fag|fatty|filth|fool|fuck|gook|hate|hitler|idiot|jerk|jizz|kike|kill|loser|lousy|milf|moron|murder|nasty|nazi|negro|nigg|nude|orgasm|paki|penis|piss|porn|prick|pussy|rape|rapist|retard|scum|semen|sex|shit|slave|slut|spastic|spic|stupid|suicide|terroris|tit(?:s|ties)?$|tranny|turd|twat|ugly|vagina|victim|wank|whore)/;

/** One capitalised word of 3 to 9 letters that is fit to call somebody, and no founder's name. */
export function isVillagerName(name: unknown): name is string {
  return typeof name === 'string' && /^\p{Lu}\p{Ll}{2,8}$/u.test(name) && !UNKIND.test(name.toLowerCase()) && !FOUNDER_NAMES.has(name);
}

/** The villagers who can have such a name: those born here and living at `now`. */
export const bornHere = (now: number) => villagersAt(now).filter((v) => isVillageBorn(v.name));

/** Which of two records counts first. A strict order, the same on every device. */
const byAge = (a: VillagerName, b: VillagerName): number =>
  a.namedAt - b.namedAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.villager < b.villager ? -1 : a.villager > b.villager ? 1 : 0);

/** Who is called what: the earliest records first, one name a villager and one villager a name. */
function settle(rows: readonly VillagerName[]): Map<string, string> {
  const called = new Map<string, string>();
  const taken = new Set<string>();
  for (const { villager, name } of rows) {
    if (called.has(villager) || taken.has(name)) continue;
    called.set(villager, name);
    taken.add(name);
  }
  return called;
}

/** Every record held, earliest first, and what they settle to. */
let book: { records: VillagerName[]; called: Map<string, string> } | null = null;
const listeners = new Set<() => void>();

function held() {
  if (!book) {
    let records: VillagerName[] = [];
    try {
      const rows: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      records = (Array.isArray(rows) ? rows : []).flatMap((row) => read(row) ?? []).sort(byAge);
    } catch { /* storage blocked or unreadable: start empty */ }
    book = { records, called: settle(records) };
  }
  return book;
}

function changed(): void {
  for (const fn of [...listeners]) fn();
}

if (typeof window !== 'undefined') {
  // Another tab of this browser wrote: read it again rather than overwrite it.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    book = null;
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

/** Keep a record for a living villager. True when it says something new. */
export function mergeVillagerName(raw: unknown, now: number): boolean {
  const r = read(raw);
  if (!r || r.namedAt > now + FUTURE_SLACK_MS) return false;
  const living = new Set(bornHere(now).map((v) => v.name));
  if (!living.has(r.villager)) return false;
  const same = (o: VillagerName) => o.villager === r.villager && o.name === r.name;
  const old = held().records.find(same);
  if (old && old.namedAt <= r.namedAt) return false;
  // Those who have died make room.
  const others = held().records.filter((o) => living.has(o.villager) && !same(o));
  const own = [...others.filter((o) => o.villager === r.villager), r].sort(byAge).slice(0, MAX_PER_VILLAGER);
  if (!own.includes(r)) return false;
  const records = [...others.filter((o) => o.villager !== r.villager), ...own].sort(byAge);
  book = { records, called: settle(records) };
  try { localStorage.setItem(KEY, JSON.stringify(records)); } catch { /* remembered until reload */ }
  changed();
  return true;
}

/** Every record held for villagers living at `now`, for other players. */
export function nameRecords(now: number): VillagerName[] {
  const living = new Set(bornHere(now).map((v) => v.name));
  return held().records.filter((r) => living.has(r.villager));
}

/** What each villager living at `now` is called, those without a name left out. */
export function livingNames(now: number): Array<{ villager: string; name: string }> {
  return bornHere(now).flatMap((v) => {
    const name = held().called.get(v.name);
    return name ? { villager: v.name, name } : [];
  });
}

/** What to call a villager anywhere people read it, given its `Npc.name`. */
export const villagerLabel = (villager: string): string => held().called.get(villager) ?? villager;

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** `villagerLabel`, followed as names are given and settled. */
export function useVillagerLabel(villager: string): string {
  const label = () => villagerLabel(villager);
  return useSyncExternalStore(subscribe, label, label);
}

export function _resetVillagerNamesForTest(forgetStored = true): void {
  book = null;
  if (forgetStored) localStorage.removeItem(KEY);
  changed();
}
