/**
 * Other people's screen shares this person has closed, for the life of the page.
 * Kept by stream id, which stays the same through a reconnect and is new for
 * each new share, so a closed share stays closed on every page of the call and
 * the sharer's next one opens. Only this device's view: nobody is told.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { AvPerson } from './avPeople';

let closed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function change(next: Set<string>): void {
  closed = next;
  listeners.forEach((l) => l());
}

export function closeShare(stream: MediaStream): void {
  change(new Set(closed).add(stream.id));
}

export function reopenShare(stream: MediaStream): void {
  const next = new Set(closed);
  if (next.delete(stream.id)) change(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Someone as this person chose to see them: a closed share is no longer their `screen`. */
export type ShownPerson = AvPerson & { closedScreen?: MediaStream };

export function useShownPeople(people: AvPerson[]): ShownPerson[] {
  const ids = useSyncExternalStore(subscribe, () => closed, () => closed);
  return useMemo(() => people.map((p) => (
    p.screen && !p.isSelf && ids.has(p.screen.id) ? { ...p, screen: null, closedScreen: p.screen } : p
  )), [people, ids]);
}
