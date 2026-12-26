/** `/arcade` and `/arcade/<game>`. A shared link names the device of whoever shared it, so that a fan's browser has somebody to ask. */
export const ARCADE_PATH = '/arcade';
/** In place of a game, the form that adds one. */
export const ADD_GAME = 'add';

const PEER_ID = /^peer-[a-zA-Z0-9_-]{1,120}$/;

export const arcadePath = (at: string): string => (at ? `${ARCADE_PATH}/${at}` : ARCADE_PATH);
export const gameUrl = (origin: string, address: string, peerId: string): string => `${origin}${arcadePath(address)}#${encodeURIComponent(peerId)}`;

/** The device a shared link names, or null. */
export function sharedBy(hash: string): string | null {
  try {
    const peerId = decodeURIComponent(hash.slice(1));
    return PEER_ID.test(peerId) ? peerId : null;
  } catch { return null; }
}
