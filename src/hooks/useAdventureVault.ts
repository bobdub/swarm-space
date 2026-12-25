import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UserMeta } from '@/lib/auth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { adventureVaultOf, type AdventureVault } from '@/lib/roleplay/adventureVault';
import type { VaultAsset } from '@/lib/roleplay/vaultPool';
import { subscribeHolds } from '@/lib/tokenHolds/holdStore';

const TRY_AGAIN_MS = 15_000;
const CREDIT_EVENTS = ['credits:transaction', 'credit-transaction'];

export interface VaultView {
  vault: AdventureVault;
  /** Empty until the ledger has been read. */
  pool: VaultAsset[];
  owed: number;
  problem: string;
  /** Something is left to win or take back. */
  filled: boolean;
}

/** This member's adventure vault, and its unpaid wins sent as soon as they can be. Null for a guest, who has no wallet. */
export function useAdventureVault(user: UserMeta): VaultView | null {
  const member = canUseMemberFeatures(user);
  const vault = useMemo(() => adventureVaultOf(user.id), [user.id]);
  const [state, setState] = useState<Omit<VaultView, 'vault'>>({ pool: [], owed: 0, problem: '', filled: false });
  const read = useCallback(() => {
    const next = { pool: vault.pool(), owed: vault.owed().length, problem: vault.problem() };
    setState((held) => {
      const full = { ...next, filled: next.pool.some((a) => a.left > 0) };
      return JSON.stringify(full) === JSON.stringify(held) ? held : full;
    });
  }, [vault]);

  useEffect(() => {
    if (!member) return;
    let live = true;
    const offs: Array<() => void> = [];
    void vault.ready().then(() => {
      if (!live) return;
      read();
      const refresh = () => { void vault.refresh(); };
      const settle = () => { if (vault.owed().length) void vault.settle(); };
      settle();
      // Some ways of spending Credits announce nothing, so the balance is also read again on the timer.
      const again = window.setInterval(() => { refresh(); settle(); }, TRY_AGAIN_MS);
      for (const event of CREDIT_EVENTS) window.addEventListener(event, refresh);
      offs.push(vault.subscribe(read), subscribeHolds(read),
        () => window.clearInterval(again), () => { for (const event of CREDIT_EVENTS) window.removeEventListener(event, refresh); });
    }).catch((err) => console.warn('[Roleplay] The vault could not be read', err));
    return () => { live = false; offs.forEach((off) => off()); };
  }, [member, vault, read]);

  return useMemo(() => (member ? { vault, ...state } : null), [member, vault, state]);
}
