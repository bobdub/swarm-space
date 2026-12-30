/**
 * How fast one person may post pictures in the shared Brain Chat, where
 * anybody connected can write.
 *
 * There is no server to refuse a message, so the limit works at both ends: the
 * composer holds a picture back, and every reader folds away what comes over
 * the limit all the same, from an older release or a changed one.
 */
import { splitLine } from './pictureLine';

export const PICTURE_LIMIT = 12;
export const PICTURE_WINDOW_MS = 5 * 60_000;
/** Readers look back a little less, so that a clock slightly off never folds a post that waited. */
const READER_WINDOW_MS = PICTURE_WINDOW_MS - 5_000;

export interface PicturedLine {
  id: string;
  text: string;
  ts: number;
  peerId?: string;
  authorId?: string;
}

interface Posted { ts: number; count: number }

const inOrder = (a: PicturedLine, b: PicturedLine): number => a.ts - b.ts || (a.id < b.id ? -1 : 1);
const total = (posted: readonly Posted[]): number => posted.reduce((sum, p) => sum + p.count, 0);

/** Would `post` put more than the limit into any one window? Older lines can arrive later, with the chat's history. */
const breaksLimit = (shown: readonly Posted[], post: Posted): boolean =>
  [...shown, post].some(({ ts: from }) => from <= post.ts && post.ts - from < READER_WINDOW_MS
    && total(shown.filter((p) => p.ts >= from && p.ts - from < READER_WINDOW_MS)) + post.count > PICTURE_LIMIT);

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
 * Decides which lines' pictures go over the limit. A decision stands: the chat
 * drops its oldest lines, and judging what is left afresh would bring out one
 * folded post after another during a flood.
 *
 * A person is told by their device (`peerId`) before the name they give, which
 * anybody can borrow. Folded pictures don't count, so a flood still lets twelve
 * through each time.
 */
export class PictureLimit {
  private readonly folded = new Map<string, boolean>();
  /** Each person's shown posts, oldest first. */
  private readonly shown = new Map<string, Posted[]>();

  /** The ids, among `lines`, whose pictures are folded. */
  over(lines: readonly PicturedLine[]): Set<string> {
    const ids = new Set<string>();
    for (const line of [...lines].sort(inOrder)) {
      const { pictures } = splitLine(line.text);
      const sender = line.peerId ?? line.authorId;
      if (!pictures.length || !sender) continue;
      // The pictures are part of it: a line sent again with others is a new post.
      const key = [sender, line.id, ...pictures.map((p) => p.hash)].join('|');
      let folded = this.folded.get(key);
      if (folded === undefined) {
        const shown = this.shown.get(sender) ?? [];
        const post = { ts: line.ts, count: pictures.length };
        folded = breaksLimit(shown, post);
        this.folded.set(key, folded);
        if (!folded) {
          this.shown.delete(sender);
          this.shown.set(sender, [...shown, post].sort((a, b) => a.ts - b.ts).slice(-MAX_SHOWN));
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
export const brainChatLimit = new PictureLimit();

/** How long until `adding` more pictures may go out after your own lines, in ms. 0 when they may go now. */
export function pictureWait(ownLines: readonly PicturedLine[], adding: number, now: number): number {
  if (!adding) return 0;
  const recent = ownLines
    .map((l) => ({ ts: Math.min(l.ts, now), count: splitLine(l.text).pictures.length }))
    .filter((p) => p.count && now - p.ts < PICTURE_WINDOW_MS)
    .sort((a, b) => a.ts - b.ts);
  let held = total(recent);
  if (held + adding <= PICTURE_LIMIT) return 0;
  for (const p of recent) {
    held -= p.count;
    if (held + adding <= PICTURE_LIMIT) return p.ts + PICTURE_WINDOW_MS - now;
  }
  return 0;
}

/** What the person is told when their pictures have to wait. */
export function pictureWaitMessage(waitMs: number): string {
  const minutes = Math.ceil(waitMs / 60_000);
  return `Brain Chat takes ${PICTURE_LIMIT} pictures from one person in ${PICTURE_WINDOW_MS / 60_000} minutes. You can send these in ${minutes === 1 ? 'about a minute' : `about ${minutes} minutes`}.`;
}
