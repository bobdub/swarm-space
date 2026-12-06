import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  startSignalingBridge,
  stopSignalingBridge,
  sendRoomChatMessage,
  getRoomChatMessages,
} from '../webrtcSignalingBridge.standalone';
import {
  _resetPrivateProjectRoomsForTests,
  deliverPrivateRoomSignal,
  isPrivateRoomMember,
  notePrivateProjectRoom,
  setPrivateRoomTransport,
} from '../../p2p/privateProjectRooms';

const PRIVATE_ROOM = 'brain-project-secret';
const PUBLIC_ROOM = 'brain-project-open';

function makeMesh(id: string, connected: string[]) {
  const sent: Array<{ to: string; payload: Record<string, unknown> }> = [];
  let handler: ((from: string, p: unknown) => void) | null = null;
  const mesh = {
    broadcast: (_c: string, payload: unknown) => { for (const to of connected) sent.push({ to, payload: payload as Record<string, unknown> }); },
    send: async (_c: string, to: string, payload: unknown) => { sent.push({ to, payload: payload as Record<string, unknown> }); return true; },
    onMessage: (c: string, h: (from: string, p: unknown) => void) => { if (c !== 'webrtc-signal') return () => {}; handler = h; return () => { handler = null; }; },
    getConnectedPeerIds: () => connected,
    getPeerId: () => id,
  };
  return { mesh, sent, deliver: (from: string, p: unknown) => handler?.(from, p) };
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  _resetPrivateProjectRoomsForTests();
  notePrivateProjectRoom({ id: 'secret', owner: 'owner', members: ['owner', 'guest'], settings: { visibility: 'private' } });
  notePrivateProjectRoom({ id: 'open', owner: 'owner', members: ['owner'], settings: { visibility: 'public' } });
});
afterEach(() => { stopSignalingBridge(); _resetPrivateProjectRoomsForTests(); });

describe('private project rooms', () => {
  it('knows who is in a private project', () => {
    expect(isPrivateRoomMember(PRIVATE_ROOM, 'guest')).toBe(true);
    expect(isPrivateRoomMember(PRIVATE_ROOM, 'stranger')).toBe(false);
    expect(isPrivateRoomMember(PUBLIC_ROOM, 'owner')).toBe(false);
  });

  it('sends a private room chat line only through the member transport', () => {
    const viaTransport: Array<{ roomId: string; payload: Record<string, unknown> }> = [];
    setPrivateRoomTransport({
      broadcast: (roomId, payload) => { viaTransport.push({ roomId, payload: payload as Record<string, unknown> }); },
      sendTo: () => true,
    });
    const a = makeMesh('A', ['B', 'C']);
    startSignalingBridge(a.mesh as never);
    a.sent.length = 0;

    sendRoomChatMessage(PRIVATE_ROOM, 'members only', 'owner', 'Owner', undefined, undefined, undefined, { infinityLearn: true });
    expect(a.sent.filter((s) => s.payload.roomId === PRIVATE_ROOM)).toHaveLength(0);
    const line = viaTransport.find((s) => s.payload.msgType === 'chat-message');
    expect(line?.roomId).toBe(PRIVATE_ROOM);
    // Infinity never learns from a private project's chat.
    expect((line?.payload.data as { infinityLearn?: boolean }).infinityLearn).toBeUndefined();

    sendRoomChatMessage(PUBLIC_ROOM, 'hello all', 'owner', 'Owner');
    expect(a.sent.some((s) => s.payload.roomId === PUBLIC_ROOM && s.payload.msgType === 'chat-message')).toBe(true);
  });

  it('drops private room lines that arrive on the public channel, takes them from the member path', () => {
    const b = makeMesh('B', ['A']);
    startSignalingBridge(b.mesh as never);
    const line = { msgType: 'chat-message', from: 'A', roomId: PRIVATE_ROOM, userId: 'owner', username: 'Owner', data: { id: 'x1', text: 'secret plans', ts: Date.now() }, ts: Date.now() };

    b.deliver('A', line);
    expect(getRoomChatMessages(PRIVATE_ROOM)).toHaveLength(0);

    deliverPrivateRoomSignal('A', line);
    expect(getRoomChatMessages(PRIVATE_ROOM).map((m) => m.text)).toEqual(['secret plans']);
  });
});
