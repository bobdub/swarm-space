/**
 * How a chat line names its pictures.
 *
 * A picture never travels inside the line. The line carries where to find it:
 * the hash of its sealed bytes, which any peer may hand over, and the key that
 * opens them, which only the people who can read the line have. It is written
 * as a Markdown picture, so an older release shows the word "Picture".
 */
import { CHAT_MESSAGE_MAX_LENGTH } from '@/lib/chat/chatLimits';

export const PICTURE_TYPES = ['png', 'jpeg', 'webp', 'gif'] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

export interface PictureRef {
  /** SHA-256 of the sealed bytes, in hex. */
  hash: string;
  /** The AES-256 key, in base64url. */
  key: string;
  type: PictureType;
  width: number;
  height: number;
}

export const MAX_PICTURES_PER_LINE = 4;

const SCHEME = 'swarm-picture:';
const MARK = /!\[[^\]\n]{0,40}\]\(swarm-picture:([0-9a-f]{64})\.([A-Za-z0-9_-]{43})\.(png|jpeg|webp|gif)\.([1-9]\d{0,4})x([1-9]\d{0,4})\)/g;

const markOf = ({ hash, key, type, width, height }: PictureRef): string =>
  `![Picture](${SCHEME}${hash}.${key}.${type}.${width}x${height})`;

/** The line to send: the words, then the pictures. Only the words are ever cut short. */
export function composeLine(words: string, pictures: readonly PictureRef[]): string {
  const marks = pictures.slice(0, MAX_PICTURES_PER_LINE).map(markOf).join('\n');
  if (!marks) return words.trim().slice(0, CHAT_MESSAGE_MAX_LENGTH);
  const kept = words.trim().slice(0, CHAT_MESSAGE_MAX_LENGTH - marks.length - 1);
  return kept ? `${kept}\n${marks}` : marks;
}

/** A line's words and its pictures apart. */
export function splitLine(text: string): { words: string; pictures: PictureRef[] } {
  if (!text.includes(SCHEME)) return { words: text, pictures: [] };
  const pictures: PictureRef[] = [];
  const words = text.replace(MARK, (_, hash: string, key: string, type: PictureType, width: string, height: string) => {
    if (pictures.length < MAX_PICTURES_PER_LINE && !pictures.some((p) => p.hash === hash)) {
      pictures.push({ hash, key, type, width: Number(width), height: Number(height) });
    }
    return '';
  }).trim();
  return { words, pictures };
}

export const hasPictures = (text: string): boolean => splitLine(text).pictures.length > 0;

/** One line of plain words, for replies and previews. */
export function linePreview(text: string): string {
  const { words, pictures } = splitLine(text);
  return words || (pictures.length > 1 ? `${pictures.length} pictures` : pictures.length ? 'Picture' : '');
}
