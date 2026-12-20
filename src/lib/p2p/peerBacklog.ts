/**
 * Aggregate peer backlog: how many bytes are waiting to go out to all
 * connected peers. The connection layer registers the probe; readers (for
 * example ambient world work that should yield to the network) only ever
 * see one number and never a peer, a message or a channel.
 */

type Probe = () => number;
let probe: Probe | null = null;

/** The mesh registers how to read its total outgoing backlog (bytes). */
export function registerPeerBacklogProbe(fn: Probe | null): void {
  probe = fn;
}

/** Bytes queued to all peers right now; 0 when unknown. Read-only. */
export function getPeerBacklogBytes(): number {
  try {
    const v = probe?.() ?? 0;
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}
