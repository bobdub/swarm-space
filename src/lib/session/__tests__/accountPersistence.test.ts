import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settle } from '@/test/settle';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';

vi.mock('@/lib/credits', () => ({ awardGenesisCredits: vi.fn(async () => undefined) }));

const ORIGINAL = 'imagination-db';
const account = (id: string) => ({
  id, username: id, displayName: id.toUpperCase(), publicKey: `pk-${id}`, wrappedKeyRef: `meta:wrappedKey:${id}`,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const guest = { ...account('visitor'), _guest: true };

/** What the page now loaded listens to, so that the next load can end it. */
let listening: Parameters<typeof window.removeEventListener>[] = [];
function unload() {
  for (const args of listening) window.removeEventListener(...args);
  listening = [];
}

/** One page load of a build for `chainId`: memory is gone, storage stays. */
async function load(chainId: string) {
  unload();
  vi.resetModules();
  vi.stubEnv('VITE_CHAIN_ID', chainId);
  const [auth, session, guestMode, records, store, enter] = await Promise.all([
    import('@/lib/auth'), import('../sessionStore'), import('@/lib/preview/guestMode'),
    import('../accountRecords'), import('@/lib/store'), import('../enterAccount'),
  ]);
  return { ...auth, ...session, ...guestMode, ...records, ...store, ...enter };
}
type App = Awaited<ReturnType<typeof load>>;

/** Save accounts as signup leaves them, without signing in to any. */
async function save(app: App, ...ids: string[]) {
  for (const id of ids) {
    await app.put('meta', { k: `meta:wrappedKey:${id}`, v: { wrapped: `key-${id}`, salt: 's', iv: 'i' } });
    await app.put('users', account(id));
  }
}
const databases = async () => (await indexedDB.databases()).map((d) => d.name).sort();
const choiceIds = (app: App) => app.getSessionSnapshot().choices?.map((c) => c.user.id);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof listen>) => {
    listening.push(args);
    listen(...args);
  });
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('BroadcastChannel', undefined);
});
afterEach(() => { unload(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

describe.each([['SWARM', 'me'], ['', 'me@DEV']])('a session on chain "%s"', (chain, key) => {
  it('stays signed in through a reload, and through losing the quick entry', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    await app.restoreLocalAccount('mike');

    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');

    localStorage.removeItem(key);
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    expect(JSON.parse(localStorage.getItem(key)!).id).toBe('mike');
  });

  it('stays signed out after signing out on purpose', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    await app.restoreLocalAccount('mike');
    app.logoutUser();

    app = await load(chain);
    expect(await app.ensureSessionRestore()).toMatchObject({ status: 'signed-out', user: null, choices: null });

    // Even then a guest may not enter: the account is offered instead.
    const entering = app.ensureGuestIdentity();
    await vi.waitFor(() => expect(choiceIds(app)).toEqual(['mike']));
    app.dismissChoices();
    expect(await entering).toBeNull();
    expect(app.getSessionSnapshot()).toMatchObject({ status: 'signed-out', user: null, choices: null });
    expect(app.hasIntentionalSignOut()).toBe(true);
  });

  it('asks which account to use when several exist and the marker is gone', async () => {
    let app = await load(chain);
    await save(app, 'mike', 'anna');
    app = await load(chain);
    await app.ensureSessionRestore();
    expect(choiceIds(app)).toEqual(['anna', 'mike']);

    expect((await app.enterAccount(app.getSessionSnapshot().choices![1]))?.id).toBe('mike');
    expect(app.getSessionSnapshot()).toMatchObject({ status: 'signed-in', user: { id: 'mike' }, choices: null });
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
  });

  it('never puts a guest in the place of a member whose session is still being restored', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    app = await load(chain);
    // A page that asks for a guest before anything has restored the session.
    expect(await app.ensureGuestIdentity()).toBeNull();
    expect(app.getCurrentUser()?.id).toBe('mike');
  });

  it('brings a member back from behind a guest that took their place', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    localStorage.setItem(key, JSON.stringify(guest));
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
  });

  it('makes no guest while accounts exist, whatever the person answers', async () => {
    let app = await load(chain);
    await save(app, 'mike', 'anna');
    app = await load(chain);
    const entering = app.ensureGuestIdentity();
    await vi.waitFor(() => expect(choiceIds(app)).toHaveLength(2));
    await settle(20);
    expect(localStorage.getItem(key)).toBeNull();
    app.dismissChoices();
    expect(await entering).toBeNull();

    // Asking again asks the person again, and picking an account answers it.
    const again = app.ensureGuestIdentity();
    await vi.waitFor(() => expect(choiceIds(app)).toHaveLength(2));
    await app.enterAccount({ user: account('mike'), original: false });
    expect(await again).toBeNull();
    expect(app.getCurrentUser()?.id).toBe('mike');
  });

  /** Everything a guest leaves behind, in this tab and in shared storage. */
  const leftovers = (entry: object) => {
    localStorage.setItem(key, JSON.stringify(entry));
    localStorage.setItem(key.replace('me', 'session-guest-chosen'), '1');
    sessionStorage.setItem('preview:guest-active', '1');
    sessionStorage.setItem(`${key}:guestKeys`, '{}');
  };
  const expectNoGuest = (app: App) => {
    expect(app.isGuestActive()).toBe(false);
    expect(sessionStorage.getItem(`${key}:guestKeys`)).toBeNull();
    expect(app.hasChosenGuest()).toBe(false);
    expect(localStorage.getItem(key) ?? '').not.toContain('_guest');
  };

  it('wipes guest leftovers on an ordinary load with a member signed in', async () => {
    leftovers(account('mike'));
    const app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    expectNoGuest(app);
  });

  it('discards a guest at load whenever an account is saved, chosen or signed out', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    leftovers(guest);
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    expectNoGuest(app);

    app.logoutUser();
    leftovers(guest);
    app = await load(chain);
    expect(await app.ensureSessionRestore()).toMatchObject({ status: 'signed-out', user: null });
    expectNoGuest(app);
  });

  it('puts the member back when a login event or another tab writes a guest over them', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    await app.restoreLocalAccount('mike');
    app = await load(chain);
    await app.ensureSessionRestore();
    for (const event of [new Event('user-login'), new StorageEvent('storage', { key })]) {
      leftovers(guest);
      window.dispatchEvent(event);
      expect(app.getSessionSnapshot().user?.id).toBe('mike');
      expect(app.getCurrentUser()?.id).toBe('mike');
      expectNoGuest(app);
    }
  });

  it('keeps the quick entry when localStorage is full, by dropping the spare chain snapshot', async () => {
    const scoped = (name: string) => name + key.slice(2);
    let app = await load(chain);
    await save(app, 'mike');
    localStorage.setItem(scoped('__swarm_chain_snapshot'), 'newest');
    localStorage.setItem(scoped('__swarm_chain_snapshot_prev'), 'spare');
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (localStorage.getItem(scoped('__swarm_chain_snapshot_prev'))) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, k, v);
    });
    app = await load(chain);
    await app.ensureSessionRestore();
    expect(app.getCurrentUser()?.id).toBe('mike');
    expect(localStorage.getItem(scoped('__swarm_chain_snapshot'))).toBe('newest');
  });

  it('finds the last active account without reading every person it knows', async () => {
    let app = await load(chain);
    await save(app, 'mike', 'anna');
    await app.restoreLocalAccount('mike');
    localStorage.removeItem(key);
    app = await load(chain);
    const readAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    expect(readAll).not.toHaveBeenCalled();
  });

  it('does not write a deleted account back over a guest', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    await app.restoreLocalAccount('mike');
    app = await load(chain);
    await app.ensureSessionRestore();
    // Another tab deletes the account, then opens as a guest.
    await app.remove('users', 'mike');
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    localStorage.setItem(key, JSON.stringify(guest));
    window.dispatchEvent(new StorageEvent('storage', { key }));
    await vi.waitFor(() => expect(app.getSessionSnapshot().user).toMatchObject({ _guest: true }));
  });

  it('still lets a visitor without an account be a guest, across reloads', async () => {
    let app = await load(chain);
    const made = await app.ensureGuestIdentity();
    expect(made?._guest).toBe(true);
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe(made!.id);
    expect((await app.ensureGuestIdentity())?.id).toBe(made!.id);
  });

  it('does not sign somebody back in who signs out during the restore', async () => {
    let app = await load(chain);
    await save(app, 'mike');
    app = await load(chain);
    const restoring = app.restoreSessionAttempt();
    app.logoutUser();
    expect(await restoring).toEqual({ status: 'none' });
    expect(app.getCurrentUser()).toBeNull();
    expect(app.hasIntentionalSignOut()).toBe(true);
  });

  it('puts back the durable record and marker of a live session', async () => {
    let app = await load(chain);
    await save(app, 'mike', 'anna');
    localStorage.setItem(key, JSON.stringify(account('mike')));
    await app.put('users', { id: 'mike', username: 'user mike', publicKey: '' });
    app = await load(chain);
    await app.ensureSessionRestore();
    await vi.waitFor(async () => expect(await app.get('meta', app.LAST_ACTIVE_META_KEY)).toMatchObject({ v: 'mike' }));
    localStorage.removeItem(key);
    app = await load(chain);
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
  });

  it('wipes a named guest from local and session storage when creating a new account', async () => {
    let app = await load(chain);
    // Guest left in storage without the per-tab preview:guest-active flag.
    localStorage.setItem(key, JSON.stringify({ ...guest, guestName: 'Visitor', displayName: 'Visitor' }));
    sessionStorage.setItem(`${key}:guestKeys`, JSON.stringify({ privateKey: 'priv', publicKey: 'pub' }));
    app.rememberGuestChoice();

    const created = await app.createLocalAccount('mike', 'Mike', 'a-strong-passphrase');
    expect(created.username).toBe('mike');
    expect(app.getCurrentUser()?.id).toBe(created.id);
    expect(app.isGuestUser(app.getCurrentUser())).toBe(false);
    expect(sessionStorage.getItem('preview:guest-active')).toBeNull();
    expect(sessionStorage.getItem(`${key}:guestKeys`)).toBeNull();
    expect(app.hasChosenGuest()).toBe(false);

    // Reloading stays on the created account and never bounces back to the guest.
    app = await load(chain);
    const restored = await app.ensureSessionRestore();
    expect(restored.status).toBe('signed-in');
    expect(restored.user?.id).toBe(created.id);
    expect(app.isGuestUser(restored.user)).toBe(false);
  });
});

it('leaves accounts that a merge retired out of the question', async () => {
  let app = await load('SWARM');
  await save(app, 'mike', 'old');
  await app.put('meta', { k: `${app.RETIRED_META_PREFIX}old`, v: { retiringId: 'old' } });
  app = await load('SWARM');
  expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
});

describe('an account in the original storage, seen from another chain', () => {
  async function original(...ids: string[]) {
    const app = await load('SWARM');
    await save(app, ...ids);
    await app.restoreLocalAccount(ids[0]);
    return app;
  }

  it('is offered, and copied only when picked, with the original left as it was', async () => {
    let app = await original('mike', 'anna');
    await app.put('meta', { k: 'wallet-lock-wrap:mike', v: { wrapped: 'w' } });
    await app.put('meta', { k: 'wallet-device-seal:mike', v: { secret: true } });
    const before = { me: localStorage.getItem('me'), users: await app.getAll('users'), meta: await app.getAll('meta') };

    app = await load('');
    expect(await app.ensureSessionRestore()).toMatchObject({ status: 'signed-out', user: null });
    const choices = app.getSessionSnapshot().choices!;
    expect(choices.map((c) => [c.user.id, c.original])).toEqual([['mike', true], ['anna', true]]);
    expect(await app.getAll('users')).toEqual([]);

    expect((await app.enterAccount(choices[0]))?.id).toBe('mike');
    expect((await app.getAll<{ id: string }>('users')).map((u) => u.id)).toEqual(['mike']);
    expect(await app.get('meta', 'meta:wrappedKey:mike')).toMatchObject({ v: { wrapped: 'key-mike' } });
    expect(await app.get('meta', 'wallet-lock-wrap:mike')).toBeTruthy();
    // The unlocked key stays behind.
    expect(await app.get('meta', 'wallet-device-seal:mike')).toBeUndefined();

    app = await load('');
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    app.logoutUser();

    app = await load('SWARM');
    expect((await app.ensureSessionRestore()).user?.id).toBe('mike');
    expect({ me: localStorage.getItem('me'), users: await app.getAll('users'), meta: await app.getAll('meta') }).toEqual(before);
  });

  it('is offered to somebody who was already dropped into a guest session', async () => {
    await original('mike');
    localStorage.setItem('me@DEV', JSON.stringify(guest));
    const app = await load('');
    expect(await app.ensureSessionRestore()).toMatchObject({ status: 'signed-in', user: { _guest: true } });
    expect(choiceIds(app)).toEqual(['mike']);
    window.dispatchEvent(new Event('user-login')); // a new guest name must not close the question
    expect(choiceIds(app)).toEqual(['mike']);
  });

  it('may be declined for a guest session on this chain, which has no account of its own', async () => {
    await original('mike');
    let app = await load('');
    const entering = app.ensureGuestIdentity();
    await vi.waitFor(() => expect(choiceIds(app)).toEqual(['mike']));
    app.continueAsGuest();
    expect((await entering)?._guest).toBe(true);
    app = await load('');
    expect(await app.ensureSessionRestore()).toMatchObject({ user: { _guest: true }, choices: null });
  });

  it('never replaces an account this chain already has', async () => {
    await original('mike');
    let app = await load('');
    await app.put('meta', { k: 'meta:wrappedKey:mike', v: { wrapped: 'newer-key' } });
    await app.put('users', { ...account('mike'), displayName: 'Newer' });
    expect(await app.copyOriginalAccount('mike')).toBe(true);
    expect(await app.get('meta', 'meta:wrappedKey:mike')).toMatchObject({ v: { wrapped: 'newer-key' } });
    app = await load('');
    expect((await app.ensureSessionRestore()).user?.displayName).toBe('Newer');
  });

  it('is not pressed on somebody who signed out there, but is still listed for signing in', async () => {
    (await original('mike')).logoutUser();
    const app = await load('');
    expect(await app.ensureSessionRestore()).toMatchObject({ status: 'signed-out', choices: null });
    expect((await app.listOriginalAccounts()).map((a) => a.id)).toEqual(['mike']);
  });

  it('is skipped when its key is missing, or a merge retired it', async () => {
    const app = await original('mike', 'nokey', 'old');
    await app.remove('meta', 'meta:wrappedKey:nokey');
    await app.put('meta', { k: 'account-merge:retired:old', v: { retiringId: 'old' } });
    expect((await (await load('')).listOriginalAccounts()).map((a) => a.id)).toEqual(['mike']);
  });

  it('is looked for without creating the original database', async () => {
    const app = await load('');
    expect((await app.ensureSessionRestore()).status).toBe('signed-out');
    expect(await databases()).not.toContain(ORIGINAL);
  });
});

it('a backup never signs another chain in, or puts a guest over a member', async () => {
  let app = await load('');
  localStorage.setItem('me', JSON.stringify(account('mike')));
  localStorage.setItem('me@DEV', JSON.stringify(account('anna')));
  const { importFullState, exportFullState } = await import('@/lib/backup/exportFullState');
  expect(Object.keys((await exportFullState()).localStorage)).toContain('me@DEV');
  await importFullState({
    version: 1, createdAt: '', stores: {},
    localStorage: { me: JSON.stringify(account('other')), 'me@DEV': JSON.stringify(guest) },
  });
  expect(JSON.parse(localStorage.getItem('me')!).id).toBe('mike');
  app = await load('');
  expect(app.getCurrentUser()?.id).toBe('anna');
});
