import { useCallback, useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { Character } from '@/lib/roleplay/character';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { isPeek, RoleplayTable, type TablePort, type TableView } from '@/lib/roleplay/roleplayTable';
import { joinSaves, readSaves, type SavedGame } from '@/lib/roleplay/savedGame';
import { keep, loadKept, loadSaved, onKept, save } from '@/lib/roleplay/sessionSave';
import { onRoomGame, onRoomPresenceRemoved, sendRoomGame } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { networkNow } from '@/lib/time/networkClock';

const BEAT_MS = 10_000;
/** Links often open just after joining; ask again for anyone the first call missed. */
const ASK_AGAIN_MS = [1_000, 4_000];

/** Which copies of which games these are. */
const copies = (saves: readonly SavedGame[]) => saves.map((s) => `${s.id} ${s.at} ${s.tale.length}`).sort().join();

/** This device's copy of the game in `roomId`, kept in step with the room while mounted. */
export function useRoleplayTable(roomId: string, selfPeerId: string, userId: string, character: Character, peersInCall: string[], desk: Pick<TablePort, 'guest' | 'canPay' | 'award'> = {}): { table: RoleplayTable; view: TableView } {
  // What was said at one table is not carried to another.
  const logOwner = roomId === ROLEPLAY_ROOM_ID ? userId : `${userId}:${roomId}`;
  const [table] = useState(() => new RoleplayTable(selfPeerId, character, {
    broadcast: (message) => sendRoomGame(roomId, message),
    sendTo: (peerId, message) => sendRoomGame(roomId, message, peerId),
    now: networkNow,
    ownRoom: roomId !== ROLEPLAY_ROOM_ID,
    ...desk,
  }, loadSaved('log', logOwner), loadKept('saves', userId)));
  const view = useSyncExternalStore(table.subscribe, table.getView);

  useEffect(() => {
    // Someone choosing a game asks in the first room, and is answered from every table.
    const offGame = onRoomGame((heardIn, from, data) => {
      if (heardIn === roomId || (heardIn === ROLEPLAY_ROOM_ID && isPeek(data))) table.receive(from, data);
    });
    const offGone = onRoomPresenceRemoved((leftRoom, peerId) => { if (leftRoom === roomId) table.remove(peerId); });
    table.announce(true);
    const again = ASK_AGAIN_MS.map((ms) => window.setTimeout(() => table.announce(true), ms));
    const beat = window.setInterval(() => table.beat(), BEAT_MS);
    return () => { offGame(); offGone(); again.forEach(clearTimeout); window.clearInterval(beat); };
  }, [table, roomId]);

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
  const loggedTo = useRef<typeof log | null>(null);
  useEffect(() => { loggedTo.current = log; save('log', logOwner, table.ownLog()); }, [log, table, logOwner]);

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

  // A Dragon Master who leaves saves the game and is gone in the same moment, before the effects above could see it.
  useEffect(() => () => {
    if (loggedTo.current !== table.getView().log) save('log', logOwner, table.ownLog());
    if (seen.current !== table.getView().saves) meetStorage();
  }, [table, logOwner, meetStorage]);

  return { table, view };
}
