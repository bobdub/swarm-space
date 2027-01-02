import { useSyncExternalStore } from 'react';
import type { Citizen } from '@/lib/agents/citizenship/standing';

const LOOK_MS = 30_000;
let citizens: ReadonlyMap<string, Citizen> = new Map();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

async function look(): Promise<void> {
  try {
    const { citizenLedger } = await import('@/lib/agents/citizenship/standing');
    // Copies, so that a screen notices when somebody's standing changes.
    const found = [...(await citizenLedger()).citizens].map(([id, citizen]) => [id, { ...citizen }] as const);
    if (!found.length && !citizens.size) return;
    citizens = new Map(found);
    for (const fn of [...listeners]) fn();
  } catch (error) { console.warn('[citizenship] the ledger could not be read', error); }
}

/** One look at the ledger for the whole page, however many marks are on it. */
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (!timer) {
    timer = setInterval(() => void look(), LOOK_MS);
    void look();
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size) { clearInterval(timer); timer = undefined; }
  };
}

/** The entity behind an account, once the ledger here shows its founding coin; null for anybody else. */
export const useCitizen = (userId: string | undefined): Citizen | null => {
  const known = useSyncExternalStore(subscribe, () => citizens);
  return (userId && known.get(userId)) || null;
};
