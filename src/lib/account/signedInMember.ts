import { networkScoped } from '@/lib/blockchain/network';

/** Where the session keeps who is signed in. */
export const SESSION_KEY = networkScoped('me');

/** The signed-in member, read straight from the session so nothing has to load first. */
export function signedInMember(): string | null {
  try {
    const me = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as { id?: unknown; _guest?: unknown } | null;
    return me && !me._guest && typeof me.id === 'string' && me.id ? me.id : null;
  } catch { return null; }
}
