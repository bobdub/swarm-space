import { useEffect, useState } from 'react';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { freshTables, hearTable, withoutTeller, type OpenTable } from '@/lib/roleplay/tables';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';

const ASK_MS = 5_000;

/** The games going on, seen from outside them: asked for now and every few seconds, in the order they were first heard of. */
export function useOpenTables(): OpenTable[] {
  const [tables, setTables] = useState<OpenTable[]>([]);
  useEffect(() => {
    const offGame = onRoomGame((roomId, from, data) => setTables((held) => hearTable(held, roomId, from, data, Date.now())));
    const offGone = onRoomPresenceRemoved((roomId, peerId) => setTables((held) => withoutTeller(held, roomId, peerId)));
    const ask = () => {
      // Asked in the first room's name, and answered from every table.
      sendRoomGame(ROLEPLAY_ROOM_ID, { t: 'peek' });
      setTables((held) => freshTables(held, Date.now()));
    };
    ask();
    const again = window.setInterval(ask, ASK_MS);
    return () => { offGame(); offGone(); window.clearInterval(again); };
  }, []);
  return tables;
}
