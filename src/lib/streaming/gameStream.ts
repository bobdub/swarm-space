/**
 * A stream of the running Roleplay game. Its room is an ordinary stream room
 * for the post, the chat and the end of it, but it has no call of its own:
 * viewers listen in on the game's call and draw the board themselves.
 */
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { getRoomPresences } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import type { StreamRoom } from '@/types/streaming';

type MaybeRoom = Pick<StreamRoom, 'game'> | null | undefined;

export const isGameStream = (room: MaybeRoom): boolean => room?.game === 'roleplay';

/** The call a stream's pictures and voices are in. */
export const callRoomOf = (room: Pick<StreamRoom, 'id' | 'game'>): string => (isGameStream(room) ? ROLEPLAY_ROOM_ID : room.id);

/** Take part in a stream's call. The streamer of a game is in it already, as a player. */
export function bindToStream(room: Pick<StreamRoom, 'id' | 'game'>, onStage: boolean): (() => void) | undefined {
  if (isGameStream(room) && onStage) return undefined;
  return registerLiveRoomBinding(callRoomOf(room), { audio: onStage });
}

/** Who only looks on at the game, by mesh peer id. This device counts while it does. */
export const gameWatchers = (): string[] => getRoomPresences(ROLEPLAY_ROOM_ID).filter((p) => p.watching).map((p) => p.peerId);

const isOver = (room: StreamRoom) => room.state === 'ended' || room.broadcast?.state === 'ended' || !!room.endedAt;

/** The newest running stream of the game whose streamer sits at the table, so that every player knows of it. */
export function streamOfTable(rooms: Iterable<StreamRoom>, accountsAtTable: ReadonlySet<string>): StreamRoom | null {
  return [...rooms]
    .filter((room) => isGameStream(room) && !isOver(room) && accountsAtTable.has(room.hostPeerId.replace(/^peer-/, '')))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}
