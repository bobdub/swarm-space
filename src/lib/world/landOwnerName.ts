/**
 * landOwnerName — the display name for a land sign.
 *
 * Claims carry only the owner's id, so the name comes from what this
 * device already knows: the signed-in account, its user records, the mesh
 * contact library, then the name stamped on something the owner built.
 * Display only: ownership is always the signed claim.
 */
import { useEffect, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { listAllPlacementRecords } from '@/lib/world/worldPlacementsStore';

/** Names arrive with peers, so an open sign looks again this often. */
const REFRESH_MS = 20_000;
const MAX_NAME = 24;

interface NameSource { displayName?: string; username?: string }

function nameOf(source: NameSource | null | undefined, ownerId: string): string | undefined {
  for (const raw of [source?.displayName, source?.username]) {
    const name = (raw ?? '').trim();
    // A record made before the name was known repeats the id.
    if (name && name !== ownerId) return name.slice(0, MAX_NAME);
  }
  return undefined;
}

export async function resolveLandOwnerName(ownerId: string): Promise<string | undefined> {
  const me = getCurrentUser();
  if (me?.id === ownerId) return nameOf(me, ownerId);
  try {
    const { get } = await import('@/lib/store');
    const name = nameOf(await get<NameSource>('users', ownerId), ownerId);
    if (name) return name;
  } catch { /* no user records */ }
  try {
    const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
    const name = nameOf(getSwarmMeshStandalone().getLibrary().find((p) => p.userId === ownerId), ownerId);
    if (name) return name;
  } catch { /* mesh not running */ }
  const built = listAllPlacementRecords().find((r) => r.actorId === ownerId && r.ownerName);
  return nameOf({ displayName: built?.ownerName }, ownerId);
}

/** The owner's name for a sign, or undefined while nobody here knows it. */
export function useLandOwnerName(ownerId: string): string | undefined {
  const [found, setFound] = useState<{ id: string; name?: string }>({ id: ownerId });
  useEffect(() => {
    let live = true;
    const look = () => {
      void resolveLandOwnerName(ownerId).then((name) => {
        if (live && name) setFound((p) => (p.id === ownerId && p.name === name ? p : { id: ownerId, name }));
      }).catch(() => undefined);
    };
    look();
    const t = setInterval(look, REFRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [ownerId]);
  return found.id === ownerId ? found.name : undefined;
}
