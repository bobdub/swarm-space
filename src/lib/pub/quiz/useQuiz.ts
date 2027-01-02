/** Every quiz on the ledger, kept up to date, with everybody's name. */
import { useEffect, useState } from 'react';
import { coalesced } from '@/lib/utils/coalesced';
import { networkNow } from '@/lib/time/networkClock';
import { quizNights, type QuizNight } from './quizLedger';
import { entrantName } from './quizNames';

const NEWS = ['blockchain-transaction', 'swarm-block-mined'];

export interface QuizBook { nights: Map<number, QuizNight>; names: Record<string, string>; ready: boolean; now: number }

export function useQuiz(everyMs = 30_000): QuizBook {
  const [book, setBook] = useState<QuizBook>(() => ({ nights: new Map(), names: {}, ready: false, now: networkNow() }));
  useEffect(() => {
    let alive = true;
    const read = coalesced('quantum quiz', async () => {
      const { getSwarmChain } = await import('@/lib/blockchain/chain');
      const chain = getSwarmChain();
      await chain.whenReady();
      const nights = quizNights([...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()]);
      const people = new Map([...nights.values()].flatMap((n) => [...n.entrants.values(), ...(n.topicBy ? [{ key: n.topicBy }] : [])]).map((e) => [e.key, e]));
      const names = Object.fromEntries(await Promise.all([...people.values()].map(async (e) => [e.key, await entrantName(e)] as const)));
      if (alive) setBook({ nights, names, ready: true, now: networkNow() });
    });
    const again = () => void read();
    again();
    for (const name of NEWS) window.addEventListener(name, again);
    const timer = window.setInterval(again, everyMs);
    return () => {
      alive = false;
      for (const name of NEWS) window.removeEventListener(name, again);
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return book;
}
