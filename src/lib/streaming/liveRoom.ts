/** What a live room says about itself, read the same way on every surface. */
import type { StreamRoom } from "@/types/streaming";

export const MAX_STREAM_DESCRIPTION = 280;

/** Rooms made before the setting existed welcome guests, as they always did. */
export function guestsWelcome(room: { allowGuests?: boolean } | null | undefined): boolean {
  return room?.allowGuests !== false;
}

/** Whether this account started the room. A room names its host by account, not by mesh peer id. */
export function isRoomHost(room: StreamRoom | null | undefined, userId: string | null | undefined): boolean {
  if (!room || !userId) return false;
  return room.hostPeerId === `peer-${userId}`
    || room.participants.some((p) => p.userId === userId && p.role === "host");
}

/** Whether this account may share its screen: the streamer always, guests only when the streamer chose so. */
export function mayShareScreen(room: StreamRoom | null | undefined, userId: string | null | undefined): boolean {
  return room?.guestScreens === true || isRoomHost(room, userId);
}

/** The words of the feed post, which its author signs: the name, then the description. */
export function streamPostText(room: Pick<StreamRoom, "title" | "description">): string {
  return room.description ? `${room.title}\n\n${room.description}` : room.title;
}
