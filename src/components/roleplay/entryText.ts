import type { LogEntry } from '@/lib/roleplay/log';
import { dangerText } from '@/lib/roleplay/savedGame';
import { amountText } from '@/lib/roleplay/vaultPool';
import { REWARDS } from '@/lib/roleplay/squares';

/** What a square held, as one sentence. */
export function findText(e: Extract<LogEntry, { kind: 'square' }>, selfId: string): string {
  const who = e.to === selfId ? 'You' : e.who;
  if (e.found === 'empty') return `${who} stepped on an empty square`;
  if (e.found === 'vault') return `${who} won ${amountText(e.amount, e.ticker)} from the vault!`;
  if (e.found === 'danger') return `${who} walked into danger! ${dangerText(e.amount)}`;
  return `${who} found ${e.amount} ${REWARDS[e.found].label}`;
}
