/**
 * The games going on, as someone choosing one hears of them from outside.
 *
 * They ask everyone (`peek`), and each table answers through one of its
 * players with a card: who runs it, how far it is and how many play. A table
 * of an older version of the app answers with its Dragon-Master's whole
 * record instead, and only from the first room. Nothing here is believed
 * further than the list it is shown in.
 */
import { cleanName } from './character';
import { isRoleplayRoom, ROLEPLAY_ROOM_ID } from './roleplayPath';
import { phaseIn, seatedDm, type Phase } from './roleplayTable';
import { MAX_PEOPLE } from './savedGame';

/** A table's answer to someone choosing a game. */
export interface TableCard { t: 'table'; dm: string | null; host: string; phase: Phase | null; players: number }

export interface OpenTable {
  roomId: string;
  /** Who told of it. */
  from: string;
  /** The Dragon-Master's character, if one is at the table. */
  dm: string | null;
  /** The character of whoever answered. */
  host: string;
  phase: Phase | null;
  /** Null from an older version, which doesn't say. */
  players: number | null;
  at: number;
}

const MAX_TABLES = 30;
/** Asked every 5 seconds: a table that missed this many answers is over, or out of reach. */
export const TABLE_GONE_MS = 20_000;
/** An older Dragon-Master is only heard when their record goes round, about once a minute from a hidden tab. */
const OLD_TABLE_GONE_MS = 75_000;
const PHASES: readonly unknown[] = ['waiting', 'live', 'ended'];

const goneAfter = (table: OpenTable): number => (table.players === null ? OLD_TABLE_GONE_MS : TABLE_GONE_MS);
const isFresh = (table: OpenTable, now: number): boolean => now - table.at <= goneAfter(table);

function readCard(raw: Record<string, unknown>): Pick<OpenTable, 'dm' | 'host' | 'phase' | 'players'> | null {
  const host = typeof raw.host === 'string' ? cleanName(raw.host) : '';
  const dm = typeof raw.dm === 'string' ? cleanName(raw.dm) : '';
  const { players } = raw;
  if (!host || !Number.isInteger(players) || (players as number) < 1 || (players as number) > MAX_PEOPLE) return null;
  return { dm: dm || null, host, phase: PHASES.includes(raw.phase) ? raw.phase as Phase : null, players: players as number };
}

/** One table for a room, and one for a device, which is only ever at one. */
function put(tables: readonly OpenTable[], table: OpenTable): OpenTable[] {
  const at = tables.findIndex((t) => t.roomId === table.roomId);
  const others = tables.filter((t, i) => i === at || t.from !== table.from);
  const kept = at < 0 ? [...others, table] : others.map((t) => (t.roomId === table.roomId ? table : t));
  return kept.slice(-MAX_TABLES);
}

/** The list after a game message was heard. The same list when it says nothing of a table. */
export function hearTable(tables: OpenTable[], roomId: string, from: string, raw: unknown, now: number): OpenTable[] {
  if (!isRoleplayRoom(roomId) || !raw || typeof raw !== 'object') return tables;
  const message = raw as Record<string, unknown>;
  if (message.t === 'table') {
    const card = readCard(message);
    return card ? put(tables, { roomId, from, ...card, at: now }) : tables;
  }
  if (message.t !== 'me' || roomId !== ROLEPLAY_ROOM_ID) return tables;
  const held = tables.find((t) => t.roomId === roomId);
  // A card says more, and the same Dragon-Master sends both.
  if (held && held.players !== null && isFresh(held, now)) return tables;
  const name = seatedDm(from, raw);
  if (name) return put(tables, { roomId, from, dm: name, host: name, phase: phaseIn(raw), players: null, at: now });
  // The same person, no longer in the seat.
  return name === null && held?.from === from ? tables.filter((t) => t !== held) : tables;
}

/** Without the tables nobody has answered for in a while. The same list when all are still heard. */
export function freshTables(tables: OpenTable[], now: number): OpenTable[] {
  return tables.every((t) => isFresh(t, now)) ? tables : tables.filter((t) => isFresh(t, now));
}

/** Whoever answered for a table left its room: the next answer says who is still there. */
export function withoutTeller(tables: OpenTable[], roomId: string, peerId: string): OpenTable[] {
  return tables.some((t) => t.roomId === roomId && t.from === peerId) ? tables.filter((t) => t.roomId !== roomId || t.from !== peerId) : tables;
}

/** What to call a table in the list. */
export const tableName = (table: Pick<OpenTable, 'dm' | 'host'>): string => `${table.dm ?? table.host}’s game`;

/** How a table stands, in a few words. */
export function tableState({ dm, phase, players }: Pick<OpenTable, 'dm' | 'phase' | 'players'>): string {
  return [
    players === null ? '' : players === 1 ? '1 player' : `${players} players`,
    phase === 'live' ? 'playing now' : phase === 'ended' ? 'between games' : 'gathering',
    dm ? '' : 'no Dragon-Master yet',
  ].filter(Boolean).join(' · ');
}
