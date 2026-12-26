import { ACCOUNT_RECORDS_EVENT } from '@/lib/account/recordEvents';

/** What this browser tab keeps of the game: gone when the tab closes, safe across a reload. */
const PREFIX = 'roleplay:v1:';

export type SavedPart = 'character' | 'items' | 'log';

export function loadSaved(part: SavedPart, userId: string): unknown {
  try { return JSON.parse(sessionStorage.getItem(`${PREFIX}${part}:${userId}`) ?? 'null'); } catch { return null; }
}

export function save(part: SavedPart, userId: string, value: unknown): void {
  try { sessionStorage.setItem(`${PREFIX}${part}:${userId}`, JSON.stringify(value)); } catch { /* works until a reload */ }
}

/** What this browser keeps until its data is cleared: saved games, what this player carries, and a Dragon Master's vault notes. */
export type KeptPart = 'saves' | 'bags' | 'vault';

export function loadKept(part: KeptPart, userId: string): unknown {
  try { return JSON.parse(localStorage.getItem(`${PREFIX}${part}:${userId}`) ?? 'null'); } catch { return null; }
}

/** False when the browser has no room for it. */
export function keep(part: KeptPart, userId: string, value: unknown): boolean {
  try { localStorage.setItem(`${PREFIX}${part}:${userId}`, JSON.stringify(value)); return true; } catch { return false; }
}

/** Hear when what is kept was changed by another of this member's devices, or by another tab of this browser. */
export function onKept(part: KeptPart, userId: string, hear: (by: 'device' | 'tab') => void): () => void {
  const device = () => hear('device');
  const tab = (e: StorageEvent) => { if (e.key === `${PREFIX}${part}:${userId}`) hear('tab'); };
  window.addEventListener(ACCOUNT_RECORDS_EVENT, device);
  window.addEventListener('storage', tab);
  return () => { window.removeEventListener(ACCOUNT_RECORDS_EVENT, device); window.removeEventListener('storage', tab); };
}
