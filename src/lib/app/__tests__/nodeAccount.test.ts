import 'fake-indexeddb/auto';
import { pbkdf2Sync } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCurrentUser, listRealAccounts, loginUser } from '@/lib/auth';
import { getOwnVault } from '@/lib/backup/vaultCustody';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';
import { openRecoveryVault } from '@/lib/backup/recoveryVault';
import { makeNodeAccount, startNodeAccount } from '../nodeAccount';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn(async () => {}) }));
vi.mock('@/lib/session/refreshAfterMerge', () => ({ refreshIdentity: refresh }));

const PASSWORD = 'zyx87654';
/** The app's side (desktop/src/nodeAccount.cjs), with the password that no page is told. */
let waiting: string | null;
let password: string;
let said: string[];

beforeEach(() => {
  waiting = 'tester_1';
  password = PASSWORD;
  said = [];
  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm.localhost' });
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { locks: { request: async (_name: string, run: () => Promise<void>) => run() } }));
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    if (init.method !== 'POST') return Response.json(waiting ? { name: waiting } : { url: null }, { status: waiting ? 200 : 404 });
    said.push(String(init.body));
    const { salt, iterations, made } = JSON.parse(String(init.body));
    if (typeof made === 'boolean') { waiting = null; return Response.json({}); }
    return Response.json({ key: pbkdf2Sync(password, Buffer.from(salt, 'base64'), iterations, 32, 'sha256').toString('base64') });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('asks nobody on an address that a host answers', async () => {
  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm-space.lovable.app' });
  await makeNodeAccount();
  expect(fetch).not.toHaveBeenCalled();
});

it('makes the one account, which the password of the set-up opens, and no second one', async () => {
  // Somebody looks around as a guest, and may be in a call as that guest: the page has to begin anew.
  await ensureGuestIdentity();
  await makeNodeAccount();
  const [account, ...more] = await listRealAccounts();
  expect(more).toEqual([]);
  expect(account.username).toBe('tester_1');
  expect(getCurrentUser()?.id).toBe(account.id);
  expect(waiting).toBeNull();
  expect(said.at(-1)).toBe('{"made":true}');

  await expect(loginUser('not-it-at-all')).rejects.toThrow();
  expect(await loginUser(PASSWORD)).toBeTruthy();
  const vault = await getOwnVault(account.id);
  expect((await openRecoveryVault(vault!.envelope, PASSWORD)).user.username).toBe('tester_1');

  // Left over from a start that was cut off: the account is there, so only that is said.
  waiting = 'tester_1';
  await makeNodeAccount();
  expect(said.at(-1)).toBe('{"made":true}');
  // An older account of the same name with another password was not made by the set-up, and stays as it is.
  waiting = 'tester_1';
  password = 'another-one';
  await makeNodeAccount();
  expect(said.at(-1)).toBe('{"made":false}');
  expect(await loginUser(PASSWORD)).toBeTruthy();
  // Another name never takes the place of the account that is there.
  waiting = 'somebody';
  await makeNodeAccount();
  expect(said.at(-1)).toBe('{"made":false}');
  expect((await listRealAccounts()).map((each) => each.id)).toEqual([account.id]);
  expect(getCurrentUser()?.id).toBe(account.id);
  // Only the new account needed that. Where one was there already, nothing is disturbed.
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('asks again when the set-up ends after the browser was opened', async () => {
  waiting = null;
  startNodeAccount();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(said).toEqual([]);

  waiting = 'tester_1';
  window.dispatchEvent(new Event('swarm:account'));
  await vi.waitFor(() => expect(said.at(-1)).toBe('{"made":true}'));
});
