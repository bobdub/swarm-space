/** What this browser tab keeps of the game: gone when the tab closes, safe across a reload. */
const PREFIX = 'roleplay:v1:';

export type SavedPart = 'character' | 'items' | 'log';

export function loadSaved(part: SavedPart, userId: string): unknown {
  try { return JSON.parse(sessionStorage.getItem(`${PREFIX}${part}:${userId}`) ?? 'null'); } catch { return null; }
}

export function save(part: SavedPart, userId: string, value: unknown): void {
  try { sessionStorage.setItem(`${PREFIX}${part}:${userId}`, JSON.stringify(value)); } catch { /* works until a reload */ }
}
