/** What the screens read: the hold records and the ledger behind them, read again whenever either changes. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { isOnlinePlay, subscribePlayMode } from '@/lib/world/playMode';
import { get } from '@/lib/store';
import type { LedgerView } from './holdLedger';
import { holdsVersion, hydrateHolds, subscribeHolds } from './holdStore';

export function useHolds<T>(read: (ledger: LedgerView) => T): T {
  const version = useSyncExternalStore(subscribeHolds, holdsVersion);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.all([hydrateHolds(), getSwarmChain().whenReady()]).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` and `ready` say when to read again
  return useMemo(() => read(getSwarmChain()), [read, version, ready]);
}

export const useOnline = () => useSyncExternalStore(subscribePlayMode, isOnlinePlay);

/** A member's name as this device knows it. */
export function useMemberName(userId: string): string {
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    void get<{ displayName?: string; username?: string }>('users', userId)
      .then((u) => { if (live) setName(u?.displayName?.trim() || (u?.username?.trim() ? `@${u.username}` : '')); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [userId]);
  return name || `User ${userId.slice(0, 8)}`;
}
