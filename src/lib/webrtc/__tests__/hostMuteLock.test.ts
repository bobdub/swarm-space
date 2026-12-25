import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', async (original) => ({
  ...(await original<object>()),
  getLocalMeshPeerId: () => 'peer-self',
}));
import { WebRTCManager } from '../manager';

let manager: WebRTCManager;
afterEach(() => manager.destroy());

describe('meeting host mute lock', () => {
  it('keeps the microphone closed until lifted, and never reopens it by itself', () => {
    manager = new WebRTCManager('u1', 'Guest');
    manager.toggleAudio(true);
    manager.setHostMuteLock(true);
    manager.toggleAudio(true);
    expect(manager.isSelfMuted()).toBe(true);
    manager.setHostMuteLock(false);
    expect(manager.isSelfMuted()).toBe(true);
    manager.toggleAudio(true);
    expect(manager.isSelfMuted()).toBe(false);
  });

  it('lets only the host mute, unmute and ban', async () => {
    manager = new WebRTCManager('u1', 'Host');
    await manager.joinRoom('meeting:peer-self:sync');
    manager.mutePeer('peer-a');
    expect(manager.getCurrentRoom()?.mutedPeers).toEqual([]);
    manager.setRoomHost('meeting:peer-self:sync', true);
    manager.mutePeer('peer-a');
    expect(manager.getCurrentRoom()?.mutedPeers).toEqual(['peer-a']);
    manager.unmutePeer('peer-a');
    manager.banPeer('peer-a');
    expect(manager.getCurrentRoom()).toMatchObject({ mutedPeers: [], bannedPeers: ['peer-a'] });
  });
});
