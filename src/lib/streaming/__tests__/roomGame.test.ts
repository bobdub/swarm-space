import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceJoinRoom, onRoomGame, sendRoomGame, startSignalingBridge, stopSignalingBridge } from '../webrtcSignalingBridge.standalone';

type Sent = { to: string; payload: Record<string, unknown> };

function device(id: string, links: string[]) {
  const sent: Sent[] = [];
  let handler: ((from: string, p: unknown) => void) | null = null;
  startSignalingBridge({
    broadcast: (_c, payload) => { for (const to of links) sent.push({ to, payload: payload as Sent['payload'] }); },
    send: async (_c, to, payload) => { if (!links.includes(to)) return false; sent.push({ to, payload: payload as Sent['payload'] }); return true; },
    onMessage: (c, h) => { if (c === 'webrtc-signal') handler = h; return () => { handler = null; }; },
    getConnectedPeerIds: () => links,
    getPeerId: () => id,
  });
  return { sent, deliver: (from: string, p: unknown) => handler?.(from, p) };
}

const games = (sent: Sent[]) => sent.filter((s) => s.payload.msgType === 'room-game');
afterEach(() => stopSignalingBridge());

describe('room game messages', () => {
  it('reach the game once, and are passed on to members without a direct link', () => {
    const a = device('peer-a', ['peer-b']);
    sendRoomGame('roleplay-shared', { t: 'x' });
    const packet = games(a.sent)[0].payload;
    stopSignalingBridge();

    const b = device('peer-b', ['peer-a', 'peer-c']);
    announceJoinRoom('roleplay-shared', 'ub', 'B');
    const heard = vi.fn();
    const off = onRoomGame(heard);
    b.deliver('peer-a', packet);
    b.deliver('peer-c', packet);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith('roleplay-shared', 'peer-a', { t: 'x' });
    expect(games(b.sent).map((s) => s.to)).toEqual(['peer-c']);
    off();
  });

  it('meant for one member go to that member only', () => {
    const b = device('peer-b', ['peer-a', 'peer-c']);
    const heard = vi.fn();
    const off = onRoomGame(heard);
    b.deliver('peer-a', { msgType: 'room-game', from: 'peer-a', to: 'peer-c', roomId: 'roleplay-shared', data: {}, mid: 'm1', ts: 1 });
    expect(heard).not.toHaveBeenCalled();
    expect(games(b.sent).map((s) => s.to)).toEqual(['peer-c']);
    off();
  });
});
