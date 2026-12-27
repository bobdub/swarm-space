import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { user: null as Record<string, unknown> | null, isReady: true },
  p2p: { isEnabled: false, isConnecting: false, enable: vi.fn(async () => {}) },
  linkOpenedAt: 0,
}));
vi.mock('@/hooks/useAuthReady', () => ({ useAuthReady: () => mocks.auth }));
vi.mock('@/lib/p2p/linkVisit', () => ({ noteAddress: () => {}, linkOpenedAfter: (at: number) => mocks.linkOpenedAt > at }));
vi.mock('@/contexts/P2PContext', () => ({
  useP2PContext: () => ({
    ...mocks.p2p, stats: { status: 'offline' }, connectToPeer: () => true, getPeerId: () => 'peer-self',
    isPeerBlocked: () => false, getActivePeerConnections: () => [],
  }),
}));

const { enable } = mocks.p2p;
const CAME = Date.parse('2026-01-10T12:00:00Z');
const guest = (id = 'guest-1', at = CAME) => ({ id, username: id, _guest: true, createdAt: new Date(at).toISOString() });
const network = (state: object) => localStorage.setItem('p2p-connection-state', JSON.stringify({ enabled: false, mode: 'swarm', lastConnectedAt: null, ...state }));

/** Open the page as if loaded anew. */
async function open(path: string) {
  vi.resetModules();
  const { BrainInviteConnection } = await import('../BrainInviteConnection');
  const page = () => <MemoryRouter initialEntries={[path]}><BrainInviteConnection /></MemoryRouter>;
  const view = render(page());
  await act(async () => {});
  return { again: async () => { view.rerender(page()); await act(async () => {}); } };
}

beforeEach(() => {
  localStorage.clear();
  enable.mockClear();
  Object.assign(mocks.p2p, { isEnabled: false, isConnecting: false });
  mocks.auth = { user: guest(), isReady: true };
  mocks.linkOpenedAt = 0;
});
afterEach(cleanup);

describe("a guest's network", () => {
  it.each(['/brain', '/meetings', '/arcade', '/sites', '/explore', '/roleplay'])('starts on %s', async (path) => {
    await open(path);
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('waits until the session is known, and for the guest identity', async () => {
    mocks.auth = { user: null, isReady: false };
    const page = await open('/meetings');
    mocks.auth = { user: null, isReady: true };
    await page.again();
    expect(enable).not.toHaveBeenCalled();
    mocks.auth = { user: guest(), isReady: true };
    await page.again();
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('starts although whoever was here before the guest turned it off', async () => {
    network({ turnedOffAt: CAME - 1 });
    await open('/brain');
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('stays off after the guest turned it off, also over a reload', async () => {
    network({ turnedOffAt: CAME + 1 });
    await open('/brain');
    await open('/explore');
    expect(enable).not.toHaveBeenCalled();
  });

  it('starts for a link the guest opened after turning it off', async () => {
    network({ turnedOffAt: CAME + 1 });
    mocks.linkOpenedAt = CAME + 2;
    await open('/explore');
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('starts once per guest, and again for the next guest on the same page', async () => {
    const page = await open('/explore');
    await page.again();
    expect(enable).toHaveBeenCalledTimes(1);
    mocks.auth = { user: guest('guest-2'), isReady: true };
    await page.again();
    expect(enable).toHaveBeenCalledTimes(2);
  });

  it("leaves a member's network to signing in", async () => {
    mocks.auth = { user: { id: 'ada', username: 'ada', createdAt: new Date(CAME).toISOString() }, isReady: true };
    await open('/explore');
    expect(enable).not.toHaveBeenCalled();
  });
});
