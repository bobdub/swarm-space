/**
 * Rules for handing private projects between peers.
 *
 * A private project is only ever sent to a peer who has proved, on this
 * connection, that they hold the identity key behind the user id they claim
 * (`computeUserId(publicKey) === userId`, plus an ECDSA P-256 signature over a
 * fresh nonce bound to both peer ids). The unsigned `profile-exchange` user id
 * is never enough on its own.
 */
import { computeUserId } from '../crypto';

export const PRIVATE_PROJECT_PROOF_TTL_MS = 30_000;

export function privateProjectProofPayload(challengerPeerId: string, proverPeerId: string, nonce: string): Uint8Array {
  return new TextEncoder().encode(`swarm-private-project-proof|${challengerPeerId}|${proverPeerId}|${nonce}`);
}

function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** True only when `publicKey` hashes to `claimedUserId` and signed `payload`. */
export async function verifyPrivateProjectProof(input: {
  claimedUserId: string;
  publicKey: string;
  signature: string;
  payload: Uint8Array;
}): Promise<boolean> {
  try {
    if (!input.claimedUserId || !input.publicKey || !input.signature) return false;
    if ((await computeUserId(input.publicKey)) !== input.claimedUserId) return false;
    const key = await crypto.subtle.importKey(
      'spki',
      fromBase64(input.publicKey) as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64(input.signature) as BufferSource,
      input.payload as BufferSource,
    );
  } catch {
    return false;
  }
}

export interface PrivateProjectLike {
  id?: unknown;
  owner?: unknown;
  members?: unknown;
  settings?: { visibility?: string } | unknown;
  meta?: { updatedAt?: string; createdAt?: string } | unknown;
}

export function isPrivateProjectRecord(project: PrivateProjectLike | null | undefined): boolean {
  const settings = project?.settings as { visibility?: string } | undefined;
  return (settings?.visibility ?? 'public') === 'private';
}

export function projectMembers(project: PrivateProjectLike | null | undefined): string[] {
  return Array.isArray(project?.members) ? (project!.members as unknown[]).filter((m): m is string => typeof m === 'string') : [];
}

export function isOnProject(project: PrivateProjectLike | null | undefined, userId: string): boolean {
  return !!project && (project.owner === userId || projectMembers(project).includes(userId));
}

export function projectUpdatedAt(project: PrivateProjectLike | null | undefined): number {
  const meta = project?.meta as { updatedAt?: string; createdAt?: string } | undefined;
  return Date.parse(String(meta?.updatedAt ?? meta?.createdAt ?? '')) || 0;
}

export type IncomingPrivateProjectDecision =
  | { action: 'ignore'; reason: string }
  | { action: 'write'; redistribute: boolean; clearLeft: boolean }
  | { action: 'delete' };

/**
 * What to do with a private project that verified peer `senderId` sent us.
 * `leftAt` is when this device left the project (null if it never did).
 */
export function decideIncomingPrivateProject(input: {
  incoming: PrivateProjectLike;
  existing: PrivateProjectLike | null | undefined;
  senderId: string;
  selfId: string;
  leftAt: number | null;
  /** The owner's date on the invitation the sender last took up, told by our own other device. */
  joinedAt?: number | null;
  /** This member deleted the project, here or on another of their devices. */
  deleted?: boolean;
}): IncomingPrivateProjectDecision {
  const { incoming, existing, senderId, selfId, leftAt, joinedAt, deleted } = input;
  if (typeof incoming.id !== 'string' || !isPrivateProjectRecord(incoming)) return { action: 'ignore', reason: 'not private' };
  if (typeof incoming.owner !== 'string') return { action: 'ignore', reason: 'no owner' };
  if (deleted) return { action: 'ignore', reason: 'deleted' };
  const senderIsOwner = senderId === incoming.owner;

  if (senderId === selfId) {
    // Another device of this same member: whatever they did there, they did.
    if (existing && existing.owner !== incoming.owner) return { action: 'ignore', reason: 'owner changed' };
    if (isOnProject(incoming, selfId)) {
      const left = leftAt !== null && !senderIsOwner;
      // Let back in there since: let back in here too.
      if (left && !((joinedAt ?? 0) > leftAt)) return { action: 'ignore', reason: 'left' };
      return { action: 'write', redistribute: false, clearLeft: left };
    }
    // They left it there: this device keeps the copy without them, as that one
    // does, so either can tell the owner. A new device has their leave noted by now.
    if (!existing && leftAt !== null && incoming.owner !== selfId) return { action: 'write', redistribute: false, clearLeft: false };
    if (!existing || !isOnProject(existing, selfId) || projectUpdatedAt(incoming) <= projectUpdatedAt(existing)) {
      return { action: 'ignore', reason: 'not a member' };
    }
    return { action: 'write', redistribute: false, clearLeft: false };
  }

  let selfLeave = false;
  if (existing) {
    if (existing.owner !== incoming.owner) return { action: 'ignore', reason: 'owner changed' };
    const before = projectMembers(existing);
    const after = projectMembers(incoming);
    const added = after.filter((m) => !before.includes(m));
    const removed = before.filter((m) => !after.includes(m));
    if (added.length > 0 || removed.length > 0) {
      // Only the owner changes who is in, except that a guest may take
      // themselves out.
      selfLeave = !senderIsOwner && added.length === 0 && removed.length === 1 && removed[0] === senderId;
      if (!senderIsOwner && !selfLeave) return { action: 'ignore', reason: 'member change not by owner' };
    } else if (!isOnProject(existing, senderId)) {
      return { action: 'ignore', reason: 'sender not on project' };
    }
  } else if (!isOnProject(incoming, senderId)) {
    return { action: 'ignore', reason: 'sender not on project' };
  }

  if (isOnProject(incoming, selfId)) {
    if (leftAt !== null && incoming.owner !== selfId) {
      // We left. Only a later copy from the owner (a fresh invite) brings us back.
      if (!senderIsOwner || projectUpdatedAt(incoming) <= leftAt) return { action: 'ignore', reason: 'left' };
      return { action: 'write', redistribute: false, clearLeft: true };
    }
    return { action: 'write', redistribute: selfLeave && incoming.owner === selfId, clearLeft: false };
  }

  // Not on the incoming copy: the owner took us out.
  if (existing && senderIsOwner) return { action: 'delete' };
  return { action: 'ignore', reason: 'not a member' };
}
