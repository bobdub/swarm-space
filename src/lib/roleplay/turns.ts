/**
 * Whose turn it is. When a game starts every player rolls once; the highest
 * goes first and the rest follow in descending order. Whoever joins later is
 * last. The Dragon-Master has no turn. Kept in the game record, so only the
 * DM's device changes it.
 */
export interface Turns {
  /** Opening rolls, in the order they came, until the order is settled. */
  rolls: Record<string, number>;
  /** Peer ids, first to roll first; empty while the opening rolls are on. */
  order: string[];
  /** Whose turn it is. */
  at: string;
  /** Goes up whenever the turn passes. */
  n: number;
}

const MAX_TURNS = 100;
const isId = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 200;

export const openTurns = (last: Turns | null): Turns => ({ rolls: {}, order: [], at: '', n: (last?.n ?? 0) + 1 });

export const isOpening = (turns: Turns): boolean => turns.order.length === 0;

/** Null for a game led by an app from before turns: there everyone rolls when they like. */
export function readTurns(raw: unknown): Turns | null {
  if (!raw || typeof raw !== 'object') return null;
  const { rolls, order, at, n } = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(n) || !Array.isArray(order)) return null;
  return {
    rolls: Object.fromEntries(Object.entries(rolls && typeof rolls === 'object' ? rolls : {}).slice(0, MAX_TURNS)
      .filter(([id, v]) => isId(id) && Number.isInteger(v) && v >= 1 && v <= 20)),
    order: [...new Set(order.filter(isId))].slice(0, MAX_TURNS),
    at: isId(at) ? at : '',
    n: n as number,
  };
}

/** The next one after `after` who is in the room; `after` again when nobody else is. */
function following(order: readonly string[], after: string, present: readonly string[]): string {
  const from = order.indexOf(after) + 1;
  return [...order.slice(from), ...order.slice(0, from)].find((id) => present.includes(id)) ?? '';
}

export const passTurn = (turns: Turns, present: readonly string[]): Turns =>
  ({ ...turns, at: following(turns.order, turns.at, present), n: turns.n + 1 });

/** Highest opening roll first; of two the same, the earlier. Anyone in the room who has not rolled comes last. */
export function settleOrder(turns: Turns, present: readonly string[]): Turns {
  const rolled = Object.entries(turns.rolls).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const order = [...rolled, ...present.filter((id) => !rolled.includes(id))];
  return { rolls: {}, order, at: following(order, '', present), n: turns.n + 1 };
}

/** The turns once these players (never the Dragon-Master `dm`) are in the room. The same object when nothing changes. */
export function tendTurns(turns: Turns, present: readonly string[], dm: string): Turns {
  if (isOpening(turns)) {
    if (dm in turns.rolls) {
      const { [dm]: _dm, ...rolls } = turns.rolls;
      return tendTurns({ ...turns, rolls }, present, dm);
    }
    return present.length && present.every((id) => id in turns.rolls) ? settleOrder(turns, present) : turns;
  }
  const late = present.filter((id) => !turns.order.includes(id));
  const here = present.includes(turns.at);
  if (!late.length && !turns.order.includes(dm) && (here || !present.length)) return turns;
  let order = [...turns.order, ...late];
  const at = here ? turns.at : following(order, turns.at, present);
  order = order.filter((id) => id !== dm);
  // Those who left keep their place for a return, while there is room.
  if (order.length > MAX_TURNS) order = order.filter((id) => present.includes(id));
  return { ...turns, order, at, n: at === turns.at ? turns.n : turns.n + 1 };
}
