import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { connectedShares, subscribeConnected } from '@/lib/hotbox/hotboxHost';
import { isOpen, listShares, type ListedShare } from '@/lib/hotbox/hotboxStore';
import { onSiteWork } from '@/lib/sites/draftChanges';

/** The member's open HotBox Shares, kept current across tabs, with a clock for the time left. */
export function useHotBoxShares(draftId?: string) {
  const account = useAuth().user?.id;
  const [shares, setShares] = useState<ListedShare[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const connected = useSyncExternalStore(subscribeConnected, connectedShares);

  useEffect(() => {
    let live = true;
    const load = () => listShares().then(
      (found) => { if (live) { setNow(Date.now()); setShares(found); } },
      (error) => console.warn('[hotbox] shares could not be read', error),
    );
    void load();
    const stop = onSiteWork((change) => { if (change.kind === 'shares') void load(); });
    return () => { live = false; stop(); };
  }, [account]);

  const ticking = shares.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  return { shares: shares.filter((share) => isOpen(share, now) && (!draftId || share.draftId === draftId)), now, connected };
}
