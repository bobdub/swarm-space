import { afterEach, describe, expect, it } from 'vitest';
import type { StreamRoom } from '@/types/streaming';
import { guestsWelcome, isRoomHost, streamPostText } from '../liveRoom';
import { createStreamRoom, touchParticipantHeartbeat } from '../mockService';
import { chooseLiveMic, takeLiveMicStart } from '../spectatedLiveRoomStore';

const room = { hostPeerId: 'peer-sam', participants: [], title: 'Boss fight' } as unknown as StreamRoom;

describe('a live room', () => {
  it('welcomes guests unless the streamer said no, older rooms included', () => {
    expect(guestsWelcome({})).toBe(true);
    expect(guestsWelcome({ allowGuests: true })).toBe(true);
    expect(guestsWelcome({ allowGuests: false })).toBe(false);
  });

  it('knows its host by account', () => {
    expect(isRoomHost(room, 'sam')).toBe(true);
    expect(isRoomHost(room, 'kim')).toBe(false);
    expect(isRoomHost(room, null)).toBe(false);
  });

  it('puts the description in the words the author signs', () => {
    expect(streamPostText(room)).toBe('Boss fight');
    expect(streamPostText({ ...room, description: 'Third try.' })).toBe('Boss fight\n\nThird try.');
  });

  it('keeps the description and the guest setting it was made with', async () => {
    const made = await createStreamRoom({ context: 'profile', title: 'A', description: 'B', allowGuests: false, visibility: 'public' });
    expect(made).toMatchObject({ description: 'B', allowGuests: false });
    expect(touchParticipantHeartbeat(made.id, 'nobody', 3)).toBeNull();
  });
});

describe('the microphone chosen on the way in', () => {
  afterEach(() => chooseLiveMic('r', true));

  it('opens once, so a reconnect never undoes a later mute', () => {
    chooseLiveMic('r', true);
    expect(takeLiveMicStart('r')).toBe(true);
    expect(takeLiveMicStart('r')).toBe(false);
  });

  it('stays shut for somebody who joined muted, or never chose', () => {
    chooseLiveMic('r', false);
    expect(takeLiveMicStart('r')).toBe(false);
    expect(takeLiveMicStart('other')).toBe(false);
  });
});
