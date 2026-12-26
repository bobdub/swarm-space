import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_BAG, isOldBag, openBag, readBags, type Bags } from '@/lib/roleplay/bag';
import { readItems, type Item } from '@/lib/roleplay/items';
import type { Found } from '@/lib/roleplay/savedGame';
import { keep, loadKept, loadSaved, onKept } from '@/lib/roleplay/sessionSave';

const NOTHING: Found = {};

/**
 * This player's items in the game being played. Finds go in by themselves, whichever tab is open.
 * Other devices and tabs write the bags too, so each change is made to what is stored at that moment.
 */
export function useBag(userId: string, gameId: string, selfPeerId: string, found: Found = NOTHING): { items: Item[]; change: (edit: (items: Item[]) => Item[]) => void } {
  /** The bags of a browser that had no room for them. */
  const unkept = useRef<{ userId: string; bags: Bags } | null>(null);
  const load = useCallback((): Bags => {
    if (unkept.current?.userId === userId) return unkept.current.bags;
    const kept = loadKept('bags', userId);
    // Items used to live in the tab only.
    return kept ? readBags(kept, selfPeerId) : { '': { items: readItems(loadSaved('items', userId)), taken: {} } };
  }, [selfPeerId, userId]);
  const [bags, setBags] = useState(load);
  const update = useCallback((edit: (held: Bags) => Bags) => {
    const held = load();
    const next = edit(held);
    if (next !== held) unkept.current = keep('bags', userId, next) ? null : { userId, bags: next };
    setBags(next);
  }, [load, userId]);

  // Every message of the game brings a new `found`, mostly with the same in it.
  const finds = JSON.stringify(found);
  useEffect(() => {
    const settle = () => update((held) => openBag(held, gameId, selfPeerId, JSON.parse(finds) as Found));
    // Bags from before finds were kept for each device are this one's.
    if (Object.values(loadKept('bags', userId) ?? {}).some(isOldBag)) update((held) => ({ ...held }));
    settle();
    // Another tab settles its own; two that heard different things would undo each other.
    return onKept('bags', userId, (by) => { if (by === 'device') settle(); else setBags(load()); });
  }, [finds, gameId, load, selfPeerId, update, userId]);

  const change = useCallback((edit: (items: Item[]) => Item[]) => update((held) => {
    const bag = held[gameId] ?? EMPTY_BAG;
    return { ...held, [gameId]: { ...bag, items: edit(bag.items) } };
  }), [gameId, update]);
  return { items: bags[gameId]?.items ?? EMPTY_BAG.items, change };
}
