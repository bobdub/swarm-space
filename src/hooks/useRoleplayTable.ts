import { useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { Character } from '@/lib/roleplay/character';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { RoleplayTable, type TablePort, type TableView } from '@/lib/roleplay/roleplayTable';
import { keep, loadKept, loadSaved, save } from '@/lib/roleplay/sessionSave';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { networkNow } from '@/lib/time/networkClock';

const BEAT_MS = 10_000;
/** Links often open just after joining; ask again for anyone the first call missed. */
const ASK_AGAIN_MS = [1_000, 4_000];

/** This device's copy of the shared game, kept in step with the room while mounted. */
export function useRoleplayTable(selfPeerId: string, userId: string, character: Character, peersInCall: string[], desk: Pick<TablePort, 'guest' | 'canPay' | 'award'> = {}): { table: RoleplayTable; view: TableView } {
  const [table] = useState(() => new RoleplayTable(selfPeerId, character, {
    broadcast: (message) => sendRoomGame(ROLEPLAY_ROOM_ID, message),
    sendTo: (peerId, message) => sendRoomGame(ROLEPLAY_ROOM_ID, message, peerId),
    now: networkNow,
    ...desk,
  }, loadSaved('log', userId), loadKept('saves', userId)));
  const view = useSyncExternalStore(table.subscribe, table.getView);

  useEffect(() => {
    const offGame = onRoomGame((roomId, from, data) => { if (roomId === ROLEPLAY_ROOM_ID) table.receive(from, data); });
    const offGone = onRoomPresenceRemoved((roomId, peerId) => { if (roomId === ROLEPLAY_ROOM_ID) table.remove(peerId); });
    table.announce(true);
    const again = ASK_AGAIN_MS.map((ms) => window.setTimeout(() => table.announce(true), ms));
    const beat = window.setInterval(() => table.beat(), BEAT_MS);
    return () => { offGame(); offGone(); again.forEach(clearTimeout); window.clearInterval(beat); };
  }, [table]);

  // Someone the call has already reached but the game has not.
  const callers = peersInCall.join(' ');
  useEffect(() => { for (const id of callers.split(' ')) if (id) table.greet(id); }, [callers, table]);

  const { log } = view;
  useEffect(() => { save('log', userId, table.ownLog()); }, [log, table, userId]);

  const { saves } = view;
  const kept = useRef(saves);
  useEffect(() => {
    if (kept.current === saves) return;
    kept.current = saves;
    if (!keep('saves', userId, saves)) {
      toast.error('This browser has no room for the saved game', { id: 'roleplay-save', description: 'The other players still have it.' });
    }
  }, [saves, userId]);

  return { table, view };
}
