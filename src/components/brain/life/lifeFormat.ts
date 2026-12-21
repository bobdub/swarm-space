/** Colours and formatting shared by the Brain Bar and the Life & Biology card. */

/** Ruby Health, amber Hunger, azure swimming Stamina. */
export const LIFE_COLORS = {
  health: '#ef4444',
  hunger: '#f59e0b',
  stamina: '#06b6d4',
} as const;

/** "10 h 17 m", "4 m 05 s", "now". */
export function formatDuration(totalS: number): string {
  if (!Number.isFinite(totalS) || totalS <= 0) return 'now';
  const s = Math.floor(totalS);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} m`;
  return `${m} m ${String(sec).padStart(2, '0')} s`;
}
