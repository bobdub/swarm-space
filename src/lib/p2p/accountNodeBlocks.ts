/**
 * accountNodeBlocks — the nodes a member blocked, kept with the account.
 *
 * A block itself is this browser's: the mesh refuses the node and its content
 * whoever is signed in (`blocklistStore`, `blockedNodeContent`,
 * `SwarmMesh.blockPeer`). This remembers which of those blocks the signed-in
 * member made, so that only those go to the member's other devices
 * (`account/recordKinds.ts`), and only once an account is known behind the
 * node: an id of a node alone says nothing about a person.
 */
import { AccountValue } from '@/lib/account/accountValue';
import { forgetBlockedNode, listBlockedNodeContent, recordBlockedNode, resumeNodeContent, stopSupportingNodeContent } from '@/lib/content/blockedNodeContent';
import { loadBlocklistFromStorage, normalizeBlocklist, persistBlocklist } from './blocklistStore';

export interface NodeBlock { userIds: string[]; blockedAt: number }
type NodeBlocks = Record<string, NodeBlock>;

/** The blocks here changed without the screens being asked: `useP2P` reads them again and tells the mesh. */
export const NODE_BLOCKS_EVENT = 'account-node-blocks';

export const isNodeBlock = (raw: unknown): raw is NodeBlock => {
  const b = raw as Partial<NodeBlock> | null;
  return !!b && typeof b === 'object' && Number.isFinite(b.blockedAt)
    && Array.isArray(b.userIds) && b.userIds.length > 0 && b.userIds.length <= 16 && b.userIds.every((id) => typeof id === 'string' && id.length > 0);
};

const OLD_TAKEN = 'p2p:node-blocks-of:earlier';
const mine = new AccountValue<NodeBlocks>({
  key: 'p2p:node-blocks-of',
  parse: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as NodeBlocks : {}),
  // Blocks from before this, by whoever used the browser. They stay in force there, so note that they were given out.
  legacy: () => {
    if (localStorage.getItem(OLD_TAKEN) !== null) return undefined;
    localStorage.setItem(OLD_TAKEN, '1');
    const held = listBlockedNodeContent();
    return held.length ? Object.fromEntries(held.map(({ peerId, userIds, blockedAt }) => [peerId, { userIds: [...userIds], blockedAt }])) : undefined;
  },
});

/** The member blocked this node here. */
export function noteNodeBlock(peerId: string, userIds: string[]): void {
  mine.set((held) => ({ ...held, [peerId]: { userIds: [...new Set([...(held[peerId]?.userIds ?? []), ...userIds])], blockedAt: Date.now() } }));
}

/** The member lifted the block on this node here. */
export function dropNodeBlock(peerId: string): void {
  if (!(peerId in mine.get())) return;
  mine.set(({ [peerId]: _gone, ...held }) => held);
}

/** The blocks this account made of nodes whose account is known; null when none were ever stored here. */
export function nodeBlocksOf(userId: string): Map<string, NodeBlock> | null {
  const held = mine.of(userId);
  if (!held) return null;
  // Gossip may have named the account since.
  const known = new Map(listBlockedNodeContent().map((r) => [r.peerId, r.userIds]));
  const all = Object.entries(held).map(([peerId, block]) => [peerId, {
    userIds: [...new Set([...block.userIds, ...(known.get(peerId) ?? [])])].sort().slice(0, 16), blockedAt: block.blockedAt,
  }] as const);
  // A node the member uses too stays open: it may be the very device this is sent to.
  return new Map(all.filter(([, { userIds }]) => userIds.length > 0 && !userIds.includes(userId)));
}

export const joinNodeBlocks = (a: NodeBlock, b: NodeBlock): NodeBlock =>
  ({ userIds: [...new Set([...a.userIds, ...b.userIds])].sort().slice(0, 16), blockedAt: Math.max(a.blockedAt, b.blockedAt) });

/** Block a node here, or lift the block, as another of the account's devices did. */
export async function takeNodeBlock(userId: string, peerId: string, block: NodeBlock | null): Promise<void> {
  const { [peerId]: _before, ...rest } = mine.of(userId) ?? {};
  if (block) {
    mine.put(userId, { ...rest, [peerId]: { userIds: [...block.userIds], blockedAt: block.blockedAt } });
    await blockHere(peerId, block);
  } else {
    mine.put(userId, rest);
    const record = forgetBlockedNode(peerId);
    if (record) await resumeNodeContent(peerId);
    // Blocked by account, the list names that: the account's other nodes stay blocked, each by its own id.
    const users = record?.userIds ?? [];
    const others = listBlockedNodeContent().filter((r) => r.userIds.some((id) => users.includes(id)));
    const list = loadBlocklistFromStorage();
    const byUser = list.filter((e) => users.includes(e.peerId));
    persistBlocklist([
      ...list.filter((e) => e.peerId !== peerId && !byUser.includes(e)),
      ...(byUser.length ? others.map((r) => ({ ...byUser[0], peerId: r.peerId })) : []),
    ]);
  }
  announce(block ? [] : [peerId]);
}

async function blockHere(peerId: string, { userIds, blockedAt }: NodeBlock): Promise<void> {
  recordBlockedNode(peerId, userIds);
  const list = loadBlocklistFromStorage();
  if (!list.some((e) => e.peerId === peerId && e.direction === 'all')) {
    persistBlocklist(normalizeBlocklist([...list, { peerId, direction: 'all', reason: 'Blocked on your other device', addedAt: blockedAt }]));
  }
  await stopSupportingNodeContent(peerId, userIds);
}

/** Somebody signed in: what they blocked elsewhere, or before another account lifted it here, holds. */
export async function applyNodeBlocks(userId: string): Promise<void> {
  const here = new Set(listBlockedNodeContent().map((r) => r.peerId));
  const lacking = [...(nodeBlocksOf(userId) ?? [])].filter(([peerId]) => !here.has(peerId));
  if (lacking.length === 0) return;
  for (const [peerId, block] of lacking) await blockHere(peerId, block);
  announce([]);
}

function announce(lifted: string[]): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NODE_BLOCKS_EVENT, { detail: { lifted } }));
}
