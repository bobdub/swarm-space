import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Load guest mode and sign-in as a build for `chainId` would run them. */
async function build(chainId: string) {
  vi.resetModules();
  vi.stubEnv('VITE_CHAIN_ID', chainId);
  const [guestMode, auth] = await Promise.all([import('../guestMode'), import('@/lib/auth')]);
  return { ...guestMode, ...auth };
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe.each([['SWARM', 'me'], ['', 'me@DEV'], ['ACME', 'me@ACME']])('guest access on chain "%s"', (chainId, key) => {
  it('opens a guest session that the app can read', async () => {
    const app = await build(chainId);
    let seenAtLogin: string | undefined;
    const onLogin = () => { seenAtLogin = app.getCurrentUser()?.id; };
    window.addEventListener('user-login', onLogin);
    const guest = await app.ensureGuestIdentity();
    window.removeEventListener('user-login', onLogin);

    expect(guest?._guest).toBe(true);
    expect(seenAtLogin).toBe(guest!.id);
    expect(Object.keys(localStorage)).toContain(key);
    expect(app.getGuestPrivateKey(guest!.id)).toBeTruthy();
    expect(app.setGuestName(guest!.id, 'Mike')).toBe(true);
    expect(app.getCurrentUser()?.displayName).toBe('Mike');

    app.stopGuestMode();
    expect(app.getCurrentUser()).toBeNull();
  });

  it('never replaces a signed-in member', async () => {
    const member = JSON.stringify({ id: 'member', username: 'member' });
    localStorage.setItem(key, member);
    const app = await build(chainId);
    expect(await app.ensureGuestIdentity()).toBeNull();
    expect(localStorage.getItem(key)).toBe(member);
  });
});

it('leaves a member of another chain alone', async () => {
  const member = JSON.stringify({ id: 'member', username: 'member' });
  localStorage.setItem('me', member);
  const app = await build('');
  expect((await app.ensureGuestIdentity())?._guest).toBe(true);
  app.stopGuestMode();
  expect(localStorage.getItem('me')).toBe(member);
});
