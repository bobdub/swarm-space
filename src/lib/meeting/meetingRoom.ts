/**
 * Meeting rooms: names, links and room ids.
 *
 * A meeting is an ordinary call room whose address says who hosts it:
 * `/meetings/<room name>/<host peer id>`. Everyone who opens the same link works
 * out the same room id from it, so nothing has to be looked up anywhere.
 */

export const MEETING_LOBBY_PATH = '/meetings';
/** Where a member goes from a meeting. Never `/`: that can open the Brain, which is a call of its own and ends this one. */
export const MEETING_EXIT_PATH = '/explore';
/** Where meetings lived first. Links shared then must keep working. */
export const OLD_MEETING_PATH = '/chat';
const ROOM_ID_PREFIX = 'meeting:';
const MAX_NAME_LENGTH = 48;
const PEER_ID_PATTERN = /^peer-[a-zA-Z0-9_-]{1,120}$/;

export interface MeetingAddress {
  /** Room name as it stands in the link: lower case, words joined by dashes. */
  name: string;
  hostPeerId: string;
}

/** The form a room name takes in a link; empty when nothing usable is left. */
export function meetingNameToSlug(raw: string): string {
  const slug = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+/, '');
  return Array.from(slug).slice(0, MAX_NAME_LENGTH).join('').replace(/-+$/, '');
}

/** A room name for people to read: "team-sync" becomes "Team sync". */
export function meetingTitle(slug: string): string {
  const words = slug.replace(/-/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Meeting';
}

export function meetingPath({ name, hostPeerId }: MeetingAddress): string {
  return `${MEETING_LOBBY_PATH}/${encodeURIComponent(name)}/${encodeURIComponent(hostPeerId)}`;
}

export function meetingUrl(origin: string, address: MeetingAddress): string {
  return `${origin}${meetingPath(address)}`;
}

/** Read a meeting link's path, old or new, or null when it is not one. */
export function parseMeetingPath(pathname: string): MeetingAddress | null {
  const match = /^\/(?:meetings|chat)\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    const name = meetingNameToSlug(decodeURIComponent(match[1]));
    const hostPeerId = decodeURIComponent(match[2]).trim();
    return name && PEER_ID_PATTERN.test(hostPeerId) ? { name, hostPeerId } : null;
  } catch {
    return null;
  }
}

export function meetingRoomId({ name, hostPeerId }: MeetingAddress): string {
  return `${ROOM_ID_PREFIX}${hostPeerId}:${name}`;
}

export function isMeetingRoom(roomId: string | null | undefined): boolean {
  return typeof roomId === 'string' && roomId.startsWith(ROOM_ID_PREFIX);
}

/** The host named by a meeting's room id, or null for any other room. */
export function meetingHostPeerId(roomId: string): string | null {
  if (!isMeetingRoom(roomId)) return null;
  const host = roomId.slice(ROOM_ID_PREFIX.length).split(':', 1)[0];
  return PEER_ID_PATTERN.test(host) ? host : null;
}
