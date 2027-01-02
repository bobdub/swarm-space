import { useEffect, useState } from 'react';
import { onAgentsChange } from '@/lib/agents/agentStore';
import type { CareView } from '@/lib/agents/citizenship/handoff';

const LOOK_MS = 30_000;

/** The signed-in caretaker's citizens, places, offers and coin. Null until it is read. */
export function useCareView(owner: string | undefined): CareView | null {
  const [view, setView] = useState<{ owner: string; care: CareView } | null>(null);
  useEffect(() => {
    if (!owner) return;
    let live = true;
    const load = () => {
      import('@/lib/agents/citizenship/handoff').then((m) => m.careView(owner)).then(
        (care) => { if (live) setView({ owner, care }); },
        (error) => console.warn('[citizenship] citizens could not be read', error),
      );
    };
    load();
    const stop = onAgentsChange(load);
    const every = setInterval(load, LOOK_MS);
    return () => { live = false; stop(); clearInterval(every); };
  }, [owner]);
  return view && view.owner === owner ? view.care : null;
}
