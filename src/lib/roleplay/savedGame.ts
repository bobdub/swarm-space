/**
 * What a game is worth keeping: its story, what everyone earned, and where
 * the pieces stood. A saved game is a copy of that, held by every player's
 * browser, so the next round can start from anyone's.
 */
import { readPlace, type Place } from './globe';
import { gainItem, MAX_DECLARED, readDeclared, readItems, type Declared, type Item } from './items';
import { isTale, mergeEntries, readEntry, readText, type LogEntry, type TaleEntry } from './log';
import { amountOf, amountText, isAssetId, isMicros, isTicker } from './vaultPool';
import { MAX_DANGER, readOpened, REWARD_IDS, REWARDS, type Opened, type Reward } from './squares';

export const MAX_PEOPLE = 100;
/** The newest games a browser keeps. */
export const MAX_SAVES = 10;
/** The longest story one game holds, as JSON; past it the oldest lines go. */
const MAX_TALE_SIZE = 120_000;
/** Bytes of story in one message. The mesh does not relay messages over 48 KB. */
const PAGE_BYTES = 24_000;
/** Saves stamped later than this from now are refused. */
const MAX_AHEAD_MS = 5 * 60_000;
const MAX_EARNED = 1_000_000;

export type Found = Partial<Record<Reward, number>>;
/** What a player won from the vault, in micros, by asset id. */
export type Won = Record<string, { ticker: string; micros: number }>;
/** What every player starts a game with, and the most the Dragon-Master can raise it to. */
export const START_HEALTH = 10;
export const MAX_HEALTH = 99;
/** A danger above this level costs whoever walks into it one health. */
export const HARMFUL_DANGER = 50;

export const isHealth = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_HEALTH;
export const healthOf = (share: Pick<Share, 'health'> | undefined): number => share?.health ?? START_HEALTH;

/** One player's share of the game. */
export interface Share { name: string; found: Found; dangers: number; won?: Won; /** Items the Dragon-Master or other players gave them. */ given?: Item[]; /** Items they sent to other players. */ sent?: Item[]; /** Left out while it is what everyone starts with. */ health?: number }
export type Shares = Record<string, Share>;

export interface SavedGame {
  id: string;
  /** When it was saved, on the network clock. The newest copy of a game wins. */
  at: number;
  /** The Dragon-Master who saved it. */
  dm: string;
  /** Finished: kept only so an older copy does not come back. */
  over: boolean;
  places: Record<string, Place>;
  shares: Shares;
  tale: readonly TaleEntry[];
  /** The items the table knew of, with their boosts. */
  items?: Declared[];
  /** The squares already unlocked. */
  opened?: Opened;
}

const record = (raw: unknown): Array<[string, unknown]> =>
  Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).slice(0, MAX_PEOPLE);

export function readPlaces(raw: unknown): Record<string, Place> {
  return Object.fromEntries(record(raw).flatMap(([id, value]) => {
    const place = readPlace(value);
    return place ? [[id, place]] : [];
  }));
}

const readCount = (raw: unknown): number =>
  (Number.isInteger(raw) && (raw as number) > 0 ? Math.min(raw as number, MAX_EARNED) : 0);

/** Kinds of reward one player may have won over a game's many sittings. */
const MAX_WON = 20;

function readWon(raw: unknown): Won | null {
  const won = record(raw).slice(0, MAX_WON).flatMap(([asset, value]) => {
    const { ticker, micros } = (value ?? {}) as Record<string, unknown>;
    return isAssetId(asset) && isTicker(ticker) && isMicros(micros) ? [[asset, { ticker, micros }] as const] : [];
  });
  return won.length ? Object.fromEntries(won) : null;
}

export function readShares(raw: unknown): Shares {
  return Object.fromEntries(record(raw).flatMap(([id, value]) => {
    const share = (value ?? {}) as Record<string, unknown>;
    const name = readText(share.name, 32);
    if (!name) return [];
    const found: Found = {};
    for (const reward of REWARD_IDS) {
      const count = readCount((share.found as Record<string, unknown> | undefined)?.[reward]);
      if (count) found[reward] = count;
    }
    const won = readWon(share.won);
    const given = readItems(share.given).slice(0, MAX_DECLARED);
    const sent = readItems(share.sent).slice(0, MAX_DECLARED);
    return [[id, { name, found, dangers: readCount(share.dangers), ...(won ? { won } : {}), ...(given.length ? { given } : {}), ...(sent.length ? { sent } : {}), ...(isHealth(share.health) && share.health !== START_HEALTH ? { health: share.health } : {}) }]];
  }));
}

export function readTale(raw: unknown, now: number): readonly TaleEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries = raw.map((e) => readEntry(e, readText(e?.from, 200) || '?', now));
  return joinTales([], entries.filter((e): e is TaleEntry => !!e && isTale(e)));
}

/** Two parts of one story. The same array when nothing is new. */
export function joinTales(held: readonly TaleEntry[], more: readonly TaleEntry[]): readonly TaleEntry[] {
  const all = mergeEntries(held, more);
  if (all === held) return held;
  let size = 0;
  let first = all.length;
  while (first > 0 && (size += JSON.stringify(all[first - 1]).length) <= MAX_TALE_SIZE) first -= 1;
  return first ? all.slice(first) : all;
}

const bytesOf = (entry: LogEntry): number => new TextEncoder().encode(JSON.stringify(entry)).length;

/** The newest lines that fit in one message. */
export function newestPage(entries: readonly LogEntry[]): readonly LogEntry[] {
  let size = 0;
  let first = entries.length;
  while (first > 0 && (size += bytesOf(entries[first - 1])) <= PAGE_BYTES) first -= 1;
  return entries.slice(first);
}

/** Short enough for every heartbeat, and different when two devices hold different lines of a story. */
export function taleMark(tale: readonly TaleEntry[]): number {
  let mark = 0x811c9dc5;
  for (const char of tale.map((e) => e.id).sort().join(' ')) mark = Math.imul(mark ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return mark;
}

/** The story in parts small enough to send; always at least one, so a game without a story still travels. */
export function talePages(tale: readonly TaleEntry[]): TaleEntry[][] {
  const pages: TaleEntry[][] = [[]];
  let size = 0;
  for (const entry of tale) {
    const bytes = bytesOf(entry);
    if (size && size + bytes > PAGE_BYTES) { pages.push([]); size = 0; }
    pages[pages.length - 1].push(entry);
    size += bytes;
  }
  return pages;
}

export function readSave(raw: unknown, now: number): SavedGame | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const id = readText(s.id, 260);
  const dm = readText(s.dm, 32);
  if (!id || !dm || typeof s.at !== 'number' || !Number.isFinite(s.at) || s.at > now + MAX_AHEAD_MS) return null;
  const items = readDeclared(s.items);
  const opened = readOpened(s.opened);
  return {
    id, dm, at: s.at, over: s.over === true,
    places: readPlaces(s.places), shares: readShares(s.shares), tale: readTale(s.tale, now), ...(items.length ? { items } : {}), ...(opened ? { opened } : {}),
  };
}

export function readSaves(raw: unknown, now: number): readonly SavedGame[] {
  return (Array.isArray(raw) ? raw : []).reduce<readonly SavedGame[]>((held, s) => {
    const save = readSave(s, now);
    return save ? keepSave(held, save) : held;
  }, []);
}

/** Is a copy saved at `at` with `lines` lines of story worth asking for? */
export function wantsSave(saves: readonly SavedGame[], id: string, at: number, lines: number): boolean {
  const held = saves.find((s) => s.id === id);
  if (held) return at > held.at || (at === held.at && lines > held.tale.length);
  return saves.length < MAX_SAVES || at > saves[saves.length - 1].at;
}

/** Put a copy among the saves, newest first. Parts of the same copy are joined. */
export function keepSave(saves: readonly SavedGame[], save: SavedGame): readonly SavedGame[] {
  const held = saves.find((s) => s.id === save.id);
  if (held && held.at > save.at) return saves;
  let kept = save;
  if (held && held.at === save.at) {
    const tale = joinTales(held.tale, save.tale);
    if (tale === held.tale) return saves;
    kept = { ...held, tale };
  }
  return [kept, ...saves.filter((s) => s !== held)].sort((a, b) => b.at - a.at).slice(0, MAX_SAVES);
}

/**
 * The saves of an open page and those in storage, which other devices and tabs
 * write too. One that only one side still has was deleted on the other if both
 * had it when they were last the same (`seen`), and is new if they hadn't.
 * `mine` itself when nothing is new to it.
 */
export function joinSaves(mine: readonly SavedGame[], stored: readonly SavedGame[], seen: readonly SavedGame[]): readonly SavedGame[] {
  const stays = (s: SavedGame, other: readonly SavedGame[]) => other.some((o) => o.id === s.id) || !seen.some((o) => o.id === s.id && o.at === s.at);
  const left = mine.filter((s) => stays(s, stored));
  return stored.filter((s) => stays(s, mine))
    .reduce((held, s) => (wantsSave(held, s.id, s.at, s.tale.length) ? keepSave(held, s) : held), left.length === mine.length ? mine : left);
}

/** "23 Gold, 2 Skeleton Key", or an empty text. */
export const foundText = (found: Found): string =>
  REWARD_IDS.filter((r) => found[r]).map((r) => `${found[r]} ${REWARDS[r].label}`).join(', ');

/** Everything a player earned and still has: finds and gifts, less what they sent on, then what came from the vault. */
export function earnedText({ found, won, given, sent }: Pick<Share, 'found' | 'won' | 'given' | 'sent'>): string {
  const finds: Item[] = REWARD_IDS.map((r) => ({ name: REWARDS[r].label, quantity: found[r] ?? 0 }));
  const had = (given ?? []).reduce((list, i) => gainItem(list, i.name, i.quantity), finds);
  const left = (sent ?? []).reduce((list, i) => gainItem(list, i.name, -i.quantity), had);
  return [
    ...left.filter((i) => i.quantity > 0).map((i) => `${i.quantity} ${i.name}`),
    ...Object.values(won ?? {}).map((w) => amountText(amountOf(w.micros), w.ticker)),
  ].join(', ');
}

export const dangerText = (level: number): string => `Danger ${level} of ${MAX_DANGER}`;

/** The post a finished game leaves behind: the story, then what everyone earned. */
export function gamePostText(dm: string, tale: readonly TaleEntry[], shares: Shares): string {
  const everyone = Object.values(shares);
  const story = tale.map((e) => (e.kind === 'scene' ? `⚠️ ${dangerText(e.level)} for ${e.who}\n${e.text}` : e.text));
  const earned = everyone.map(({ name, found, won, given, sent, dangers }) => {
    const faced = dangers ? ` (faced ${dangers} ${dangers === 1 ? 'danger' : 'dangers'})` : '';
    return `• ${name}: ${earnedText({ found, won, given, sent }) || 'nothing this time'}${faced}`;
  });
  return [
    '🐉 A Roleplay adventure',
    `Told by Dragon-Master ${dm}`,
    ...story,
    ...(earned.length ? [`🎒 Earned along the way\n${earned.join('\n')}`] : []),
  ].join('\n\n');
}
