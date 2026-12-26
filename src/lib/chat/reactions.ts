/**
 * Emoji reactions to chat messages.
 *
 * A reaction travels as an ordinary chat line that names the message it is
 * for, so it goes wherever chat goes: relays, history for latecomers, private
 * rooms and sealed direct messages. This release never shows it as a line; an
 * older one shows the emoji. The newest say of each person for each emoji
 * stands, so taking one back is a line too.
 */
export interface Reaction { target: string; emoji: string; on: boolean }

export interface SaidReaction extends Reaction {
  /** The line's own id, to settle two at the same moment alike everywhere. */
  id: string;
  ts: number;
  userId: string;
  name: string;
}

export interface ReactionTally { emoji: string; count: number; mine: boolean; names: string[] }

/** Different emoji one person can leave on one message. */
export const MAX_REACTIONS_EACH = 6;

const MARK = /^(\S{1,24}) \[\]\(swarm-reaction:(on|off)\.([A-Za-z0-9:_.%~-]{1,240})\)$/u;
const EMOJI = /^\p{Extended_Pictographic}(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f)*$/u;

const encodeId = (id: string) => encodeURIComponent(id).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);

export const reactionLine = ({ target, emoji, on }: Reaction): string =>
  `${emoji} [](swarm-reaction:${on ? 'on' : 'off'}.${encodeId(target)})`;

/** The reaction a line's text carries, or null when it is an ordinary message. */
export function readReaction(text: string): Reaction | null {
  const found = text.length < 320 && text.includes('swarm-reaction:') ? MARK.exec(text) : null;
  if (!found || !EMOJI.test(found[1]!)) return null;
  try { return { emoji: found[1]!, on: found[2] === 'on', target: decodeURIComponent(found[3]!) }; } catch { return null; }
}

export const supersedes = (next: { ts: number; id: string }, held: { ts: number; id: string } | undefined): boolean =>
  !held || next.ts > held.ts || (next.ts === held.ts && next.id > held.id);

/** By message, its reactions in the order they were first given. */
export function tallyReactions(said: readonly SaidReaction[], selfId: string | undefined): Map<string, ReactionTally[]> {
  const latest = new Map<string, SaidReaction>();
  for (const r of said) {
    const key = JSON.stringify([r.target, r.emoji, r.userId]);
    if (supersedes(r, latest.get(key))) latest.set(key, r);
  }
  const given = new Map<string, number>();
  const tallies = new Map<string, ReactionTally[]>();
  for (const r of [...latest.values()].filter((l) => l.on).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))) {
    const who = JSON.stringify([r.target, r.userId]);
    const already = given.get(who) ?? 0;
    if (already >= MAX_REACTIONS_EACH) continue;
    given.set(who, already + 1);
    const list = tallies.get(r.target) ?? [];
    if (!list.length) tallies.set(r.target, list);
    let tally = list.find((t) => t.emoji === r.emoji);
    if (!tally) list.push(tally = { emoji: r.emoji, count: 0, mine: false, names: [] });
    tally.count++;
    tally.mine ||= r.userId === selfId;
    tally.names.push(r.userId === selfId ? 'You' : r.name);
  }
  return tallies;
}
