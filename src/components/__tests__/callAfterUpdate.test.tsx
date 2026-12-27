import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { CallAfterUpdateHost } from '@/components/CallAfterUpdateHost';
import { clearBrainSync, getBrainSyncRoom, syncBrainRoom } from '@/lib/brain/brainSyncStore';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { endMeetingCall, getMeetingCall, startMeetingCall } from '@/lib/meeting/meetingCall';
import { AppVersionWatch } from '@/lib/p2p/appVersion';
import { _resetPrivateProjectRoomsForTests, isPrivateProjectRoom } from '@/lib/p2p/privateProjectRooms';
import { KEPT_CALL_MS } from '@/lib/session/callAfterUpdate';
import { destroyWebRTCManager, getExistingWebRTCManager, getWebRTCManager } from '@/lib/webrtc/manager';

const mocks = vi.hoisted(() => ({
  user: { id: 'mike-id', username: 'Mike' },
  projects: new Map<string, unknown>(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user, isLoading: false }) }));
vi.mock('@/lib/store', async (original) => ({
  ...await original<typeof import('@/lib/store')>(),
  get: async (_store: string, id: string) => mocks.projects.get(id),
}));

const address = { name: 'team', hostPeerId: 'peer-host' };

function endPage(): void {
  cleanup();
  destroyWebRTCManager();
  clearBrainSync();
  endMeetingCall();
  _resetPrivateProjectRoomsForTests();
}

/** Press Update Now, then let the page go: only tab storage lives on. */
async function update(): Promise<void> {
  const reload = vi.fn();
  const watch = new AppVersionWatch({
    local: { release: 12, id: '' }, fetchDeployed: async () => ({ release: 14, id: '' }),
    reload, isCallActive: () => true, storage: null,
  });
  watch.notePeerRelease({ release: 14, id: '' });
  await waitFor(() => expect(watch.getState().status).toBe('available'));
  watch.refreshNow();
  expect(reload).toHaveBeenCalledTimes(1);
  endPage();
}

beforeEach(() => {
  mocks.user = { id: 'mike-id', username: 'Mike' };
  mocks.projects.clear();
  sessionStorage.clear();
  getWebRTCManager('mike-id', 'Mike');
});
afterEach(() => { vi.restoreAllMocks(); endPage(); });

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('the call after Update Now', () => {
  it('puts a member back in the Brain call, once', async () => {
    render(<CallAfterUpdateHost />);
    syncBrainRoom(BRAIN_ROOM_ID);
    await update();
    expect(getBrainSyncRoom()).toBeNull();

    render(<CallAfterUpdateHost />);
    await waitFor(() => expect(getBrainSyncRoom()).toBe(BRAIN_ROOM_ID));
    expect(getExistingWebRTCManager()?.isSelfMuted()).toBe(false);

    endPage(); // an ordinary reload still ends the call
    render(<CallAfterUpdateHost />);
    await settle();
    expect(getBrainSyncRoom()).toBeNull();
  });

  it('keeps a muted member muted from the start', async () => {
    render(<CallAfterUpdateHost />);
    syncBrainRoom(BRAIN_ROOM_ID);
    getExistingWebRTCManager()?.toggleAudio(false);
    await update();
    expect(getWebRTCManager('mike-id', 'Mike').isSelfMuted()).toBe(true);
    render(<CallAfterUpdateHost />);
    await waitFor(() => expect(getBrainSyncRoom()).toBe(BRAIN_ROOM_ID));
    expect(getExistingWebRTCManager()?.isSelfMuted()).toBe(true);
  });

  it('puts a member back in their meeting without opening a microphone that was off', async () => {
    render(<CallAfterUpdateHost />);
    startMeetingCall(address, true);
    await update();
    render(<CallAfterUpdateHost />);
    await waitFor(() => expect(getMeetingCall()).toMatchObject({ kind: 'meeting', address, startWithMic: false }));
  });

  it('joins nothing after an update made outside a call', async () => {
    render(<CallAfterUpdateHost />);
    await update();
    render(<CallAfterUpdateHost />);
    await settle();
    expect(getBrainSyncRoom()).toBeNull();
    expect(getMeetingCall()).toBeNull();
  });

  it('joins nothing for another account, or long after', async () => {
    render(<CallAfterUpdateHost />);
    syncBrainRoom(BRAIN_ROOM_ID);
    await update();
    mocks.user = { id: 'ann-id', username: 'Ann' };
    render(<CallAfterUpdateHost />);
    await settle();
    expect(getBrainSyncRoom()).toBeNull();

    endPage();
    mocks.user = { id: 'mike-id', username: 'Mike' };
    const later = Date.now() + KEPT_CALL_MS + 1;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    render(<CallAfterUpdateHost />);
    await settle();
    expect(getBrainSyncRoom()).toBeNull();
  });

  it('knows a private project as private before joining its room, and skips one that is gone', async () => {
    const room = 'brain-project-p1';
    mocks.projects.set('p1', { id: 'p1', owner: 'mike-id', members: [], settings: { visibility: 'private' } });
    render(<CallAfterUpdateHost />);
    syncBrainRoom(room);
    await update();
    render(<CallAfterUpdateHost />);
    await waitFor(() => expect(getBrainSyncRoom()).toBe(room));
    expect(isPrivateProjectRoom(room)).toBe(true);

    await update();
    mocks.projects.clear();
    render(<CallAfterUpdateHost />);
    await settle();
    expect(getBrainSyncRoom()).toBeNull();
  });
});
