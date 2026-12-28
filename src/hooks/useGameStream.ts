import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useStreaming } from '@/hooks/useStreaming';
import type { UserMeta } from '@/lib/auth';
import type { Phase } from '@/lib/roleplay/roleplayTable';
import { getFloatingLiveDock, setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { isGameStream, streamOfTable } from '@/lib/streaming/gameStream';
import { isRoomHost } from '@/lib/streaming/liveRoom';
import type { StreamRoom } from '@/types/streaming';

/** The live stream of the game this member plays: starting, stopping, and what everyone at the table is told of it. */
export function useGameStream(user: UserMeta, gameRoom: string, phase: Phase, accountsAtTable: ReadonlySet<string>) {
  const streaming = useStreaming();
  const { activeRoom, roomsById } = streaming;
  const latest = useRef(streaming);
  latest.current = streaming;
  const [busy, setBusy] = useState(false);

  const mine = isGameStream(activeRoom) && isRoomHost(activeRoom, user.id) ? activeRoom : null;
  const atTable = useMemo(() => streamOfTable(Object.values(roomsById), accountsAtTable, gameRoom), [roomsById, accountsAtTable, gameRoom]);

  const stop = useCallback(async (room: StreamRoom) => {
    if (getFloatingLiveDock()?.roomId === room.id) setFloatingLiveDock(null);
    // The post is marked first; leaving then ends the room for everybody, even where there is no post.
    await latest.current.setRoomBroadcastState(room.id, 'ended').catch(() => undefined);
    await latest.current.leaveRoom(room.id).catch(() => undefined);
  }, []);

  // What the game came to while a stream was still being set up.
  const over = useRef(false);
  const ended = phase === 'ended';
  const mineRef = useRef(mine);
  mineRef.current = mine;
  useEffect(() => {
    over.current = ended;
    if (ended && mineRef.current) void stop(mineRef.current);
  }, [ended, stop]);
  useEffect(() => () => {
    over.current = true;
    if (mineRef.current) void stop(mineRef.current);
  }, [stop]);

  const start = useCallback(async (title: string, description: string): Promise<boolean> => {
    setBusy(true);
    let room: StreamRoom | null = null;
    try {
      await latest.current.connect();
      // Anyone can come and play at the table, so nobody comes "on stage" from the post.
      room = await latest.current.startRoom({
        context: 'profile', title, description: description || undefined, allowGuests: false, visibility: 'public', game: 'roleplay', gameRoom,
      });
      await latest.current.promoteRoomToPost(room.id);
      if (over.current) { await stop(room); return false; }
      toast.success('The game is live, and posted to the feed');
      return true;
    } catch (err) {
      if (room) await stop(room);
      toast.error('The stream could not be started', { description: err instanceof Error ? err.message : undefined });
      return false;
    } finally {
      setBusy(false);
    }
  }, [stop, gameRoom]);

  return { mine, atTable, busy, start, stop: () => (mine ? stop(mine) : Promise.resolve()) };
}

export type GameStream = ReturnType<typeof useGameStream>;
