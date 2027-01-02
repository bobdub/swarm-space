import { useEffect } from 'react';
import { useP2PContext } from '@/contexts/P2PContext';
import type { DeskAnswer, DeskAsk } from '@/lib/apps/deskShares';

/** Mounted once: answers the Publishing Desk of Swarm Browser from whatever page is open. */
export function DeskShares(): null {
  const { broadcastPost, announceContent } = useP2PContext();

  useEffect(() => {
    const onAsk = (event: Event) => {
      const { ask, answer } = (event as CustomEvent<{ ask: DeskAsk; answer: (given: DeskAnswer | { unclear: true }) => void }>).detail ?? {};
      if (!ask || typeof answer !== 'function') return;
      event.preventDefault();
      import('@/lib/apps/deskShares')
        .then(({ answerDesk }) => answerDesk(ask, { broadcastPost, announceContent }))
        .then(answer, (error) => {
          console.error('[Desk] No answer', error);
          answer({ unclear: true });
        });
    };
    window.addEventListener('swarm:desk', onAsk);
    return () => window.removeEventListener('swarm:desk', onAsk);
  }, [announceContent, broadcastPost]);

  return null;
}
