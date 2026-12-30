/**
 * How soon one person may post pictures again in the shared Brain Chat, where
 * anybody connected can write. There is no limit on how many they post.
 *
 * There is no server to refuse a message, so the wait is kept at both ends: the
 * composer holds the next pictures back, and every reader folds away what comes
 * too soon all the same, from an older release or a changed one.
 */
import { splitLine } from './pictureLine';

/** From one message with pictures to the same person's next. */
export const PICTURE_GAP_MS = 30_000;
/** Readers allow a little less, so that a clock slightly off never folds a post that waited. */
const READER_GAP_MS = PICTURE_GAP_MS - 5_000;

export interface PicturedLine {
  id: string;
  text: string;
  ts: number;
  peerId?: string;
  authorId?: string;
}

const inOrder = (a: PicturedLine, b: PicturedLine): number => a.ts - b.ts || (a.id < b.id ? -1 : 1);
const hasPictures = (line: PicturedLine): boolean => splitLine(line.text).pictures.length > 0;

/**
 * The lines whose pictures came too soon after the same person's last ones. A
 * person is told by their device (`peerId`) before the name they give, which
 * anybody can borrow. Folded lines don't restart the wait, so a flood still
 * lets one post through each time.
 */
export function picturesTooSoon(lines: readonly PicturedLine[]): Set<string> {
  const tooSoon = new Set<string>();
  const lastShown = new Map<string, number>();
  for (const line of lines.filter(hasPictures).sort(inOrder)) {
    const sender = line.peerId ?? line.authorId;
    if (!sender) continue;
    const last = lastShown.get(sender);
    if (last !== undefined && line.ts - last < READER_GAP_MS) tooSoon.add(line.id);
    else lastShown.set(sender, line.ts);
  }
  return tooSoon;
}

/** How long until your next pictures may go out after your own lines, in ms. 0 when they may go now. */
export function pictureWait(ownLines: readonly PicturedLine[], now: number): number {
  const last = Math.max(-Infinity, ...ownLines.filter(hasPictures).map((l) => Math.min(l.ts, now)));
  return Math.max(0, last + PICTURE_GAP_MS - now);
}

/** What the person is told when their pictures have to wait. */
export function pictureWaitMessage(waitMs: number): string {
  const seconds = Math.ceil(waitMs / 1000);
  return `You can post pictures here again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. They are kept in the message box.`;
}
