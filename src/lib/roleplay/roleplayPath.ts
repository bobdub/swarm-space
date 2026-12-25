export const ROLEPLAY_PATH = '/roleplay';

/** Everyone who opens the page meets in this one call room. */
export const ROLEPLAY_ROOM_ID = 'roleplay-shared';

/** A link that opens the game and calls whoever shared it, so the two are sure to meet. */
export function roleplayUrl(origin: string, peerId: string): string {
  return `${origin}${ROLEPLAY_PATH}#${encodeURIComponent(peerId)}`;
}
