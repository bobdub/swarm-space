export const ROLEPLAY_PATH = '/roleplay';

/** The first table, where everyone met before there were several. Someone choosing a game also asks under this name which tables are open. */
export const ROLEPLAY_ROOM_ID = 'roleplay-shared';

/** Every other table has a call room of its own, named by whoever started it. */
const TABLE_ROOM = 'roleplay-table-';
const TABLE_NAME = /^[a-z0-9]{6,16}$/;
/** What a link calls the first table. Shorter than any other name, so it is never one. */
const FIRST = 'first';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const isRoleplayRoom = (roomId: unknown): roomId is string =>
  roomId === ROLEPLAY_ROOM_ID || (typeof roomId === 'string' && roomId.startsWith(TABLE_ROOM) && TABLE_NAME.test(roomId.slice(TABLE_ROOM.length)));

/** A room for a game nobody else is in yet. */
export function newRoleplayRoom(): string {
  const picks = crypto.getRandomValues(new Uint8Array(10));
  return TABLE_ROOM + Array.from(picks, (n) => LETTERS[n % LETTERS.length]).join('');
}

/** The room a link's `table` names; the first table when it names none it could. */
export function roomOfTable(table: string | null | undefined): string {
  const roomId = TABLE_ROOM + (table ?? '');
  return isRoleplayRoom(roomId) ? roomId : ROLEPLAY_ROOM_ID;
}

/** The page with the game in this room picked. The first table is named too: without a name, whichever game is heard first is picked. */
export function roleplayPathOf(roomId: string): string {
  if (!isRoleplayRoom(roomId)) return ROLEPLAY_PATH;
  return `${ROLEPLAY_PATH}?table=${roomId === ROLEPLAY_ROOM_ID ? FIRST : roomId.slice(TABLE_ROOM.length)}`;
}

/** A link that opens the game in this room and calls whoever shared it, so the two are sure to meet. */
export function roleplayUrl(origin: string, peerId: string, roomId: string = ROLEPLAY_ROOM_ID): string {
  return `${origin}${roleplayPathOf(roomId)}#${encodeURIComponent(peerId)}`;
}
