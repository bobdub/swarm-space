import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { noSkills } from '@/lib/roleplay/character';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { RoleplayTable, type TableView } from '@/lib/roleplay/roleplayTable';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { networkNow } from '@/lib/time/networkClock';

/** The onlooker's own place in their copy of the table, which nobody is told of. */
const ONLOOKER = 'onlooker';
const BEAT_MS = 10_000;
/** Links often open just after joining; ask again for anyone the first call missed. */
const ASK_AGAIN_MS = [1_000, 4_000];

/** The shared game as a stream's viewer sees it. Their copy listens and never speaks for a player. */
export function useWatchedTable(): TableView & { dm: string | null } {
  const [table] = useState(() => new RoleplayTable(ONLOOKER, { name: ONLOOKER, style: 'knight', skills: noSkills() }, {
    broadcast: () => undefined, sendTo: () => undefined, now: networkNow,
  }));
  const view = useSyncExternalStore(table.subscribe, table.getView);
  useEffect(() => {
    const offGame = onRoomGame((roomId, from, data) => { if (roomId === ROLEPLAY_ROOM_ID) table.receive(from, data); });
    const offGone = onRoomPresenceRemoved((roomId, peerId) => { if (roomId === ROLEPLAY_ROOM_ID) table.remove(peerId); });
    const ask = () => sendRoomGame(ROLEPLAY_ROOM_ID, { t: 'watch' });
    ask();
    const again = ASK_AGAIN_MS.map((ms) => window.setTimeout(ask, ms));
    const beat = window.setInterval(() => {
      table.beat();
      if (table.getView().players.size === 1) ask();
    }, BEAT_MS);
    return () => { offGame(); offGone(); again.forEach(clearTimeout); window.clearInterval(beat); };
  }, [table]);
  return useMemo(() => ({
    ...view,
    players: new Map([...view.players].filter(([id]) => id !== ONLOOKER)),
    dm: table.dm(),
  }), [view, table]);
}
