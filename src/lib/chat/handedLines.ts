/**
 * handedLines — a direct message as one of a member's devices hands it to another.
 *
 * Only the line itself goes: its words, whose it is, and how far it got. The
 * session keys it travelled under stay on the device that made them. A line's
 * words never change and its state only moves forward, so two copies join in
 * any order and any number of times.
 */
import { CHAT_MESSAGE_MAX_LENGTH } from './chatLimits';
import type { DirectMessageRecord } from './directMessages';

export interface HandedLine {
  id: string;
  /** User id of the other person. */
  with: string;
  /** Written by this member, not the other person. */
  mine: boolean;
  /** The link it was sent to or came from. */
  link: string;
  text: string;
  ts: number;
  seq: number;
  /** Causal clock: [this member, the other person]. */
  clock: [number, number];
  state: number;
  /** Not delivered, and the last try failed. */
  failed?: boolean;
}

/** How far a line got. One we got: 0 unread, 1 read. Our own: 0 on its way, 1 delivered, 2 read. */
export function stateOf(me: string, r: Pick<DirectMessageRecord, 'senderId' | 'read' | 'status'>): number {
  if (r.senderId !== me) return r.read ? 1 : 0;
  return r.status === 'read' ? 2 : r.status === 'delivered' ? 1 : 0;
}

/** The fields that say so. */
export function atState(mine: boolean, state: number, failed = false): Pick<DirectMessageRecord, 'read' | 'status'> {
  if (!mine) return { read: state > 0, status: 'delivered' };
  return { read: true, status: state > 1 ? 'read' : state === 1 ? 'delivered' : failed ? 'failed' : 'sent' };
}

export function toHandedLine(me: string, r: DirectMessageRecord): HandedLine {
  const state = stateOf(me, r);
  const mine = r.senderId === me;
  return {
    id: r.id, with: r.peerUserId, mine, link: r.peerId, text: r.text, ts: r.timestamp, seq: r.seq,
    clock: [r.vector?.[me] ?? 0, r.vector?.[r.peerUserId] ?? 0], state,
    // Still 'sending' is a line cut off by a reload: on the other device nothing is sending it.
    ...(mine && state === 0 && r.status !== 'sent' ? { failed: true } : {}),
  };
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Shape-check a line from another device; null when it isn't one of this member's. */
export function readHandedLine(me: string, raw: unknown): HandedLine | null {
  const l = raw as Partial<HandedLine> | null;
  if (!l || typeof l !== 'object' || !isText(l.id, 200) || !isText(l.with, 200) || l.with === me) return null;
  if (typeof l.mine !== 'boolean' || !isText(l.link, 200) || !isText(l.text, CHAT_MESSAGE_MAX_LENGTH)) return null;
  if (!isCount(l.ts) || !isCount(l.seq) || !isCount(l.state)) return null;
  if (!Array.isArray(l.clock) || l.clock.length !== 2 || !l.clock.every(isCount)) return null;
  return {
    id: l.id, with: l.with, mine: l.mine, link: l.link, text: l.text, ts: l.ts, seq: l.seq, clock: [l.clock[0], l.clock[1]],
    state: Math.min(Math.floor(l.state), l.mine ? 2 : 1), ...(l.failed === true ? { failed: true } : {}),
  };
}
