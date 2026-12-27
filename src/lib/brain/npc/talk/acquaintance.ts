/**
 * acquaintance — how well a villager and this player know each other.
 *
 * Two smooth values from 0 to 1 per (villager, account). `npc` is how well
 * the villager knows the player: it rises with what the player says. `player`
 * is how well the player knows the villager: it rises with what they have
 * heard from it, and with time spent beside it. So the two can differ. Both
 * ease back towards 0 while the player is away.
 *
 * Kept on this device, for this account, and never sent.
 */
import { AccountValue } from '@/lib/account/accountValue';
import type { PersonalitySeed } from '../npcTypes';

export interface Acquaintance {
  /** How well the villager knows the player, as of `at`. */
  npc: number;
  /** How well the player knows the villager, as of `at`. */
  player: number;
  /** When both values were last worked out (epoch ms). */
  at: number;
  /** When they last spoke (epoch ms); 0 when they never have. */
  spokeAt: number;
  /** What the villager was doing then (`NpcActivity.key`). */
  spokeWhile: string;
}

export type Familiarity = 'cold' | 'mid' | 'high';

export const MID_FROM = 0.3;
export const HIGH_FROM = 0.7;
const DAY_MS = 86_400_000;
/** Days apart until the villager has half forgotten the player. A caring one remembers longer. */
const NPC_HALF_LIFE_DAYS = 10;
const PLAYER_HALF_LIFE_DAYS = 20;
/** The same conversation still: no second introduction, and nothing gained by greeting again. */
export const SAME_TALK_MS = 10 * 60_000;
/** Below this in both directions they are strangers again, and the entry is dropped. */
const FORGOTTEN = 0.005;

const NOBODY: Acquaintance = { npc: 0, player: 0, at: 0, spokeAt: 0, spokeWhile: '' };

type Book = Record<string, Acquaintance>;

const unit = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const time = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

const book = new AccountValue<Book>({
  key: 'brain.npcAcquaintance.v1',
  parse: (raw) => {
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw as Record<string, Partial<Acquaintance> | null>)
      .filter(([, e]) => !!e && typeof e === 'object')
      .map(([id, e]) => [id, {
        npc: unit(e!.npc), player: unit(e!.player), at: time(e!.at), spokeAt: time(e!.spokeAt),
        spokeWhile: typeof e!.spokeWhile === 'string' ? e!.spokeWhile : '',
      }]));
  },
});

/** A step towards 1: the closer they are, the less one more word adds. */
const rise = (x: number, rate: number): number => x + (1 - x) * Math.min(1, Math.max(0, rate));
const ease = (x: number, awayMs: number, halfLifeDays: number): number => x * 2 ** (-Math.max(0, awayMs) / (halfLifeDays * DAY_MS));

type Villager = { id: string; seed: PersonalitySeed };

/** Both values as they stand at `now`. */
export function acquaintanceWith(villager: Villager, now = Date.now()): Acquaintance {
  const kept = book.get()[villager.id];
  if (!kept) return { ...NOBODY, at: now };
  const away = now - kept.at;
  return {
    ...kept,
    npc: ease(kept.npc, away, NPC_HALF_LIFE_DAYS * (1 + 0.5 * villager.seed.empathy)),
    player: ease(kept.player, away, PLAYER_HALF_LIFE_DAYS),
    at: now,
  };
}

function save(villager: Villager, next: Acquaintance): void {
  book.set((now) => ({
    ...Object.fromEntries(Object.entries(now).filter(([id, e]) => id !== villager.id && (e.npc > FORGOTTEN || e.player > FORGOTTEN))),
    [villager.id]: next,
  }));
}

export function familiarityOf(value: number): Familiarity {
  return value >= HIGH_FROM ? 'high' : value >= MID_FROM ? 'mid' : 'cold';
}

/** They spoke less than ten minutes ago. */
export const stillTalking = (a: Acquaintance, now = Date.now()): boolean => a.spokeAt > 0 && Math.abs(now - a.spokeAt) < SAME_TALK_MS;

/** A warm villager takes to people sooner. */
const warmth = (villager: Villager): number => 1 + 0.4 * villager.seed.relationalWarmth;

/** The player walked up and began a conversation. */
export function recordGreeting(villager: Villager, doing: string, now = Date.now()): void {
  const a = acquaintanceWith(villager, now);
  const again = stillTalking(a, now);
  save(villager, {
    npc: again ? a.npc : rise(a.npc, 0.08 * warmth(villager)),
    player: again ? a.player : rise(a.player, 0.12),
    at: now, spokeAt: now, spokeWhile: doing,
  });
}

/** The player said something; `answered` when the villager had something to say to it. */
export function recordExchange(villager: Villager, doing: string, answered: boolean, now = Date.now()): void {
  const a = acquaintanceWith(villager, now);
  save(villager, {
    npc: rise(a.npc, 0.12 * warmth(villager)),
    player: rise(a.player, answered ? 0.12 : 0.03),
    at: now, spokeAt: now, spokeWhile: doing,
  });
}

/** Lingering teaches a player this much of a villager at most: a face, not a friend. */
const LINGER_LIMIT = 0.25;
const LINGER_PER_MINUTE = 0.04;

/** The player stood beside the villager for `seconds`. Only the player learns from it. */
export function recordLinger(villager: Villager, seconds: number, now = Date.now()): void {
  const a = acquaintanceWith(villager, now);
  if (a.player >= LINGER_LIMIT) return;
  save(villager, { ...a, player: Math.min(LINGER_LIMIT, rise(a.player, (LINGER_PER_MINUTE * seconds) / 60)) });
}
