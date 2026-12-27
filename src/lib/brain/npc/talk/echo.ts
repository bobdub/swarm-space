/** echo — whether somebody's words only say a villager's line back. */

const plain = (text: string): string => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
const wordCount = (text: string): number => (text ? text.split(' ').length : 0);

/** Shorter than this, the same words are a coincidence. */
const MIN_WORDS = 4;

/** True when `text` is `line`, or a stretch of it, whatever the punctuation. */
export function repeatsLine(text: string, line: string): boolean {
  const said = plain(text);
  return wordCount(said) >= MIN_WORDS && ` ${plain(line)} `.includes(` ${said} `);
}
