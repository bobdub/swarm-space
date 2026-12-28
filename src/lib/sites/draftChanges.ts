/**
 * Word of changes to drafts and their HotBox Shares that the open editor did
 * not make itself: an approved bot's edit, a version put back, a share that
 * ended. A member's bots and their sessions are told of the same way. Every tab of this browser hears it.
 */
export type SiteWorkChange = { kind: 'draft'; owner: string; id: string } | { kind: 'shares' } | { kind: 'agents' };

const listeners = new Set<(change: SiteWorkChange) => void>();
const editors = new Set<() => Promise<void>>();
let tabs: BroadcastChannel | null | undefined;

function channel(): BroadcastChannel | null {
  if (tabs === undefined) {
    try {
      tabs = new BroadcastChannel('swarm-site-work');
      tabs.onmessage = (event: MessageEvent<SiteWorkChange>) => tellHere(event.data);
    } catch { tabs = null; }
  }
  return tabs;
}

function tellHere(change: SiteWorkChange): void {
  for (const fn of [...listeners]) {
    try { fn(change); } catch (error) { console.warn('[Sites] a change could not be shown', error); }
  }
}

export function tellSiteWork(change: SiteWorkChange): void {
  try { channel()?.postMessage(change); } catch { /* closed: this tab still hears it */ }
  tellHere(change);
}

export function onSiteWork(fn: (change: SiteWorkChange) => void): () => void {
  channel();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** An open editor says how to save what is still waiting in it. */
export function registerEditor(save: () => Promise<void>): () => void {
  editors.add(save);
  return () => { editors.delete(save); };
}

/** Resolves once everything typed in this tab is in storage. */
export async function settleEditors(): Promise<void> {
  await Promise.all([...editors].map((save) => save()));
}
