/**
 * Calendar events, as posts on the maker's channel.
 *
 * The title and notes are the post's own text. When and where the event is
 * travels as one tag, because tags are already covered by every release's
 * post signature: a new post field would either go unsigned or make devices
 * on an older release refuse the post.
 *
 * The time is an instant (epoch ms). Each viewer reads it in their own time
 * zone, and what remains is always counted from the network clock.
 */
import type { Post } from '@/types';
import { meetingNameToSlug, meetingPath, meetingTitle, parseMeetingPath } from '@/lib/meeting/meetingRoom';

export const EVENT_TITLE_MAX = 80;
/** Title and notes together stay under the length at which a post turns into a blog. */
export const EVENT_NOTES_MAX = 600;

const EVENT_TAG_PREFIX = 'event:v1:';
const EVENT_TAG_MAX = 1_000;
const PLACE_NAME_MAX = 80;
/** The last instant a Date can hold. */
const MAX_DATE_MS = 8.64e15;

export type EventPlace =
  | { kind: 'project'; id: string; name: string }
  | { kind: 'meeting'; room: string; host: string }
  | { kind: 'brain' };

export interface EventDetails {
  /** When it starts, in epoch ms on the network clock. */
  at: number;
  place: EventPlace;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function readPlace(raw: unknown): EventPlace | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'brain') return { kind: 'brain' };
  if (raw.kind === 'project') {
    if (typeof raw.id !== 'string' || !raw.id || typeof raw.name !== 'string') return null;
    return { kind: 'project', id: raw.id, name: raw.name.slice(0, PLACE_NAME_MAX) };
  }
  if (raw.kind === 'meeting' && typeof raw.room === 'string' && typeof raw.host === 'string') {
    // The meeting link's own reader decides what a real room and host look like.
    const address = parseMeetingPath(meetingPath({ name: raw.room, hostPeerId: raw.host }));
    return address && { kind: 'meeting', room: address.name, host: address.hostPeerId };
  }
  return null;
}

export function eventTag({ at, place }: EventDetails): string {
  const kept = place.kind === 'project' ? { ...place, name: place.name.slice(0, PLACE_NAME_MAX) } : place;
  return EVENT_TAG_PREFIX + JSON.stringify({ at, place: kept });
}

/** The event a post announces, or null when it is an ordinary post. */
export function readEvent(post: Pick<Post, 'tags'>): EventDetails | null {
  if (!Array.isArray(post.tags)) return null;
  const tag = post.tags.find((t) => typeof t === 'string' && t.startsWith(EVENT_TAG_PREFIX));
  if (!tag || tag.length > EVENT_TAG_MAX) return null;
  try {
    const raw: unknown = JSON.parse(tag.slice(EVENT_TAG_PREFIX.length));
    if (!isRecord(raw) || typeof raw.at !== 'number' || !Number.isFinite(raw.at) || Math.abs(raw.at) > MAX_DATE_MS) return null;
    const place = readPlace(raw.place);
    return place && { at: raw.at, place };
  } catch {
    return null;
  }
}

export function eventText(title: string, notes: string): string {
  return [title.trim().slice(0, EVENT_TITLE_MAX), notes.trim().slice(0, EVENT_NOTES_MAX)].filter(Boolean).join('\n\n');
}

export function placeLabel(place: EventPlace): string {
  if (place.kind === 'project') return place.name || 'Project';
  if (place.kind === 'meeting') return `${meetingTitle(place.room)} (meeting room)`;
  return 'The Brain';
}

export function placePath(place: EventPlace): string {
  if (place.kind === 'project') return `/projects/${encodeURIComponent(place.id)}`;
  if (place.kind === 'meeting') return meetingPath({ name: place.room, hostPeerId: place.host });
  return '/brain';
}

/** A meeting room of one's own, or null when the name has nothing usable in it. */
export function meetingPlace(roomName: string, hostPeerId: string): EventPlace | null {
  const room = meetingNameToSlug(roomName);
  return room ? readPlace({ kind: 'meeting', room, host: hostPeerId }) : null;
}

/** The picked day and an "HH:MM" time, read in this device's time zone. */
export function eventInstant(day: Date, time: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(time);
  if (!match) return null;
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(match[1]), Number(match[2])).getTime();
  return Number.isFinite(at) ? at : null;
}

export interface TimeLeft { days: number; hours: number; minutes: number; seconds: number }

/** What remains until `at`, or null once it has started. */
export function timeLeft(at: number, now: number): TimeLeft | null {
  if (at <= now) return null;
  // Rounded up, so the last second reads 1 and the event starts as it runs out.
  const total = Math.ceil((at - now) / 1000);
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor(total / 3_600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60,
  };
}
