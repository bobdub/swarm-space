import { get, put } from '@/lib/store';
import type { Notification } from '@/types';

/** Swarm Browser's own address, which only the app answers (desktop/src/origin.cjs, Home.java). */
const APP_HOST = 'swarm.localhost';

/**
 * Whether this page runs in a Swarm Browser from before it could update itself.
 * Those that can name their own version in version.json.
 */
export async function isOldApp(hostname = window.location.hostname): Promise<boolean> {
  if (hostname !== APP_HOST) return false;
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    const said: unknown = res.ok ? await res.json() : null;
    return !!said && typeof said === 'object' && !('app' in said);
  } catch {
    return false;
  }
}

/** Tells a member once that this one app has to be renewed by hand. */
export async function tellOfOldApp(userId: string): Promise<void> {
  const id = `old-app:${userId}`;
  if (!(await isOldApp()) || (await get('notifications', id))) return;
  await put('notifications', {
    id, userId, type: 'system', triggeredBy: 'system', triggeredByName: 'Infinity',
    title: 'Swarm Browser can update itself now',
    content: 'The version you have is from before that. Install the newest one over it, one last time. Your account stays.',
    link: '/download', linkLabel: 'Get it', read: false, createdAt: new Date().toISOString(),
  } satisfies Notification);
  window.dispatchEvent(new CustomEvent('notifications-updated', { detail: { userId } }));
}
