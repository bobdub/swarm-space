import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const user = { id: 'user-1', username: 'ada' };
  let phase = 'off';
  const listeners = new Set<(phase: string) => void>();
  const setPhase = (next: string) => {
    phase = next;
    listeners.forEach((listener) => listener(next));
  };
  const engine = () => ({
    getPhase: () => phase,
    start: vi.fn(async () => { setPhase('online'); }),
    stop: vi.fn(() => { setPhase('off'); }),
    getStats: () => ({ phase, connectedPeers: 0, contentItems: 0 }),
    onPhaseChange: (listener: (phase: string) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onPeersChange: () => () => {},
    onLibraryChange: () => () => {},
    onTabChange: () => () => {},
    isInAnotherTab: () => false,
    getPeerDetails: () => [],
    getLibrary: () => [],
    connectToPeer: vi.fn(() => true),
    disconnectPeer: vi.fn(),
    isBlocked: () => false,
    blockPeer: vi.fn(),
    unblockPeer: vi.fn(),
  });
  return {
    user,
    auth: { user: user as typeof user | null, isReady: true },
    mesh: engine(),
    builder: { ...engine(), getPhase: () => 'off', stop: vi.fn() },
    /** What a closed page leaves behind: nothing runs. */
    pageGone: () => { listeners.clear(); phase = 'off'; },
  };
});

vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => mocks.mesh }));
vi.mock('@/lib/p2p/builderMode.standalone-archived', () => ({ getStandaloneBuilderMode: () => mocks.builder }));
vi.mock('@/hooks/useAuthReady', () => ({ useAuthReady: () => mocks.auth }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => mocks.auth.user }));
vi.mock('@/lib/p2p/manager', () => ({ P2PManager: class {}, setActiveP2PManager: () => {} }));
vi.mock('@/lib/p2p/peerjs-adapter', () => ({ createDefaultPeerJSSignalingConfig: () => ({ endpoints: [] }) }));
vi.mock('@/lib/p2p/replication', () => ({ verifyManifestSignature: vi.fn(), verifyPostSignature: vi.fn() }));
vi.mock('@/lib/p2p/accountNodeBlocks', () => ({ applyNodeBlocks: async () => {}, NODE_BLOCKS_EVENT: 'node-blocks' }));
vi.mock('@/lib/p2p/blockPersistence', () => ({
  getBlockPersistenceSnapshot: () => ({ entries: [] }),
  loadPersistentBlocklist: async () => [],
  persistBlocklistEntries: async () => {},
}));
vi.mock('@/lib/p2p/userCell', () => ({ cellAllowsMeshBroadcast: () => true }));
vi.mock('@/lib/p2p/peerWalletConnections', () => ({ peerWalletConnections: () => [] }));
vi.mock('@/lib/achievements', () => ({ evaluateAchievementEvent: async () => {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { mesh, builder } = mocks;
const NOW = new Date('2026-01-10T12:00:00Z').getTime();
const MINUTE = 60_000;

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const stored = (key = 'p2p-connection-state') => JSON.parse(localStorage.getItem(key) ?? '{}');

/** Render the hook from whatever is loaded and stored. */
async function mount() {
  const { useP2P } = await import('../useP2P');
  const view = renderHook(() => useP2P());
  await settle();
  return view;
}

type View = Awaited<ReturnType<typeof mount>>;

/** Close the page, let time pass, and open it again: only storage survives. */
async function reload(view: View, closedForMs = 0) {
  view.unmount();
  mocks.pageGone();
  vi.resetModules();
  vi.setSystemTime(Date.now() + closedForMs);
  mesh.start.mockClear();
  mesh.stop.mockClear();
  return mount();
}

const press = async (action: () => unknown) => { await act(async () => { await action(); }); };
const pause = (view: View, autoResumeMs?: number) =>
  press(() => view.result.current.setControlFlag('paused', true, autoResumeMs ? { autoResumeMs } : undefined));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  localStorage.clear();
  localStorage.setItem('p2p-connection-state', JSON.stringify({ enabled: true, mode: 'swarm', lastConnectedAt: null }));
  vi.resetModules();
  vi.clearAllMocks();
  mocks.pageGone();
  mocks.auth = { user: mocks.user, isReady: true };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a paused network', () => {
  it('starts on its own while it is not paused', async () => {
    const view = await mount();
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.isEnabled).toBe(true);
  });

  it('stops, and re-renders, remounts and reloads do not start it', async () => {
    const view = await mount();
    mesh.start.mockClear();
    await pause(view);
    expect(mesh.stop).toHaveBeenCalled();
    expect(stored()).toMatchObject({ enabled: true, turnedOffAt: NOW });

    mocks.auth = { user: { ...mocks.user }, isReady: true };
    view.rerender();
    await settle(MINUTE);
    view.unmount();
    const again = await mount();
    await settle(MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();

    const reloaded = await reload(again, 60 * MINUTE);
    await settle(MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();
    expect(reloaded.result.current.isEnabled).toBe(false);
    expect(reloaded.result.current.controls.paused).toBe(true);
  });

  it('is not started by a boot that was still waiting for an idle moment', async () => {
    localStorage.setItem('swarm-loading-priority', 'social');
    vi.stubGlobal('requestIdleCallback', undefined);
    try {
      const view = await mount();
      expect(mesh.start).not.toHaveBeenCalled();
      await pause(view);
      await settle(MINUTE);
      expect(mesh.start).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([['at once', false], ['after a reload', true]])('starts on Resume %s', async (_when, afterReload) => {
    let view = await mount();
    await pause(view);
    if (afterReload) view = await reload(view);
    mesh.start.mockClear();
    await press(() => view.result.current.setControlFlag('paused', false));
    await settle();
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.isEnabled).toBe(true);
    expect(stored().turnedOffAt).toBeNull();
  });

  it('starts on enable(), which ends the pause for good', async () => {
    let view = await mount();
    await pause(view, 5 * MINUTE);
    mesh.start.mockClear();
    await press(() => view.result.current.enable());
    await settle();
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.controls.paused).toBe(false);
    expect(stored('p2p-user-controls').paused).toBe(false);
    expect(stored()).toMatchObject({ enabled: true, turnedOffAt: null, resumeAt: null });

    view = await reload(view);
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.isEnabled).toBe(true);
  });
});

describe('a pause with a time limit', () => {
  it('ends at that time and not before', async () => {
    const view = await mount();
    await pause(view, 5 * MINUTE);
    mesh.start.mockClear();
    expect(view.result.current.controlResumes.paused).toBe(NOW + 5 * MINUTE);
    await settle(5 * MINUTE - 1);
    expect(mesh.start).not.toHaveBeenCalled();
    await settle(1);
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.controls.paused).toBe(false);
    expect(view.result.current.controlResumes.paused).toBeUndefined();
  });

  it('keeps its end over a reload', async () => {
    const view = await reload(await mount().then(async (v) => { await pause(v, 5 * MINUTE); return v; }), 2 * MINUTE);
    expect(view.result.current.controlResumes.paused).toBe(NOW + 5 * MINUTE);
    await settle(3 * MINUTE - 1);
    expect(mesh.start).not.toHaveBeenCalled();
    await settle(1);
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.controls.paused).toBe(false);
  });

  it('is over when the time passed while the page was closed', async () => {
    let view = await mount();
    await pause(view, 5 * MINUTE);
    view = await reload(view, 60 * MINUTE);
    await settle();
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.controls.paused).toBe(false);
    expect(view.result.current.isEnabled).toBe(true);
  });

  it('does not end a Disconnect that came after it', async () => {
    const view = await mount();
    await pause(view, 5 * MINUTE);
    mesh.start.mockClear();
    await press(() => view.result.current.disable());
    await settle(10 * MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ enabled: false, resumeAt: null });
  });
});

describe('Disconnect', () => {
  it('holds over a reload, and switching Auto-connect on does not undo it', async () => {
    let view = await mount();
    await press(() => view.result.current.disable());
    expect(mesh.stop).toHaveBeenCalled();
    expect(stored()).toMatchObject({ enabled: false, turnedOffAt: NOW });

    view = await reload(view, 60 * MINUTE);
    await settle(MINUTE);
    await press(() => view.result.current.setControlFlag('autoConnect', false));
    await press(() => view.result.current.setControlFlag('autoConnect', true));
    // Pressed again while it is on already.
    await press(() => view.result.current.setControlFlag('autoConnect', true));
    await settle(MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();
    expect(view.result.current.isEnabled).toBe(false);
  });

  it('ends with enable()', async () => {
    const view = await mount();
    await press(() => view.result.current.disable());
    mesh.start.mockClear();
    await press(() => view.result.current.enable());
    expect(mesh.start).toHaveBeenCalledTimes(1);
    expect(stored()).toMatchObject({ enabled: true, turnedOffAt: null });
  });

  it('counts in every tab: one made in another tab turns this one off, and connecting there turns it on', async () => {
    const view = await mount();
    await act(async () => { await view.result.current.enable(); });
    expect(view.result.current.isEnabled).toBe(true);
    const fromOtherTab = async (state: object) => {
      const newValue = JSON.stringify({ ...stored(), ...state });
      localStorage.setItem('p2p-connection-state', newValue);
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'p2p-connection-state', newValue })); });
      await settle(3_000);
    };
    await fromOtherTab({ enabled: false, turnedOffAt: Date.now(), resumeAt: null });
    expect(view.result.current.isEnabled).toBe(false);
    expect(mesh.getPhase()).toBe('off');
    await fromOtherTab({ enabled: true, turnedOffAt: null });
    expect(view.result.current.isEnabled).toBe(true);
  });

  it('is not what logging out does', async () => {
    let view = await mount();
    await press(() => { mocks.auth = { ...mocks.auth, user: null }; window.dispatchEvent(new Event('user-logout')); });
    view.rerender();
    expect(mesh.stop).toHaveBeenCalled();
    expect(stored().enabled).toBe(true);
    expect(stored().turnedOffAt).toBeFalsy();

    mocks.auth = { user: mocks.user, isReady: true };
    view = await reload(view);
    expect(mesh.start).toHaveBeenCalledTimes(1);
  });

  it('holds in builder mode too', async () => {
    localStorage.setItem('p2p-connection-state', JSON.stringify({ enabled: true, mode: 'builder', lastConnectedAt: null }));
    let view = await mount();
    expect(view.result.current.isEnabled).toBe(true);
    await press(() => view.result.current.disable());
    expect(builder.stop).toHaveBeenCalled();
    view = await reload(view);
    expect(view.result.current.isEnabled).toBe(false);
    expect(mesh.start).not.toHaveBeenCalled();
  });
});

describe('one peer', () => {
  it('stays disconnected: a Connect still trying is cancelled', async () => {
    const view = await mount();
    const manual = await import('@/lib/p2p/manualConnect');
    manual.requestManualConnect('peer-abc');
    manual.requestManualConnect('peer-other');
    await press(() => view.result.current.disconnectFromPeer('peer-abc'));
    expect([...manual.getManualConnects().keys()]).toEqual(['peer-other']);
    expect(mesh.disconnectPeer).toHaveBeenCalledWith('peer-abc');
  });

  it.each([
    ['person', { manual: true }],
    ['person', { manual: true, source: 'manual-connect' }],
    ['link', { manual: true, source: 'brain-invite' }],
    ['link', { manual: true, source: 'preview-mode-dial' }],
    ['auto', {}],
    ['auto', { manual: false, source: 'brain-invite' }],
  ])('is dialed as "%s" for %o', async (intent, options) => {
    const view = await mount();
    act(() => { view.result.current.connectToPeer(' peer-abc ', options); });
    expect(mesh.connectToPeer).toHaveBeenCalledWith('peer-abc', intent);
  });
});

describe('a pause and other ways to switch', () => {
  it('is over once signing in turns the network on', async () => {
    const view = await mount();
    await pause(view);
    const { updateConnectionState } = await import('@/lib/p2p/connectionState');
    await press(() => updateConnectionState({ enabled: true }));
    await settle();
    expect(view.result.current.isEnabled).toBe(true);
    expect(view.result.current.controls.paused).toBe(false);
  });

  it('leaves the network off when it was also disconnected', async () => {
    const view = await mount();
    await pause(view);
    await press(() => view.result.current.disable());
    mesh.start.mockClear();
    await press(() => view.result.current.setControlFlag('paused', false));
    await settle(MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();
  });

  it('waits for an account when its time ends after logging out', async () => {
    const view = await mount();
    await pause(view, 5 * MINUTE);
    mesh.start.mockClear();
    mocks.auth = { user: null, isReady: true };
    view.rerender();
    await settle(6 * MINUTE);
    expect(mesh.start).not.toHaveBeenCalled();
    expect(stored().turnedOffAt).toBe(NOW);
  });

  it('forgets a Connect made with the Node ID of a peer disconnected since', async () => {
    const view = await mount();
    const { requestManualConnect, getManualConnects } = await import('@/lib/p2p/manualConnect');
    requestManualConnect('0123456789abcdef');
    await press(() => view.result.current.disconnectFromPeer('peer-0123456789ab-xyz'));
    expect(getManualConnects().size).toBe(0);
  });
});
