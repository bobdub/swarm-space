/** When this account last read each chat room (ms), the same on a member's own devices (`account/recordKinds.ts`). */
import { AccountValue } from '@/lib/account/accountValue';

type Reads = Record<string, number>;
/** An entry for each room, for the whole browser, as earlier releases kept them. */
const OLD_PREFIX = 'swarm-chat-last-read:';

export const chatReads = new AccountValue<Reads>({
  key: 'swarm-chat-reads',
  parse: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw as Reads).filter(([, at]) => Number.isFinite(at) && at > 0))
    : {}),
  legacy: () => {
    const old = Object.keys(localStorage).filter((key) => key.startsWith(OLD_PREFIX));
    if (old.length === 0) return undefined;
    const reads = old.map((key) => [key.slice(OLD_PREFIX.length), Number(localStorage.getItem(key)) || 0] as const);
    for (const key of old) localStorage.removeItem(key);
    return Object.fromEntries(reads.filter(([, at]) => at > 0));
  },
});
