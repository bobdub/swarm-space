/**
 * Muted peers (Brain) — a presentation mute, never told to other people.
 *
 * Muting a peer hides their audio, camera tile, avatar, world placements
 * and chat messages for this member: the list belongs to the account, and a
 * mute that names a user goes to the member's own devices (`recordKinds.ts`). It never severs the mesh edge —
 * that is what Block does (via the P2P blocklist). Because blocking also
 * writes a mute entry here, every render filter only has to consult this
 * one store.
 *
 * Identities are matched against BOTH the WebRTC peer id and the signed-in
 * user id, because different layers key the same person differently:
 * avatars/audio/video use peerId, world placements use actorId (user id),
 * chat lines carry both.
 */
import { useSyncExternalStore } from 'react';
import { AccountValue } from '@/lib/account/accountValue';

export interface MutedPeerEntry {
  peerId?: string;
  userId?: string;
  username: string;
  mutedAt: number;
}

const STORAGE_KEY = 'brain:muted-peers:v1';

function parse(raw: unknown): MutedPeerEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is Partial<MutedPeerEntry> => Boolean(v) && typeof v === 'object')
    .map((v) => ({
      peerId: typeof v.peerId === 'string' && v.peerId ? v.peerId : undefined,
      userId: typeof v.userId === 'string' && v.userId ? v.userId : undefined,
      username: typeof v.username === 'string' && v.username ? v.username : 'peer',
      mutedAt: typeof v.mutedAt === 'number' ? v.mutedAt : Date.now(),
    }))
    .filter((e) => e.peerId || e.userId);
}

const entries = new AccountValue<MutedPeerEntry[]>({ key: STORAGE_KEY, parse });

export function listMutedPeers(): MutedPeerEntry[] {
  return entries.get();
}

/** True when `id` matches any muted entry's peerId OR userId. */
export function isPeerMuted(id?: string | null): boolean {
  if (!id) return false;
  return entries.get().some((e) => e.peerId === id || e.userId === id);
}

export function mutePeer(entry: { peerId?: string; userId?: string; username: string }): void {
  if (!entry.peerId && !entry.userId) return;
  const same = (e: MutedPeerEntry) => (!!entry.peerId && e.peerId === entry.peerId) || (!!entry.userId && e.userId === entry.userId);
  entries.set((held) => {
    // Muted again where only one of the two ids is known: the other still holds.
    const before = held.filter(same);
    return [...held.filter((e) => !same(e)), {
      peerId: entry.peerId ?? before.find((e) => e.peerId)?.peerId,
      userId: entry.userId ?? before.find((e) => e.userId)?.userId,
      username: entry.username || 'peer',
      mutedAt: Date.now(),
    }];
  });
}

/** Remove every mute entry whose peerId or userId matches `id`. */
export function unmutePeer(id: string): void {
  const next = entries.get().filter((e) => e.peerId !== id && e.userId !== id);
  if (next.length !== entries.get().length) entries.set(next);
}

/** This account's mutes of people (not of a device alone) by user id; null when none were ever stored here. */
export function mutedUsersOf(userId: string): Map<string, MutedPeerEntry> | null {
  const held = entries.of(userId);
  return held && new Map(held.flatMap((e) => (e.userId ? [[e.userId, e] as const] : [])));
}

/** Take a mute, or the end of one, from another of the account's devices. */
export function takeMutedUser(userId: string, muted: string, entry: MutedPeerEntry | null): void {
  const rest = (entries.of(userId) ?? []).filter((e) => e.userId !== muted);
  entries.put(userId, entry ? [...rest, ...parse([{ ...entry, userId: muted }])] : rest);
}

export const subscribeMutedPeers = entries.subscribe;

/** React hook — re-renders whenever the mute list changes. */
export function useMutedPeers(): MutedPeerEntry[] {
  return useSyncExternalStore(subscribeMutedPeers, listMutedPeers, listMutedPeers);
}
