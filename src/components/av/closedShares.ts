/**
 * Other people's screen shares and cameras this person has closed, for the life
 * of the page and on every page of the call. A share is kept by stream id, which
 * stays the same through a reconnect and is new for each new share, so the
 * sharer's next one opens. A camera is kept by peer id, so it stays hidden when
 * its owner turns it off and on again. Only this device's view: nobody is told,
 * and the person is still heard.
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

const cameraKey = (peerId: string) => `camera:${peerId}`;

export function setCameraHidden(peerId: string, hidden: boolean): void {
  const next = new Set(closed);
  if (hidden) next.add(cameraKey(peerId));
  else next.delete(cameraKey(peerId));
  change(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const useClosed = () => useSyncExternalStore(subscribe, () => closed, () => closed);

/** Whether this person hid the camera of a peer. */
export function useIsCameraHidden(): (peerId: string) => boolean {
  const ids = useClosed();
  return (peerId) => ids.has(cameraKey(peerId));
}

/** Someone as this person chose to see them: a closed share is no longer their `screen`, nor a hidden camera their `camera`. */
export type ShownPerson = AvPerson & { closedScreen?: MediaStream; cameraHidden?: boolean };

export function useShownPeople(people: AvPerson[]): ShownPerson[] {
  const ids = useClosed();
  return useMemo(() => people.map((p) => {
    if (p.isSelf) return p;
    let shown: ShownPerson = p;
    if (p.screen && ids.has(p.screen.id)) shown = { ...shown, screen: null, closedScreen: p.screen };
    if (p.camera && ids.has(cameraKey(p.id))) shown = { ...shown, camera: null, cameraHidden: true };
    return shown;
  }), [people, ids]);
}
