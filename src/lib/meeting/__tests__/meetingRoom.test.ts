import { describe, expect, it, vi } from 'vitest';
import {
  isMeetingRoom, meetingHostPeerId, meetingNameToSlug, meetingRoomId, meetingTitle, meetingUrl, parseMeetingPath,
} from '../meetingRoom';
import { canonicalInviteHref, dialBrainInviteFirst, parseBrainInvite } from '@/lib/p2p/brainInvite';

describe('meeting links', () => {
  it('turns a typed name into a link and back into the same room', () => {
    const address = { name: meetingNameToSlug("  Bob's Team Sync! "), hostPeerId: 'peer-host1' };
    expect(address.name).toBe('bobs-team-sync');
    const url = meetingUrl('https://swarm-space.lovable.app', address);
    expect(url).toBe('https://swarm-space.lovable.app/chat/bobs-team-sync/peer-host1');
    expect(parseMeetingPath(new URL(url).pathname)).toEqual(address);
    expect(meetingTitle(address.name)).toBe('Bobs team sync');
  });

  it('keeps names in other scripts working through the address bar', () => {
    const address = { name: meetingNameToSlug('Réunion 会議'), hostPeerId: 'peer-host1' };
    expect(parseMeetingPath(new URL(meetingUrl('https://x.test', address)).pathname)).toEqual(address);
  });

  it('refuses paths that are not a meeting', () => {
    for (const path of ['/chat', '/chat/room', '/chat/room/nobody', '/chat/room/peer-a/more', '/chat/%/peer-a', '/chat/---/peer-a']) {
      expect(parseMeetingPath(path)).toBeNull();
    }
  });

  it('names the host in the room id, and separates rooms by host and by name', () => {
    const id = meetingRoomId({ name: 'sync', hostPeerId: 'peer-a' });
    expect(meetingHostPeerId(id)).toBe('peer-a');
    expect(isMeetingRoom(id)).toBe(true);
    expect(meetingHostPeerId('brain-universe-shared')).toBeNull();
    expect(new Set([id, meetingRoomId({ name: 'sync', hostPeerId: 'peer-b' }), meetingRoomId({ name: 'other', hostPeerId: 'peer-a' })]).size).toBe(3);
  });

  it('dials the host through the shared invite coordinator', () => {
    expect(parseBrainInvite('/chat/sync/peer-host', '')).toBe('peer-host');
    expect(canonicalInviteHref('/chat/sync/peer-host', '')).toBeNull();
    expect(canonicalInviteHref('/', '#/chat/sync/peer-host')).toBe('/chat/sync/peer-host');
    const dial = vi.fn(() => true);
    dialBrainInviteFirst({ pathname: '/chat/sync/peer-host', hash: '', selfId: 'peer-me', isBlocked: () => false, dial });
    expect(dial).toHaveBeenCalledWith('peer-host');
  });
});
