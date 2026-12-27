import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/p2p/contentLookup', () => ({ startContentLookupResponder: () => {} }));

/** Load the modules as a page opened at `openedAt` would. */
async function openPage(type: string | null, openedAt: number) {
  vi.resetModules();
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (type ? [{ type }] : []) as unknown as PerformanceEntryList,
  );
  vi.spyOn(performance, 'timeOrigin', 'get').mockReturnValue(openedAt);
  return {
    ...(await import('../connectionState')),
    ...(await import('../linkVisit')),
    ...(await import('../brainInvite')),
  };
}

const OPENED = 1_000_000;

beforeEach(() => {
  vi.useFakeTimers({ now: OPENED });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('starting the network for a link', () => {
  it('is allowed for someone who never turned it off', async () => {
    const page = await openPage('reload', OPENED);
    expect(page.mayStartNetwork()).toBe(true);
    page.updateConnectionState({ enabled: true });
    expect(page.mayStartNetwork()).toBe(true);
  });

  it('is not allowed once it is turned off, until a link is opened later', async () => {
    const page = await openPage('navigate', OPENED);
    page.updateConnectionState({ enabled: false, turnedOffAt: OPENED + 10 });
    expect(page.mayStartNetwork()).toBe(false);

    page.noteLinkOpened(OPENED + 10);
    expect(page.mayStartNetwork()).toBe(false);
    page.noteLinkOpened(OPENED + 11);
    expect(page.mayStartNetwork()).toBe(true);

    page.updateConnectionState({ enabled: false, turnedOffAt: OPENED + 20 });
    expect(page.mayStartNetwork()).toBe(false);
  });

  it('counts a new address inside the app as opening a link, not the address of a reloaded page', async () => {
    const page = await openPage('reload', OPENED);
    vi.advanceTimersByTime(5);
    page.noteAddress('/arcade/chess#peer-far1');
    page.noteAddress('/arcade/chess#peer-far1');
    expect(page.linkOpenedAfter(OPENED)).toBe(false);
    page.noteAddress('/arcade/ludo#peer-far1');
    expect(page.linkOpenedAfter(OPENED)).toBe(true);
  });

  it('is allowed after Retry on an invite', async () => {
    const page = await openPage('navigate', OPENED);
    page.updateConnectionState({ enabled: false, turnedOffAt: Date.now() });
    expect(page.mayStartNetwork()).toBe(false);
    vi.advanceTimersByTime(5);
    page.retryBrainInvite();
    expect(page.mayStartNetwork()).toBe(true);
  });

  it.each([
    ['reload', false],
    ['back_forward', false],
    ['navigate', true],
    // No navigation timing: take it for a new visit.
    [null, true],
  ])('after a turn-off, a page load of type %s: %s', async (type, allowed) => {
    localStorage.setItem('p2p-connection-state', JSON.stringify({ enabled: false, mode: 'swarm', turnedOffAt: OPENED }));
    const page = await openPage(type, OPENED + 1000);
    expect(page.linkOpenedAfter(OPENED)).toBe(allowed);
    expect(page.mayStartNetwork()).toBe(allowed);
  });

  it('needs no link once the network is enabled again', async () => {
    const page = await openPage('reload', OPENED);
    page.updateConnectionState({ turnedOffAt: OPENED, resumeAt: OPENED + 99 });
    page.updateConnectionState({ mode: 'swarm' });
    expect(page.mayStartNetwork()).toBe(false);
    page.updateConnectionState({ enabled: true });
    expect(page.loadConnectionState()).toMatchObject({ turnedOffAt: null, resumeAt: null });
    expect(page.mayStartNetwork()).toBe(true);
  });
});

describe('the "local" loading point', () => {
  it.each([
    ['leaves the mesh off after a pause', OPENED, false],
    ['turns the mesh back on otherwise', null, true],
  ])('%s', async (_name, turnedOffAt, enabled) => {
    vi.resetModules();
    localStorage.setItem('p2p-connection-state', JSON.stringify({ enabled: true, mode: 'swarm', turnedOffAt }));
    localStorage.setItem('swarm-mesh-flags', JSON.stringify({ enabled: false }));
    const chain = await import('@/lib/guardrails/loadingChain');
    chain.registerDefaultPoints();
    await chain.getLoadingPoint('local')!.start();
    expect(JSON.parse(localStorage.getItem('swarm-mesh-flags')!).enabled).toBe(enabled);
  });
});
