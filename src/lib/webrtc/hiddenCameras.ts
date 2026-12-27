/**
 * The peers whose camera this person chose not to see, by mesh peer id, for the
 * life of the page. The call manager asks a hidden peer to stop sending the
 * picture, so its track goes quiet while their camera is still on.
 */

/** After Show, how long a picture may take to start arriving again. */
const RESUME_MS = 8000;

let hidden: ReadonlySet<string> = new Set();
const shownAt = new Map<string, number>();
const listeners = new Set<() => void>();

export function setPeerHidden(peerId: string, hide: boolean): void {
  if (hidden.has(peerId) === hide) return;
  const next = new Set(hidden);
  if (hide) next.add(peerId);
  else {
    next.delete(peerId);
    shownAt.set(peerId, Date.now());
  }
  hidden = next;
  listeners.forEach((l) => l());
}

export function hiddenPeers(): ReadonlySet<string> {
  return hidden;
}

export function onHiddenPeers(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Silence on this peer's camera track is our own doing, not a sign that their camera is off. */
export function isQuietOnRequest(peerId: string): boolean {
  return hidden.has(peerId) || Date.now() - (shownAt.get(peerId) ?? -Infinity) < RESUME_MS;
}
