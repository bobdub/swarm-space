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

export interface PicturedLine {
  id: string;
  text: string;
  ts: number;
  peerId?: string;
  authorId?: string;
}

const inOrder = (a: PicturedLine, b: PicturedLine): number => a.ts - b.ts || (a.id < b.id ? -1 : 1);

interface Posted { ts: number; count: number }
const within = (posted: Posted[], now: number): Posted[] => posted.filter((p) => now - p.ts < PICTURE_WINDOW_MS);
const total = (posted: Posted[]): number => posted.reduce((sum, p) => sum + p.count, 0);

/**
 * The lines whose pictures go over the limit. A person is told by their
 * device (`peerId`) before the name they give, which anybody can borrow.
 * Folded pictures don't count, so a flood still lets the first ones through.
 */
export function linesOverPictureLimit(lines: readonly PicturedLine[]): Set<string> {
  const over = new Set<string>();
  const bySender = new Map<string, Posted[]>();
  for (const line of [...lines].sort(inOrder)) {
    const count = splitLine(line.text).pictures.length;
    const sender = line.peerId ?? line.authorId;
    if (!count || !sender) continue;
    const recent = within(bySender.get(sender) ?? [], line.ts);
    if (total(recent) + count > PICTURE_LIMIT) over.add(line.id);
    else recent.push({ ts: line.ts, count });
    bySender.set(sender, recent);
  }
  return over;
}

/** How long until `adding` more pictures may go out after your own lines, in ms. 0 when they may go now. */
export function pictureWait(ownLines: readonly PicturedLine[], adding: number, now: number): number {
  if (!adding) return 0;
  const recent = within(ownLines.map((l) => ({ ts: Math.min(l.ts, now), count: splitLine(l.text).pictures.length })), now)
    .filter((p) => p.count)
    .sort((a, b) => a.ts - b.ts);
  let held = total(recent);
  for (const p of recent) {
    if (held + adding <= PICTURE_LIMIT) return 0;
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
