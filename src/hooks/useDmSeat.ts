import { useEffect, useState } from 'react';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { seatedDm } from '@/lib/roleplay/roleplayTable';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';

/** The Dragon-Master repeats their record every 10 seconds, and about once a minute from a hidden tab. */
const GONE_MS = 75_000;
const ASK_MS = 5_000;

/** Who holds the Dragon-Master's seat in the live room, seen from outside it; null while nobody is heard to. */
export function useDmSeat(): string | null {
  const [seat, setSeat] = useState<{ peerId: string; name: string; at: number } | null>(null);
  useEffect(() => {
    const offGame = onRoomGame((roomId, from, data) => {
      if (roomId !== ROLEPLAY_ROOM_ID) return;
      const name = seatedDm(from, data);
      if (name) setSeat({ peerId: from, name, at: Date.now() });
      // The same person, no longer in the seat.
      else if (name === null) setSeat((held) => (held?.peerId === from ? null : held));
    });
    const offGone = onRoomPresenceRemoved((roomId, peerId) => {
      if (roomId === ROLEPLAY_ROOM_ID) setSeat((held) => (held?.peerId === peerId ? null : held));
    });
    const ask = () => {
      sendRoomGame(ROLEPLAY_ROOM_ID, { t: 'peek' });
      setSeat((held) => (held && Date.now() - held.at > GONE_MS ? null : held));
    };
    ask();
    const again = window.setInterval(ask, ASK_MS);
    return () => { offGame(); offGone(); window.clearInterval(again); };
  }, []);
  return seat?.name ?? null;
}
