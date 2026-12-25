import { useCallback, useEffect, useState } from 'react';
import { EMPTY_BAG, openBag, readBags, type Bags } from '@/lib/roleplay/bag';
import { readItems, type Item } from '@/lib/roleplay/items';
import type { Found } from '@/lib/roleplay/savedGame';
import { keep, loadKept, loadSaved } from '@/lib/roleplay/sessionSave';

const NOTHING: Found = {};

/** This player's items in the game being played. Finds go in by themselves, whichever tab is open. */
export function useBag(userId: string, gameId: string, found: Found = NOTHING): { items: Item[]; change: (edit: (items: Item[]) => Item[]) => void } {
  const [bags, setBags] = useState<Bags>(() => {
    const kept = loadKept('bags', userId);
    // Items used to live in the tab only.
    return kept ? readBags(kept) : { '': { items: readItems(loadSaved('items', userId)), taken: {} } };
  });
  useEffect(() => setBags((held) => openBag(held, gameId, found)), [gameId, found]);
  useEffect(() => { keep('bags', userId, bags); }, [bags, userId]);
  const change = useCallback((edit: (items: Item[]) => Item[]) => setBags((held) => {
    const bag = held[gameId] ?? EMPTY_BAG;
    return { ...held, [gameId]: { ...bag, items: edit(bag.items) } };
  }), [gameId]);
  return { items: bags[gameId]?.items ?? EMPTY_BAG.items, change };
}
