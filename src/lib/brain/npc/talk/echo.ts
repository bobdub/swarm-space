/**
 * echo — whether somebody's words only say a villager's line back.
 *
 * The lines villagers said here are held in memory, so the learner can ask
 * about every text it is given, live or from memory (`isNpcEcho`).
 */

const plain = (text: string): string => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
const wordCount = (text: string): number => (text ? text.split(' ').length : 0);

/** Shorter than this, the same words are a coincidence. */
const MIN_WORDS = 4;

/** True when `text` is `line`, or a stretch of it, whatever the punctuation. */
export function repeatsLine(text: string, line: string): boolean {
  // Longer than the line by far: most posts end here.
  if (text.length > line.length * 2 + 20) return false;
  const said = plain(text);
  return wordCount(said) >= MIN_WORDS && ` ${plain(line)} `.includes(` ${said} `);
}

/** As many as are stored (`NPC_MAX_PIECES` in `infinityMemory.ts`). */
const MAX_HELD = 200;
const held = new Set<string>();

/** Keep what a villager said, newest last. */
export function holdNpcLine(line: string): void {
  held.delete(line);
  held.add(line);
  if (held.size > MAX_HELD) held.delete(held.values().next().value as string);
}

/** True when `text` only repeats something a villager said on this device. */
export function isNpcEcho(text: string): boolean {
  if (!held.size || !text) return false;
  for (const line of held) if (repeatsLine(text, line)) return true;
  return false;
}
