/**
 * This browser's node id, shared by every network mode and never rotated:
 * invite links and other people's libraries hold the peer id made from it.
 */
const NODE_ID_KEYS = [
  // The retired Test Mode (docs/archive/TEST_MODE.md) held the id first, so
  // where a browser still has it, it is the one other peers know.
  'test-mode-node-id',
  'swarm-mesh-node-id',
  'builder-mode-node-id',
] as const;

export const newNodeId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

export function loadOrCreateNodeId(): string {
  let id: string | undefined;
  try {
    id = NODE_ID_KEYS.map((key) => localStorage.getItem(key)).find((stored) => !!stored && stored.length >= 8) ?? undefined;
  } catch { /* storage unavailable: an id for this session only */ }
  if (!id) {
    id = newNodeId();
    console.log('[NodeIdentity] Generated new node ID:', id);
  }
  try {
    localStorage.setItem('swarm-mesh-node-id', id);
    localStorage.setItem('builder-mode-node-id', id);
  } catch { /* storage unavailable */ }
  return id;
}
