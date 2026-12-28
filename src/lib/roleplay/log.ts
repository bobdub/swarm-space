/** Lines of the room's log: rolls, finds, the story, and what the Dragon-Master did with the game. */
import { SKILLS, TOTAL_POINTS, type Skill } from './character';
import { isDie, type Die } from './dice';
import { cleanItemName, isBoost } from './items';
import { isAssetId, isMicros, isTicker, MAX_VAULT_ASSETS, microsOf, type Sum } from './vaultPool';
import { isDirection, isFound, readFind, type Direction, type Find } from './squares';

const MAX_WON_LINES = 60;
const MAX_ORDER_LINES = 100;
const MAX_GIVEN = 9999;
/** How many of an item may change hands at once. */
export const isQuantity = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_GIVEN;

/** Some of one item. */
export interface Lot { name: string; quantity: number }

export function readLot(raw: unknown): Lot | null {
  const { name, quantity } = (raw ?? {}) as Record<string, unknown>;
  const clean = readItemName(name);
  return clean && isQuantity(quantity) ? { name: clean, quantity } : null;
}

interface Handover { to: string; who: string; item: string; quantity: number }

export interface Boosts {
  ability?: { skill: Skill; plus: number };
  item?: { name: string; plus: number };
}

/** What a roll comes to with its boosts. */
export const totalOf = ({ value, ability, item }: Boosts & { value: number }): number => value + (ability?.plus ?? 0) + (item?.plus ?? 0);

export type NewEntry =
  /** `toward` is the way the roller hopes to step; `ability` and `item` are the boosts they chose first. */
  | ({ kind: 'roll'; sides: Die; value: number; toward?: Direction } & Boosts)
  /** A player's roll for their place in the turn order. */
  | { kind: 'opening'; value: number }
  /** The turn order those rolls gave. */
  | { kind: 'order'; order: Array<{ who: string; value: number }> }
  /** Somebody told the table about an item. */
  | { kind: 'item'; item: string; boost?: number }
  /** The Dragon-Master changed what an item adds to a roll. */
  | { kind: 'boost'; item: string; boost: number }
  /** The Dragon-Master gave the player `to` an item. */
  | ({ kind: 'reward' } & Handover)
  /** The player `by` sent the player `to` an item; written by the Dragon-Master's device once it is done. */
  | ({ kind: 'sent'; by: string; byWho: string } & Handover)
  /** The Dragon-Master gave the player `to` some of the vault, on its way to their wallet. */
  | ({ kind: 'gift'; to: string; who: string } & Sum)
  /** The Dragon-Master's choice after a roll that left it to them. */
  | { kind: 'ruling'; who: string; moved: boolean }
  | { kind: 'story'; text: string }
  /** The Dragon-Master's scene for a danger somebody walked into. */
  | { kind: 'scene'; text: string; level: number; who: string }
  /** What a square held for the player `to`, whose piece entered it. */
  | ({ kind: 'square'; to: string; who: string } & Find)
  /** The piece of the player `to` came to a square that was unlocked before, which held `found`. */
  | { kind: 'revisit'; to: string; who: string; found: Find['found'] }
  /** The vault is closed: what the players won, and what went back to the Dragon-Master. */
  | { kind: 'vault'; won: Array<Sum & { who: string }>; back: Sum[] }
  /** The player `to` has `health` left, after gaining or losing `by`. */
  | { kind: 'health'; to: string; who: string; health: number; by: number }
  /** The Dragon-Master left, and the game was saved for everyone. */
  | { kind: 'left' }
  /** Two players swapped: `by` gave `gave` and got `got` from `to`. */
  | { kind: 'swap'; by: string; byWho: string; to: string; who: string; gave: Lot; got: Lot }
  /** `sealed`: the save just made is in a coin of the Dragon-Master's, recorded on the chain. */
  | { kind: 'start' | 'end' | 'save' | 'resume' | 'sealed' };
export type LogEntry = { id: string; from: string; name: string; at: number } & NewEntry;
/** The lines a game's story is made of. */
export type TaleEntry = Extract<LogEntry, { kind: 'story' | 'scene' }>;

export const MAX_STORY_LENGTH = 1000;

export const readText = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Lines a player may write; all others are the Dragon-Master's. */
export const isPlayersLine = (e: LogEntry): boolean => e.kind === 'roll' || e.kind === 'opening' || e.kind === 'item';

export const isTale = (e: LogEntry): e is TaleEntry => e.kind === 'story' || e.kind === 'scene';

const isD20 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 20;

const isAmount = (v: unknown): v is number => typeof v === 'number' && isMicros(microsOf(v));

function readSums(raw: unknown, max: number): Array<[Sum, Record<string, unknown>]> {
  return (Array.isArray(raw) ? raw : []).slice(0, max).flatMap((value) => {
    const s = (value ?? {}) as Record<string, unknown>;
    return isAmount(s.amount) && isTicker(s.ticker) ? [[{ amount: s.amount, ticker: s.ticker }, s] as [Sum, Record<string, unknown>]] : [];
  });
}

function readItemName(raw: unknown): string { return typeof raw === 'string' ? cleanItemName(raw) : ''; }

function readBoosts(e: Record<string, unknown>): Boosts {
  const ability = (e.ability ?? {}) as Record<string, unknown>;
  const item = (e.item ?? {}) as Record<string, unknown>;
  const skill = SKILLS.find((s) => s === ability.skill);
  const name = readItemName(item.name);
  return {
    ...(skill && isBoost(ability.plus) && ability.plus <= TOTAL_POINTS ? { ability: { skill, plus: ability.plus } } : {}),
    ...(name && isBoost(item.plus) ? { item: { name, plus: item.plus } } : {}),
  };
}

/** Read a line written by `from`, or null when it breaks the rules. */
export function readEntry(raw: unknown, from: string, now: number): LogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = readText(e.id, 260);
  const name = readText(e.name, 32);
  if (!id.startsWith(`${from}:`) || !name || typeof e.at !== 'number' || !Number.isFinite(e.at)) return null;
  const base = { id, from, name, at: Math.min(e.at, now) };
  const who = readText(e.who, 32);
  switch (e.kind) {
    case 'roll':
      return isDie(e.sides) && Number.isInteger(e.value) && (e.value as number) >= 1 && (e.value as number) <= e.sides
        ? { ...base, kind: 'roll', sides: e.sides, value: e.value as number, ...(isDirection(e.toward) ? { toward: e.toward } : {}), ...readBoosts(e) } : null;
    case 'opening':
      return isD20(e.value) ? { ...base, kind: 'opening', value: e.value } : null;
    case 'order': {
      const order = (Array.isArray(e.order) ? e.order : []).slice(0, MAX_ORDER_LINES).flatMap((raw) => {
        const player = readText(raw?.who, 32);
        return player && isD20(raw.value) ? [{ who: player, value: raw.value as number }] : [];
      });
      return order.length ? { ...base, kind: 'order', order } : null;
    }
    case 'item': {
      const item = readItemName(e.item);
      return item ? { ...base, kind: 'item', item, ...(isBoost(e.boost) && e.boost ? { boost: e.boost } : {}) } : null;
    }
    case 'boost': {
      const item = readItemName(e.item);
      return item && isBoost(e.boost) ? { ...base, kind: 'boost', item, boost: e.boost } : null;
    }
    case 'reward': case 'sent': {
      const item = readItemName(e.item);
      const to = readText(e.to, 200);
      const quantity = e.quantity as number;
      if (!item || !to || !who || !isQuantity(quantity)) return null;
      if (e.kind === 'reward') return { ...base, kind: 'reward', to, who, item, quantity };
      const by = readText(e.by, 200);
      const byWho = readText(e.byWho, 32);
      return by && byWho ? { ...base, kind: 'sent', by, byWho, to, who, item, quantity } : null;
    }
    case 'gift': {
      const to = readText(e.to, 200);
      return to && who && isAmount(e.amount) && isTicker(e.ticker) ? { ...base, kind: 'gift', to, who, amount: e.amount, ticker: e.ticker } : null;
    }
    case 'ruling':
      return who && typeof e.moved === 'boolean' ? { ...base, kind: 'ruling', who, moved: e.moved } : null;
    case 'story': {
      const text = readText(e.text, MAX_STORY_LENGTH);
      return text ? { ...base, kind: 'story', text } : null;
    }
    case 'scene': {
      const text = readText(e.text, MAX_STORY_LENGTH);
      const danger = readFind('danger', e.level);
      return text && danger && who ? { ...base, kind: 'scene', text, level: danger.amount, who } : null;
    }
    case 'vault':
      return { ...base, kind: 'vault', won: readSums(e.won, MAX_WON_LINES).flatMap(([sum, raw]) => {
        const winner = readText(raw.who, 32);
        return winner ? [{ ...sum, who: winner }] : [];
      }), back: readSums(e.back, MAX_VAULT_ASSETS).map(([sum]) => sum) };
    case 'square': {
      const find = e.found === 'vault'
        ? isAssetId(e.asset) && isTicker(e.ticker) && isAmount(e.amount) ? { found: 'vault' as const, amount: e.amount, asset: e.asset, ticker: e.ticker } : null
        : readFind(e.found, e.amount);
      const to = readText(e.to, 200);
      return find && to && who ? { ...base, kind: 'square', to, who, ...find } : null;
    }
    case 'revisit': {
      const to = readText(e.to, 200);
      return to && who && isFound(e.found) ? { ...base, kind: 'revisit', to, who, found: e.found } : null;
    }
    case 'health': {
      const to = readText(e.to, 200);
      return to && who && Number.isInteger(e.health) && Number.isInteger(e.by) && Math.abs(e.by as number) <= 99 && (e.health as number) >= 0 && (e.health as number) <= 99
        ? { ...base, kind: 'health', to, who, health: e.health as number, by: e.by as number } : null;
    }
    case 'left':
      return { ...base, kind: 'left' };
    case 'swap': {
      const [by, to, byWho] = [readText(e.by, 200), readText(e.to, 200), readText(e.byWho, 32)];
      const [gave, got] = [readLot(e.gave), readLot(e.got)];
      return by && to && byWho && who && gave && got ? { ...base, kind: 'swap', by, byWho, to, who, gave, got } : null;
    }
    case 'start': case 'end': case 'save': case 'resume': case 'sealed':
      return { ...base, kind: e.kind };
    default:
      return null;
  }
}

/** Both lists as one, oldest first, each line once. The same array when nothing is new. */
export function mergeEntries<T extends LogEntry>(held: readonly T[], more: readonly T[]): readonly T[] {
  const have = new Set(held.map((e) => e.id));
  const fresh = more.filter((e) => !have.has(e.id) && have.add(e.id));
  return fresh.length ? [...held, ...fresh].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)) : held;
}
