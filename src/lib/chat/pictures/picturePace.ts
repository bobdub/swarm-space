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

/** Far more than a chat keeps on screen (200 lines), and small enough to hold. */
const MAX_VERDICTS = 5_000;
const MAX_SENDERS = 1_000;
const MAX_SHOWN = 50;

/** Forget the oldest first. */
function trim(held: Map<string, unknown>, max: number): void {
  for (const key of held.keys()) {
    if (held.size <= max) return;
    held.delete(key);
  }
}

/**
 * Decides which lines' pictures came too soon after the same person's others.
 * A decision stands: the chat drops its oldest lines, and judging what is left
 * afresh would bring out one folded post after another during a flood.
 *
 * A person is told by their device (`peerId`) before the name they give, which
 * anybody can borrow. Folded lines don't restart the wait, so a flood still
 * lets one post through each time.
 */
export class PicturePace {
  private readonly folded = new Map<string, boolean>();
  /** When each person's shown pictures were posted, oldest first. */
  private readonly shown = new Map<string, number[]>();

  /** The ids, among `lines`, whose pictures are folded. */
  tooSoon(lines: readonly PicturedLine[]): Set<string> {
    const ids = new Set<string>();
    for (const line of [...lines].sort(inOrder)) {
      const { pictures } = splitLine(line.text);
      const sender = line.peerId ?? line.authorId;
      if (!pictures.length || !sender) continue;
      // The pictures are part of it: a line sent again with others is a new post.
      const post = [sender, line.id, ...pictures.map((p) => p.hash)].join('|');
      let folded = this.folded.get(post);
      if (folded === undefined) {
        const times = this.shown.get(sender) ?? [];
        // Older lines can arrive later, with the chat's history.
        folded = times.some((ts) => Math.abs(line.ts - ts) < READER_GAP_MS);
        this.folded.set(post, folded);
        if (!folded) {
          this.shown.delete(sender);
          this.shown.set(sender, [...times, line.ts].sort((x, y) => x - y).slice(-MAX_SHOWN));
        }
      }
      if (folded) ids.add(line.id);
    }
    trim(this.folded, MAX_VERDICTS);
    trim(this.shown, MAX_SENDERS);
    return ids;
  }
}

/** The one for Brain Chat, kept while its window is closed. */
export const brainChatPace = new PicturePace();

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
