import { useCallback, useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { Character } from '@/lib/roleplay/character';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { RoleplayTable, type TablePort, type TableView } from '@/lib/roleplay/roleplayTable';
import { joinSaves, readSaves, type SavedGame } from '@/lib/roleplay/savedGame';
import { keep, loadKept, loadSaved, onKept, save } from '@/lib/roleplay/sessionSave';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { networkNow } from '@/lib/time/networkClock';

const BEAT_MS = 10_000;
/** Links often open just after joining; ask again for anyone the first call missed. */
const ASK_AGAIN_MS = [1_000, 4_000];

/** Which copies of which games these are. */
const copies = (saves: readonly SavedGame[]) => saves.map((s) => `${s.id} ${s.at} ${s.tale.length}`).sort().join();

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

  // Saves sealed in this member's coins come back even to a browser that lost its own copy.
  useEffect(() => {
    let live = true;
    void import('@/lib/roleplay/saveCoin').then((m) => m.savesInCoins(userId))
      .then((saves) => { if (live) saves.forEach((s) => table.addSave(s)); }).catch(() => undefined);
    return () => { live = false; };
  }, [table, userId]);

  // Someone the call has already reached but the game has not.
  const callers = peersInCall.join(' ');
  useEffect(() => { for (const id of callers.split(' ')) if (id) table.greet(id); }, [callers, table]);

  const { log } = view;
  useEffect(() => { save('log', userId, table.ownLog()); }, [log, table, userId]);

  const { saves } = view;
  /** The saves when the table and storage last held the same. */
  const seen = useRef(saves);
  /** Take over what others wrote to storage, and write what only the table has. False when there was no room. */
  const meetStorage = useCallback(() => {
    const raw = loadKept('saves', userId);
    const stored = readSaves(raw, networkNow());
    // Storage that isn't there was cleared: nothing in it was deleted.
    const next = joinSaves(table.getView().saves, stored, raw ? seen.current : []);
    const fits = copies(next) === copies(stored) || keep('saves', userId, next);
    seen.current = fits ? next : stored;
    table.takeSaves(next);
    return fits;
  }, [table, userId]);
  useEffect(() => onKept('saves', userId, () => { if (loadKept('saves', userId)) meetStorage(); }), [meetStorage, userId]);
  useEffect(() => {
    if (seen.current === saves || meetStorage()) return;
    toast.error('This browser has no room for the saved game', { id: 'roleplay-save', description: 'The other players still have it.' });
  }, [saves, meetStorage]);

  return { table, view };
}
