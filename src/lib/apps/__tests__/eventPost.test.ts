import { describe, expect, it } from 'vitest';
import { classifyPost } from '@/lib/blogging/awareness';
import type { Post } from '@/types';
import { EVENT_NOTES_MAX, eventInstant, eventTag, eventText, meetingPlace, placePath, readEvent, timeLeft, type EventPlace } from '../eventPost';

const AT = Date.UTC(2027, 0, 1, 12);
const tagged = (raw: unknown) => readEvent({ tags: [`event:v1:${JSON.stringify(raw)}`] });

describe('event posts', () => {
  it('reads back every kind of place', () => {
    const places: EventPlace[] = [
      { kind: 'brain' },
      { kind: 'project', id: 'p1', name: 'Garden' },
      { kind: 'meeting', room: 'team-sync', host: 'peer-abc' },
    ];
    for (const place of places) {
      expect(readEvent({ tags: ['other', eventTag({ at: AT, place })] })).toEqual({ at: AT, place });
    }
    expect(places.map(placePath)).toEqual(['/brain', '/projects/p1', '/meetings/team-sync/peer-abc']);
  });

  it('ignores ordinary posts and malformed events from peers', () => {
    expect(readEvent({})).toBeNull();
    expect(readEvent({ tags: ['music'] })).toBeNull();
    expect(readEvent({ tags: ['event:v1:{oops'] })).toBeNull();
    expect(tagged({ at: 'soon', place: { kind: 'brain' } })).toBeNull();
    expect(tagged({ at: 1e300, place: { kind: 'brain' } })).toBeNull();
    expect(tagged({ at: AT, place: { kind: 'elsewhere' } })).toBeNull();
    expect(tagged({ at: AT, place: { kind: 'meeting', room: 'x', host: 'https://evil.example' } })).toBeNull();
    expect(tagged({ at: AT, place: { kind: 'project', id: 'p', name: 'x'.repeat(2000) } })).toBeNull();
  });

  it('names a meeting room only when the name can go in a link', () => {
    expect(meetingPlace('Team Sync!', 'peer-abc')).toEqual({ kind: 'meeting', room: 'team-sync', host: 'peer-abc' });
    expect(meetingPlace('!!!', 'peer-abc')).toBeNull();
  });

  it('counts down in whole units and stops at the start', () => {
    expect(timeLeft(AT, AT - 90_061_000)).toEqual({ days: 1, hours: 1, minutes: 1, seconds: 1 });
    expect(timeLeft(AT, AT - 1)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(timeLeft(AT, AT)).toBeNull();
  });

  it("reads the picked day and time in the device's own zone", () => {
    expect(eventInstant(new Date(2027, 4, 6), '18:30')).toBe(new Date(2027, 4, 6, 18, 30).getTime());
    expect(eventInstant(new Date(2027, 4, 6), '')).toBeNull();
  });

  it('never turns an event into a blog, even with long notes', () => {
    expect(eventText(' Party ', ' n'.repeat(EVENT_NOTES_MAX)).length).toBeLessThan(1_000);
    const post = { content: 'word '.repeat(1_000), tags: [eventTag({ at: AT, place: { kind: 'brain' } })] } as Post;
    expect(classifyPost(post).classification).toBe('post');
    expect(classifyPost({ ...post, tags: [] }).classification).toBe('blog');
  });
});
