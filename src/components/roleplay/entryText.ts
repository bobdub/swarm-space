import type { LogEntry } from '@/lib/roleplay/log';
import { dangerText } from '@/lib/roleplay/savedGame';
import { amountText } from '@/lib/roleplay/vaultPool';
import { REWARDS, type Find } from '@/lib/roleplay/squares';

const nameFor = (e: LogEntry, selfId: string) => (e.from === selfId ? 'You' : e.name);

/** News about an item, as one sentence. */
export function itemText(e: Extract<LogEntry, { kind: 'item' | 'boost' | 'reward' | 'gift' | 'sent' | 'swap' }>, selfId: string): string {
  if (e.kind === 'item') return `${nameFor(e, selfId)} added a new item: ${e.item}${e.boost ? ` (+${e.boost})` : ''}`;
  if (e.kind === 'boost') return e.boost ? `${e.item} now adds +${e.boost} to a roll` : `${e.item} no longer adds to a roll`;
  if (e.kind === 'swap') {
    const lot = (l: { name: string; quantity: number }) => `${l.quantity} ${l.name}`;
    return `${e.by === selfId ? 'You' : e.byWho} swapped ${lot(e.gave)} for ${e.to === selfId ? 'your' : `${e.who}'s`} ${lot(e.got)}`;
  }
  if (e.kind === 'gift') return `${nameFor(e, selfId)} gave ${e.to === selfId ? 'you' : e.who} ${amountText(e.amount, e.ticker)} from the vault!`;
  if (e.kind === 'sent') return `${e.by === selfId ? 'You' : e.byWho} sent ${e.to === selfId ? 'you' : e.who} ${e.quantity} ${e.item}`;
  return `${nameFor(e, selfId)} gave ${e.to === selfId ? 'you' : e.who} ${e.quantity} ${e.item}`;
}

/** A change of health, as one sentence. */
export function healthText(e: Extract<LogEntry, { kind: 'health' }>, selfId: string): string {
  return `${e.to === selfId ? 'You' : e.who} ${e.by < 0 ? 'lost' : 'gained'} ${Math.abs(e.by)} health (${e.by < 0 ? `${e.health} left` : `now ${e.health}`})`;
}

/** What a square held, as one sentence. */
export function findText(e: Extract<LogEntry, { kind: 'square' }>, selfId: string): string {
  const who = e.to === selfId ? 'You' : e.who;
  if (e.found === 'empty') return `${who} found only water`;
  if (e.found === 'vault') return `${who} won ${amountText(e.amount, e.ticker)} from the vault!`;
  if (e.found === 'danger') return `${who} walked into danger! ${dangerText(e.amount)}`;
  return `${who} found ${e.amount} ${REWARDS[e.found].label}`;
}

const placeName = (found: Find['found']): string =>
  (found === 'empty' ? 'water' : found === 'danger' ? 'danger' : found === 'vault' ? 'a vault reward' : REWARDS[found].label);

/** A piece back on a square unlocked before. */
export function revisitText(e: Extract<LogEntry, { kind: 'revisit' }>, selfId: string): string {
  return `${e.to === selfId ? 'You' : e.who} came to a square already unlocked (${placeName(e.found)})`;
}
