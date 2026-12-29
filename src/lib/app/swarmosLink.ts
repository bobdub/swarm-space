import { getCurrentUser } from '@/lib/auth';
import { isGuestUser } from '@/lib/preview/guestAccess';

/** Swarm Browser's own address, which only the app answers (desktop/src/connection.cjs). */
const APP_ORIGIN = 'https://swarm.localhost';
const ASK = '/?swarmos-link';

/**
 * Whether this page runs in a Swarm Browser on SwarmOS. A password is only ever said to that: on any other address the
 * same request would go to a host. An app from before this answers with its page, which is no JSON.
 */
async function onSwarmos(): Promise<boolean> {
  if (window.location.origin !== APP_ORIGIN) return false;
  try {
    const res = await fetch(ASK, { cache: 'no-store' });
    return res.ok && ((await res.json()) as { swarmos?: unknown }).swarmos === true;
  } catch {
    return false;
  }
}

/**
 * Says who signed in, with the password that was just typed and found right, and the one before when it was changed.
 * SwarmOS asks in a window of its own before it links the account. Never throws.
 */
export async function tellSwarmos(name: string, password = '', before = ''): Promise<void> {
  if (!(await onSwarmos())) return;
  try {
    await fetch(ASK, { method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify({ name, password, before }) });
  } catch { /* Settings, SWARM account, in SwarmOS does the same */ }
}

/** For a member who is signed in when the app opens, and typed no password: SwarmOS asks for it, once. */
export async function offerSwarmosLink(): Promise<void> {
  const user = getCurrentUser();
  if (user && !isGuestUser(user)) await tellSwarmos(user.username);
}
