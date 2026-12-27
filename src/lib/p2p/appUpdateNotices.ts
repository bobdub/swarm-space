import { namespaceIdentity } from '@/lib/uqrc/namespaceIdentity';
import type { ReleaseStamp } from './appVersion';

// Actual scene mounts, not URL guesses: /index can also show the entry screen.
const scenes = new Set<symbol>();
const listeners = new Set<() => void>();
export const isBrainUpdateContext = () => scenes.size > 0;
export function subscribeBrainUpdateContext(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function enterBrainUpdateContext() {
  const token = Symbol();
  scenes.add(token);
  listeners.forEach(listener => listener());
  return () => {
    scenes.delete(token);
    listeners.forEach(listener => listener());
  };
}

export const appUpdateNoticeId = (userId: string, deployed: ReleaseStamp) =>
  `app-update:${userId}:r${deployed.release}`;

export type UpdateNoticeStanding = 'offer' | 'installed' | 'replaced' | 'waiting';

/**
 * Where each inbox update notice stands. At most one is the offer: the newest
 * release this host has confirmed that is later than the one running here.
 */
export function updateNoticeStandings(
  notices: ReadonlyArray<{ id: string; appRelease?: number }>,
  local: number,
  deployed: number | null,
): Map<string, UpdateNoticeStanding> {
  const releaseOf = (notice: { appRelease?: number }) => notice.appRelease ?? 0;
  const ahead = notices
    .filter(notice => releaseOf(notice) > local)
    .sort((a, b) => releaseOf(b) - releaseOf(a));
  const offer = deployed === null ? undefined : ahead.find(notice => releaseOf(notice) <= deployed);
  const standings = new Map<string, UpdateNoticeStanding>();
  for (const notice of notices) {
    if (releaseOf(notice) <= local) standings.set(notice.id, 'installed');
    else if (notice === offer) standings.set(notice.id, 'offer');
    else if (notice === ahead[0] || (deployed !== null && releaseOf(notice) > deployed)) standings.set(notice.id, 'waiting');
    else standings.set(notice.id, 'replaced');
  }
  return standings;
}

/** Public receiving metadata only; no signing key is requested. */
export async function appUpdateNamespace(userId: string, username: string, address: string | null) {
  const handle = `@${username.replace(/^@/, '')}`;
  if (!address) return handle;
  try {
    const { discriminator } = await namespaceIdentity(userId, address);
    return `${handle}#${discriminator}`;
  } catch { return handle; }
}