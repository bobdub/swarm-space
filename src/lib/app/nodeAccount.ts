import { createLocalAccount, getCachedPrivateKey, getCurrentUser, listRealAccounts, opensAccount } from '@/lib/auth';
import { arrayBufferToBase64, importKeyRaw } from '@/lib/crypto';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { refreshIdentity } from '@/lib/session/refreshAfterMerge';
import { ensureSessionRestore } from '@/lib/session/sessionStore';

/** Swarm Browser's own address, which only the app answers (desktop/src/connection.cjs). */
const APP_ORIGIN = 'https://swarm.localhost';
/** `swarm://local/account`: what the set-up of SwarmOS left for SWARM (desktop/src/nodeAccount.cjs). */
const ASK = '/?local=account';

async function waiting(): Promise<string | null> {
  try {
    const res = await fetch(ASK, { cache: 'no-store' });
    const said = res.ok ? ((await res.json()) as { name?: unknown } | null) : null;
    return typeof said?.name === 'string' ? said.name : null;
  } catch {
    return null; // an app from before this answers with its page
  }
}

async function say(body: object): Promise<{ key?: unknown }> {
  const res = await fetch(ASK, { method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify(body) });
  if (!res.ok) throw new Error('SwarmOS did not answer');
  return res.json();
}

/** The keys that close what is stored, made from a password this page never sees. */
async function keyFor(salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const { key } = await say({ salt: arrayBufferToBase64(new Uint8Array(salt).buffer), iterations });
  if (typeof key !== 'string') throw new Error('SwarmOS gave no key');
  return importKeyRaw(key);
}

/**
 * Makes the SWARM account that the set-up of SwarmOS asked for, with the terms accepted there. The identity's key is made
 * here, as at any sign-up. An account that is on this computer already always stays the one: nothing is made then.
 */
export async function makeNodeAccount(): Promise<void> {
  if (window.location.origin !== APP_ORIGIN || !(await waiting())) return;
  await navigator.locks.request('swarmos-node-account', async () => {
    const name = await waiting();
    if (!name) return;
    await ensureSessionRestore();
    // Throws while storage can't be read: then the account may be there, and this waits for the next start.
    const accounts = await listRealAccounts();
    if (accounts.length > 0) {
      // Made here at a start that was cut off, if the set-up's password opens it. The name alone says nothing: an older
      // account can have the same one with another password, and SwarmOS would take the two passwords for one.
      const namesake = accounts.find((account) => account.username === name);
      await say({ made: Boolean(namesake && await opensAccount(namesake, keyFor)) });
      return;
    }
    const wasGuest = isGuestUser(getCurrentUser());
    const user = await createLocalAccount(name, name, keyFor);
    try {
      localStorage.setItem('flux_storage_consent', 'granted');
      window.dispatchEvent(new CustomEvent('storage-consent-granted'));
    } catch { /* asked again later */ }
    try {
      const privateKey = await getCachedPrivateKey();
      if (privateKey) {
        const { sealGenesisVault, pushOwnVaultToAll } = await import('@/lib/backup/vaultCustody');
        await sealGenesisVault(privateKey, user, keyFor);
        pushOwnVaultToAll(user.id);
      }
    } catch (error) {
      console.warn('[nodeAccount] The recovery vault waits for the next sign-in:', error);
    }
    await say({ made: true });
    // The page may be in a room or a call as the guest, and would go on as one there.
    if (wasGuest) await refreshIdentity();
  });
}

/**
 * Asks now, and again when the app says so: somebody may have opened the browser while the set-up was still on screen.
 * The app's word is listened for first, so an account that comes to wait in between is not missed.
 */
export function startNodeAccount(): void {
  const make = () => void makeNodeAccount().catch((error) => console.warn('[nodeAccount] The account was not made:', error));
  window.addEventListener('swarm:account', make);
  make();
}
