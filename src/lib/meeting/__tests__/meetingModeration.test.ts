import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settle } from '@/test/settle';
import {
  announceJoinRoom, getRoomChatMessages, onSignal, sendRoomChatMessage, sendSignalViaMesh, startSignalingBridge, stopSignalingBridge,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';
import {
  __resetMeetingModerationForTests, getMeetingModeration, hostLiftMute, hostMute, hostReadmit, hostRemove,
  hostSetAllowUnmute, isRemovedFromMeeting, isSilencedByHost, mutedEntryFor, startHosting,
} from '../meetingModeration';
import { meetingRoomId } from '../meetingRoom';

const ROOM = meetingRoomId({ name: 'sync', hostPeerId: 'peer-host' });
type Packet = Record<string, unknown> & { msgType: string; data?: { body: string; sig: string } };

/** The bridge is one per page, so each device takes its turn on it. */
function device(id: string, links: string[]) {
  const sent: Array<{ to: string; payload: Packet }> = [];
  let handler: ((from: string, p: unknown) => void) | null = null;
  startSignalingBridge({
    broadcast: (_c, payload) => { for (const to of links) sent.push({ to, payload: payload as Packet }); },
    send: async (_c, to, payload) => { if (!links.includes(to)) return false; sent.push({ to, payload: payload as Packet }); return true; },
    onMessage: (c, h) => { if (c === 'webrtc-signal') handler = h; return () => { handler = null; }; },
    getConnectedPeerIds: () => links,
    getPeerId: () => id,
  });
  return { sent, deliver: (from: string, p: unknown) => handler?.(from, p) };
}

const lists = (sent: Array<{ to: string; payload: Packet }>) => sent.filter((s) => s.payload.msgType === 'room-moderation');
let stopHosting: () => void = () => {};

/** Run a host through `act` and return the last signed list it sent. */
async function hostSends(act: () => void): Promise<Packet> {
  const host = device('peer-host', ['peer-guest']);
  stopHosting = startHosting(ROOM);
  await vi.waitFor(() => expect(lists(host.sent).length).toBeGreaterThan(0));
  host.sent.length = 0;
  act();
  const seq = getMeetingModeration(ROOM).seq;
  await vi.waitFor(() => expect(lists(host.sent).some((s) => JSON.parse(s.payload.data!.body).seq === seq)).toBe(true));
  // Lists are signed side by side, so the newest is not always sent last.
  const packet = lists(host.sent).find((s) => JSON.parse(s.payload.data!.body).seq === seq)!.payload;
  stopHosting();
  stopSignalingBridge();
  __resetMeetingModerationForTests();
  sessionStorage.clear();
  return packet;
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); __resetMeetingModerationForTests(); });
// A list still being signed would otherwise go out in the next test.
afterEach(async () => { await settle(); stopHosting(); stopSignalingBridge(); });

describe('host mute', () => {
  it('locks by default, and can be lifted', async () => {
    const packet = await hostSends(() => hostMute(ROOM, { peerId: 'peer-noisy', userId: 'u1' }));
    const guest = device('peer-guest', ['peer-host']);
    guest.deliver('peer-host', packet);
    await vi.waitFor(() => expect(isSilencedByHost(ROOM, 'peer-noisy')).toBe(true));
    // The same person is heard as usual in any other room.
    expect(isSilencedByHost('brain-universe-shared', 'peer-noisy')).toBe(false);
    // Rejoining from another device does not shake it off.
    expect(mutedEntryFor(getMeetingModeration(ROOM), 'peer-other', 'u1')?.locked).toBe(true);
    stopSignalingBridge();

    const lifted = await hostSends(() => hostLiftMute(ROOM, { peerId: 'peer-noisy', userId: 'u1' }));
    device('peer-guest', ['peer-host']).deliver('peer-host', lifted);
    await vi.waitFor(() => expect(getMeetingModeration(ROOM).seq).toBeGreaterThan(0));
    expect(isSilencedByHost(ROOM, 'peer-noisy')).toBe(false);
  });

  it('leaves the choice to the guest when the host allows unmuting', async () => {
    const packet = await hostSends(() => {
      hostMute(ROOM, { peerId: 'peer-a' });
      hostSetAllowUnmute(ROOM, true);
      hostMute(ROOM, { peerId: 'peer-b' });
    });
    device('peer-guest', ['peer-host']).deliver('peer-host', packet);
    await vi.waitFor(() => expect(getMeetingModeration(ROOM).muted).toHaveLength(2));
    expect(getMeetingModeration(ROOM).muted.every((m) => !m.locked)).toBe(true);
    expect(isSilencedByHost(ROOM, 'peer-a')).toBe(false);
  });
});

describe('host remove', () => {
  it('shuts the person out of the room for everyone, by device and by account', async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-bad', userId: 'u-bad', name: 'Bad' }));
    const guest = device('peer-guest', ['peer-host', 'peer-bad']);
    announceJoinRoom(ROOM, 'u-guest', 'Guest');
    const signals: string[] = [];
    const off = onSignal((s) => signals.push(`${s.msgType} ${s.from}`));
    guest.deliver('peer-host', packet);
    await vi.waitFor(() => expect(signals).toContain('leave-room peer-bad'));
    signals.length = 0;
    guest.sent.length = 0;

    guest.deliver('peer-bad', { msgType: 'join-room', from: 'peer-bad', roomId: ROOM, ts: Date.now() + 5000 });
    guest.deliver('peer-bad', { msgType: 'offer', from: 'peer-bad', to: 'peer-guest', roomId: ROOM, data: {}, ts: 2 });
    guest.deliver('peer-bad', { msgType: 'chat-message', from: 'peer-bad', roomId: ROOM, data: { text: 'hi' }, ts: 3 });
    // The same account on a second device, first with its name on, then without.
    guest.deliver('peer-bad2', { msgType: 'join-room', from: 'peer-bad2', userId: 'u-bad', roomId: ROOM, ts: Date.now() + 5000 });
    guest.deliver('peer-bad2', { msgType: 'offer', from: 'peer-bad2', to: 'peer-guest', roomId: ROOM, data: {}, ts: 4 });
    expect(signals.filter((s) => !s.startsWith('leave-room'))).toEqual([]);
    expect(getRoomChatMessages(ROOM)).toEqual([]);
    expect(guest.sent).toEqual([]);

    // What the room says no longer goes to them, though they are a neighbour.
    sendRoomChatMessage(ROOM, 'just us', 'u-guest', 'Guest');
    expect(guest.sent.map((s) => s.to)).toEqual(['peer-host']);
    off();
  });

  it('never asks them to carry anything for two people without a direct link', async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-bad' }));
    const guest = device('peer-guest', ['peer-host', 'peer-bad']);
    announceJoinRoom(ROOM, 'u-guest', 'Guest');
    // Before the removal they said they reach the far guest directly.
    guest.deliver('peer-bad', { msgType: 'join-room', from: 'peer-bad', roomId: ROOM, ts: Date.now() });
    guest.deliver('peer-bad', { msgType: 'room-heartbeat', from: 'peer-bad', roomId: ROOM, data: { links: ['peer-far'] }, ts: Date.now() + 1 });
    guest.deliver('peer-host', { msgType: 'join-room', from: 'peer-far', roomId: ROOM, hops: 1, ts: Date.now() + 2 });
    guest.deliver('peer-host', packet);
    await vi.waitFor(() => expect(isRemovedFromMeeting(ROOM, 'peer-bad')).toBe(true));
    guest.sent.length = 0;

    // Past the short hold for a direct channel, call setup takes the fallback.
    sendSignalViaMesh('peer-far', ROOM, 'offer', { sdp: 'x' });
    await vi.waitFor(() => expect(guest.sent.some((s) => s.to === 'peer-host' && s.payload.msgType === 'offer')).toBe(true));
    expect(guest.sent.filter((s) => s.to === 'peer-bad' && s.payload.msgType !== 'room-moderation')).toEqual([]);
  });

  it('can be undone, and is still in force after the host reloads', async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-bad', userId: 'u-bad' }));
    const host = device('peer-host', ['peer-guest', 'peer-bad']);
    stopHosting = startHosting(ROOM);
    await vi.waitFor(() => expect(isRemovedFromMeeting(ROOM, 'peer-bad')).toBe(true));
    expect(JSON.parse(packet.data!.body).key).toBe(JSON.parse(lists(host.sent)[0]?.payload.data!.body ?? packet.data!.body).key);
    // They knock: the host tells them why nobody answers.
    await vi.waitFor(() => expect(lists(host.sent).length).toBeGreaterThan(0));
    host.sent.length = 0;
    host.deliver('peer-bad', { msgType: 'join-room', from: 'peer-bad', roomId: ROOM, ts: Date.now() });
    await vi.waitFor(() => expect(lists(host.sent).some((s) => s.to === 'peer-bad')).toBe(true));
    hostReadmit(ROOM, { peerId: 'peer-bad', userId: 'u-bad' });
    expect(isRemovedFromMeeting(ROOM, 'peer-bad', 'u-bad')).toBe(false);
  });
});

describe('only the host is obeyed', () => {
  it('refuses a first list from anyone but the host in the link', async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-victim' }));
    const guest = device('peer-guest', ['peer-evil']);
    guest.deliver('peer-evil', packet);
    await settle();
    expect(getMeetingModeration(ROOM).seq).toBe(0);
  });

  it('refuses a first list that was only forwarded over the link to the host', async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-victim' }));
    const guest = device('peer-guest', ['peer-host']);
    guest.deliver('peer-host', { ...packet, from: 'peer-evil', hops: 1 });
    guest.deliver('peer-host', { ...packet, from: 'peer-evil', mid: 'm2' });
    guest.deliver('peer-host', { ...packet, mid: 'm3', hops: 1 });
    await settle();
    expect(getMeetingModeration(ROOM).seq).toBe(0);
  });

  it("never passes on someone else's list from the host's device", async () => {
    const packet = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-victim' }));
    const host = device('peer-host', ['peer-evil', 'peer-guest']);
    announceJoinRoom(ROOM, 'u-host', 'Host');
    host.sent.length = 0;
    // A negative count would come out of one hop looking first-hand.
    host.deliver('peer-evil', { ...packet, from: 'peer-evil', hops: -1 });
    host.deliver('peer-evil', { ...packet, from: 'peer-evil', to: 'peer-guest', mid: 'm2', hops: -1 });
    await settle();
    expect(lists(host.sent)).toEqual([]);
  });

  it('refuses another key, a changed list and an old list once it knows the host', async () => {
    const older = await hostSends(() => hostMute(ROOM, { peerId: 'peer-a' }));
    const newer = await hostSends(() => hostLiftMute(ROOM, { peerId: 'peer-a' }));
    localStorage.clear();
    const impostor = await hostSends(() => { for (let i = 0; i < 9; i++) hostRemove(ROOM, { peerId: 'peer-victim' }); });

    const guest = device('peer-guest', ['peer-host', 'peer-evil']);
    guest.deliver('peer-host', newer);
    await vi.waitFor(() => expect(getMeetingModeration(ROOM).seq).toBeGreaterThan(0));
    const { seq } = getMeetingModeration(ROOM);
    const forged = { ...newer, mid: 'x', data: { ...newer.data!, body: newer.data!.body.replace(`"seq":${seq}`, `"seq":${seq + 5}`) } };
    guest.deliver('peer-host', forged);
    guest.deliver('peer-evil', { ...impostor, mid: 'y' });
    guest.deliver('peer-host', { ...older, mid: 'z' });
    await settle();
    expect(getMeetingModeration(ROOM)).toMatchObject({ seq, muted: [], removed: [] });
  });

  it('takes a newer list passed on by another guest once the host is known', async () => {
    const first = await hostSends(() => hostMute(ROOM, { peerId: 'peer-a' }));
    const second = await hostSends(() => hostRemove(ROOM, { peerId: 'peer-a' }));
    const guest = device('peer-guest', ['peer-host', 'peer-friend']);
    guest.deliver('peer-host', first);
    await vi.waitFor(() => expect(isSilencedByHost(ROOM, 'peer-a')).toBe(true));
    guest.deliver('peer-friend', second);
    await vi.waitFor(() => expect(isRemovedFromMeeting(ROOM, 'peer-a')).toBe(true));
  });
});
