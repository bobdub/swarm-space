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
 * which differs per device, so names are told to other players. Who is called
 * what is read off all records (`settle`): the earliest first, one name a
 * villager and, among those alive at one time, one villager a name. So every
 * device settles on the same names in whatever order they arrive, and one
 * whose only name went to somebody else is given another. Records are kept and
 * told until everybody who knew the villager has died too, so a death never
 * changes what the living are called.
 * Records are not signed, and nothing of value hangs on them. For display
 * only: never feed a name to the routine or the ledger.
 */
import { useSyncExternalStore } from 'react';
import { arrivalMs, isVillageBorn } from './villageArrival';
import { childNamed, LIFE_MAX_H, villagersAt } from './villageRoster';
import { INITIAL_NPCS } from './seedCommunity';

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
 * More names than villagers any one can live alongside (a birth a day, for its
 * own life and the longest before it), so those can never hold them all and
 * one is always left for it.
 */
export const MAX_PER_VILLAGER = (2 * LIFE_MAX_H) / 24 + 1;
/** A villager's records matter for its own life and the longest after it. */
const REMEMBER_MS = 2 * LIFE_MAX_H * 60 * 60 * 1000;
/** The most records told at once, which stays under the mesh's message limit. */
export const MAX_TOLD = 400;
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

const lifeOf = (villager: string) => childNamed(villager, arrivalMs(villager));

/** Were both alive at one time? */
function knewEachOther(a: string, b: string): boolean {
  const [x, y] = [lifeOf(a), lifeOf(b)];
  return !!x && !!y && x.bornMs < y.diesMs && y.bornMs < x.diesMs;
}

/** Who is called what: the earliest records first, a name never shared by two who knew each other. */
function settle(rows: readonly VillagerName[]): Map<string, string> {
  const called = new Map<string, string>();
  const holders = new Map<string, string[]>();
  for (const { villager, name } of rows) {
    const others = holders.get(name) ?? [];
    if (called.has(villager) || others.some((o) => knewEachOther(o, villager))) continue;
    called.set(villager, name);
    holders.set(name, [...others, villager]);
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

/**
 * The records that still bear on what anybody is called: those of villagers
 * who may have known somebody living and, since a name lost to one villager
 * can cost the next one theirs, of whoever those may have lost a name to.
 */
function stillMatter(now: number): VillagerName[] {
  const { records } = held();
  const kept = new Set(records.filter((r) => now - arrivalMs(r.villager) < REMEMBER_MS).map((r) => r.villager));
  // A Set goes on to what is added while it is read.
  for (const villager of kept) {
    const claimed = new Set(records.filter((r) => r.villager === villager).map((r) => r.name));
    for (const r of records) if (!kept.has(r.villager) && claimed.has(r.name) && knewEachOther(r.villager, villager)) kept.add(r.villager);
  }
  return records.filter((r) => kept.has(r.villager));
}

/** Keep a record for a villager born here. True when it says something new. */
export function mergeVillagerName(raw: unknown, now: number): boolean {
  const r = read(raw);
  if (!r || r.namedAt > now + FUTURE_SLACK_MS) return false;
  if (!lifeOf(r.villager)) return false;
  const same = (o: VillagerName) => o.villager === r.villager && o.name === r.name;
  const old = held().records.find(same);
  if (old && old.namedAt <= r.namedAt) return false;
  const others = held().records.filter((o) => !same(o));
  const own = [...others.filter((o) => o.villager === r.villager), r].sort(byAge).slice(0, MAX_PER_VILLAGER);
  if (!own.includes(r)) return false;
  const records = [...others.filter((o) => o.villager !== r.villager), ...own].sort(byAge);
  book = { records, called: settle(records) };
  try { localStorage.setItem(KEY, JSON.stringify(stillMatter(now))); } catch { /* remembered until reload */ }
  changed();
  return true;
}

/** Every record that still matters at `now`, for other players. */
export function nameRecords(now: number): VillagerName[] {
  return stillMatter(now).slice(0, MAX_TOLD);
}

/** The names of everybody who is or was alive together with a villager. */
export function namesAround(villager: string): Set<string> {
  return new Set([...held().called].filter(([other]) => knewEachOther(other, villager)).map(([, name]) => name));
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
