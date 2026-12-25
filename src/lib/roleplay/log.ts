/** Lines of the room's log: rolls, finds, the story, and what the Dragon-Master did with the game. */
import { isDie, type Die } from './dice';
import { isAssetId, isMicros, isTicker, MAX_VAULT_ASSETS, microsOf, type Sum } from './vaultPool';
import { isDirection, readFind, type Direction, type Find } from './squares';

const MAX_WON_LINES = 60;

export type NewEntry =
  /** `toward` is the way the roller hopes to step. */
  | { kind: 'roll'; sides: Die; value: number; toward?: Direction }
  /** The Dragon-Master's choice after a roll that left it to them. */
  | { kind: 'ruling'; who: string; moved: boolean }
  | { kind: 'story'; text: string }
  /** The Dragon-Master's scene for a danger somebody walked into. */
  | { kind: 'scene'; text: string; level: number; who: string }
  /** What a square held for the player `to`, whose piece entered it. */
  | ({ kind: 'square'; to: string; who: string } & Find)
  /** The vault is closed: what the players won, and what went back to the Dragon-Master. */
  | { kind: 'vault'; won: Array<Sum & { who: string }>; back: Sum[] }
  | { kind: 'start' | 'end' | 'save' | 'resume' };
export type LogEntry = { id: string; from: string; name: string; at: number } & NewEntry;
/** The lines a game's story is made of. */
export type TaleEntry = Extract<LogEntry, { kind: 'story' | 'scene' }>;

export const MAX_STORY_LENGTH = 1000;

export const readText = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const isTale = (e: LogEntry): e is TaleEntry => e.kind === 'story' || e.kind === 'scene';

const isAmount = (v: unknown): v is number => typeof v === 'number' && isMicros(microsOf(v));

function readSums(raw: unknown, max: number): Array<[Sum, Record<string, unknown>]> {
  return (Array.isArray(raw) ? raw : []).slice(0, max).flatMap((value) => {
    const s = (value ?? {}) as Record<string, unknown>;
    return isAmount(s.amount) && isTicker(s.ticker) ? [[{ amount: s.amount, ticker: s.ticker }, s] as [Sum, Record<string, unknown>]] : [];
  });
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
        ? { ...base, kind: 'roll', sides: e.sides, value: e.value as number, ...(isDirection(e.toward) ? { toward: e.toward } : {}) } : null;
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
    case 'start': case 'end': case 'save': case 'resume':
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
