/**
 * A stream of a running Roleplay game. Its room is an ordinary stream room
 * for the post, the chat and the end of it, but it has no call of its own:
 * viewers listen in on the game's call and draw the board themselves.
 */
import { isRoleplayRoom, ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { getRoomPresences } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import type { StreamRoom } from '@/types/streaming';

type MaybeRoom = Pick<StreamRoom, 'game'> | null | undefined;
type CallOf = Pick<StreamRoom, 'id' | 'game' | 'gameRoom'>;

export const isGameStream = (room: MaybeRoom): boolean => room?.game === 'roleplay';

/** The call a stream's pictures and voices are in. A game's is its table's; one that names none is at the first table. */
export const callRoomOf = (room: CallOf): string =>
  (isGameStream(room) ? (isRoleplayRoom(room.gameRoom) ? room.gameRoom : ROLEPLAY_ROOM_ID) : room.id);

/** Take part in a stream's call. The streamer of a game is in it already, as a player. */
export function bindToStream(room: CallOf, onStage: boolean): (() => void) | undefined {
  if (isGameStream(room) && onStage) return undefined;
  return registerLiveRoomBinding(callRoomOf(room), { audio: onStage });
}

/** Who only looks on at the game in this room, by mesh peer id. This device counts while it does. */
export const gameWatchers = (gameRoom: string): string[] => getRoomPresences(gameRoom).filter((p) => p.watching).map((p) => p.peerId);

const isOver = (room: StreamRoom) => room.state === 'ended' || room.broadcast?.state === 'ended' || !!room.endedAt;

/** The newest running stream of this table's game whose streamer sits at it, so that every player knows of it. */
export function streamOfTable(rooms: Iterable<StreamRoom>, accountsAtTable: ReadonlySet<string>, gameRoom: string): StreamRoom | null {
  return [...rooms]
    .filter((room) => isGameStream(room) && callRoomOf(room) === gameRoom && !isOver(room) && accountsAtTable.has(room.hostPeerId.replace(/^peer-/, '')))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}
