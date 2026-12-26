import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getRoomChatMessages, getRoomReactions, mergeRoomChatHistory, onRoomChatMessage, onRoomReactions, sendRoomChatMessage,
  startSignalingBridge, stopSignalingBridge, type RoomChatMessage,
} from '../../streaming/webrtcSignalingBridge.standalone';
import { fitsRelay } from '../../p2p/meshRelayPolicy';
import { MAX_REACTIONS_EACH, readReaction, reactionLine, tallyReactions, type SaidReaction } from '../reactions';

const say = (n: number, userId: string, emoji: string, on = true, target = 'm'): SaidReaction =>
  ({ id: `r${n}`, ts: n, userId, name: userId.toUpperCase(), emoji, on, target });

describe('reaction lines', () => {
  it('names a message by any id chat uses', () => {
    for (const target of ['0f8c-1', 'infinity:0f8c-1', 'brain-project-x:peer-1:17:ab', 'odd (id)*!'])
      for (const emoji of ['❤️', '👍', '✊', '⚡', '👍🏽', '👩‍🚀'])
        expect(readReaction(reactionLine({ target, emoji, on: false }))).toEqual({ target, emoji, on: false });
  });

  it('takes nothing else for a reaction', () => {
    const mark = reactionLine({ target: 'm', emoji: '👍', on: true });
    for (const text of ['👍', `see ${mark}`, `${mark}\nmore`, mark.replace('👍', 'free'), mark.replace('👍', '👍x')]) expect(readReaction(text)).toBeNull();
  });
});

describe('tallies', () => {
  it('counts each person once, and the newest say stands in any order', () => {
    const said = [say(1, 'a', '👍'), say(2, 'b', '👍'), say(3, 'a', '🔥'), say(5, 'b', '👍', false), say(4, 'b', '👍')];
    const expected = [{ emoji: '👍', count: 1, mine: true, names: ['You'] }, { emoji: '🔥', count: 1, mine: true, names: ['You'] }];
    expect(tallyReactions(said, 'a').get('m')).toEqual(expected);
    expect(tallyReactions([...said].reverse(), 'a').get('m')).toEqual(expected);
  });

  it('shows no more than a few from one person', () => {
    const crowd = ['😀', '😁', '😂', '🤣', '😊', '😍', '🥰', '😎'].map((e, i) => say(i, 'a', e));
    expect(tallyReactions(crowd, undefined).get('m')).toHaveLength(MAX_REACTIONS_EACH);
  });
});

describe('reactions in a room', () => {
  afterEach(stopSignalingBridge);

  function start(peerId: string) {
    let incoming: (peer: string, packet: unknown) => void = () => {};
    const sent: { msgType: string; data: { messages?: RoomChatMessage[] } }[] = [];
    const broadcast = vi.fn();
    startSignalingBridge({
      broadcast,
      send: async (_c: string, _to: string, packet: unknown) => { sent.push(packet as never); return true; },
      getPeerId: () => peerId, getConnectedPeerIds: () => ['peer-z'],
      onMessage: (channel: string, handler: typeof incoming) => { if (channel === 'webrtc-signal') incoming = handler; return () => {}; },
    });
    return { sent, broadcast, deliver: (from: string, packet: unknown) => incoming(from, JSON.parse(JSON.stringify(packet))) };
  }

  it('is never a message, and reaches latecomers with the history', () => {
    const a = start('peer-a');
    const heard = vi.fn();
    const changed = vi.fn();
    const stops = [onRoomChatMessage(heard), onRoomReactions(changed)];
    sendRoomChatMessage('room', 'line\u0001hello', 'user-a', 'Ada');
    sendRoomChatMessage('room', `x\u0001${reactionLine({ target: 'line', emoji: '🔥', on: true })}`, 'user-a', 'Ada');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls).toEqual([['room']]);
    expect(getRoomChatMessages('room')).toHaveLength(1);
    const live = a.broadcast.mock.calls[1]![1];

    a.deliver('peer-z', { msgType: 'chat-history-request', from: 'peer-z', to: 'peer-a', roomId: 'room', ts: 1, data: { id: 'q', have: [] } });
    const history = a.sent.filter((p) => p.msgType === 'chat-history');
    expect(history.flatMap((p) => p.data.messages ?? [])).toHaveLength(2);
    for (const stop of stops) stop();
    stopSignalingBridge();

    const b = start('peer-b');
    for (const packet of history) b.deliver('peer-a', { ...packet, from: 'peer-a', to: 'peer-b' });
    b.deliver('peer-a', live); // and once more, live
    expect(getRoomChatMessages('room').map((m) => m.text)).toEqual(['line\u0001hello']);
    expect(getRoomReactions('room')).toHaveLength(1);
  });

  it('answers with packets the relay can carry', () => {
    const a = start('peer-a');
    mergeRoomChatHistory('room', Array.from({ length: 400 }, (_, i): RoomChatMessage => ({
      id: `room:peer-x:${i}:abcdef`, roomId: 'room', senderPeerId: 'peer-0123456789abcdef', senderUserId: `${i}`.padStart(64, 'a'),
      senderUsername: 'Somebody', ts: i, text: `${crypto.randomUUID()}\u0001${reactionLine({ target: crypto.randomUUID(), emoji: '👍', on: true })}`,
    })));
    a.deliver('peer-z', { msgType: 'chat-history-request', from: 'peer-z', to: 'peer-a', roomId: 'room', ts: 1, data: { id: 'q2', have: [] } });
    const packets = a.sent.filter((p) => p.msgType === 'chat-history');
    expect(packets.flatMap((p) => p.data.messages ?? [])).toHaveLength(400);
    for (const payload of packets) expect(fitsRelay(JSON.stringify({ type: 'channel:webrtc-signal', payload, from: 'peer-a' }))).toBe(true);
  });

  it('cannot push messages out of the log', () => {
    start('peer-a');
    sendRoomChatMessage('room', 'keep me', 'user-a', 'Ada');
    mergeRoomChatHistory('room', Array.from({ length: 700 }, (_, i): RoomChatMessage => ({
      id: `r${i}`, roomId: 'room', senderPeerId: 'peer-x', senderUserId: `u${i}`, ts: i, text: reactionLine({ target: 'm', emoji: '👍', on: true }),
    })));
    expect(getRoomChatMessages('room')).toHaveLength(1);
    expect(getRoomReactions('room')).toHaveLength(600);
  });
});
