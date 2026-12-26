import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { arcadeMesh, dialHost } from '@/lib/arcade/arcadeMesh';
import { getCopy, getOwnGame, listReceipts, subscribeArcade, type Receipt } from '@/lib/arcade/arcadeStore';
import { CopyLink, type CopiedGame, type LinkState, type Wanted } from '@/lib/arcade/copyLink';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';

export interface Playable { html: string; hash: string; title?: string; authorName?: string; /** Whose copy it is: null for one of a free game. */ owner: string | null }

/** The copy of a game that this account can play here: its own, one it bought or a free one. Null without one, undefined until read. */
export function usePlayable(address: string, me: string | undefined): Playable | null | undefined {
  const [found, setFound] = useState<{ for: string; copy: Playable | null } | null>(null);
  const key = `${address}|${me ?? ''}`;
  useEffect(() => {
    let live = true;
    const read = async () => {
      const copy = await getOwnGame(address, me) ?? await getCopy(address, me) ?? null;
      if (live) setFound((was) => (was?.for === key && was.copy?.hash === copy?.hash ? was : { for: key, copy }));
    };
    const load = () => void read().catch((error) => {
      console.warn('[arcade] a game could not be read', error);
      if (live) setFound({ for: key, copy: null });
    });
    load();
    const stop = subscribeArcade(load);
    return () => { live = false; stop(); };
  }, [address, me, key]);
  return found?.for === key ? found.copy : undefined;
}

/** What this account bought, or is buying here, whether or not the copy came to this device. */
export function useReceipts(me: string | undefined): Receipt[] {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  useEffect(() => {
    if (!me) { setReceipts([]); return; }
    let live = true;
    const load = () => void listReceipts(me).then((next) => { if (live) setReceipts(next); }, (error) => console.warn('[arcade] receipts could not be read', error));
    load();
    const stop = subscribeArcade(load);
    return () => { live = false; stop(); };
  }, [me]);
  return receipts;
}

const nothing = () => () => { /* no link to listen to */ };

/** The link that brings one game here, once `begin` says what is wanted. */
export function useCopyLink(game: CopiedGame | null, me: string | undefined) {
  const [link, setLink] = useState<{ link: CopyLink; wanted: Wanted['want'] } | null>(null);
  const state = useSyncExternalStore<LinkState | null>(link?.link.subscribe ?? nothing, () => link?.link.getState() ?? null);

  const begin = useCallback((wanted: Wanted) => {
    if (!game) return;
    // Peers only meet somebody who has at least a guest's name.
    if (!me) void ensureGuestIdentity();
    setLink({ link: new CopyLink(game, wanted, me, arcadeMesh()), wanted: wanted.want });
  }, [game, me]);

  const host = game?.copy.host;
  useEffect(() => {
    if (!link || !host) return;
    link.link.start();
    const stopDialling = dialHost(host);
    return () => { link.link.stop(); stopDialling(); };
  }, [link, host]);

  // Another account, or a new version: what was under way is no longer what is wanted.
  useEffect(() => () => setLink(null), [me, game?.address, game?.copy.hash]);

  return { state, wanted: link?.wanted ?? null, begin, fetch: () => link?.link.fetch(), stop: () => setLink(null) };
}
