import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { getRavenBerth } from './berth';
import { CREW_MAX, POSTS, RavenCrew, bearingTo, decodeCourse, decodeCrew, sayBearing } from './crew';
import { DOOR_HALF, POST_SPOTS, SOLIDS, confineInShip, roomAt, type PostId } from './shipLayout';

const at = (post: PostId) => POST_SPOTS.find((s) => s.id === post)!;

/** Players who hear each other at once. */
function crewOf(...ids: string[]) {
  const all = ids.map((id) => ({ id, crew: new RavenCrew(), me: { x: 0, z: 0 } as { x: number; z: number } | null }));
  let now = 100;
  const step = (seconds = 0.1) => {
    now += seconds;
    for (const a of all) for (const b of all) if (a !== b) b.crew.hear(a.id, a.me ? JSON.parse(JSON.stringify(a.crew.wire() ?? {})) : undefined, a.crew.courseWire() ?? undefined, now);
    for (const a of all) a.crew.update(a.me, all.filter((o) => o !== a && o.me).map((o) => o.id), a.id, now, seconds);
  };
  return { all, step, get: (id: string) => all.find((a) => a.id === id)!, now: () => now };
}

describe('the crew', () => {
  it('has a post for everyone but the pilot', () => {
    expect(POSTS.length + 1).toBe(CREW_MAX);
    expect(POST_SPOTS.map((s) => s.id).sort()).toEqual(POSTS.map((p) => p.id).sort());
  });

  it('gives a post to one person, and the same one on every device', () => {
    const { get, step, now } = crewOf('ann', 'bob', 'cat');
    for (const id of ['ann', 'bob', 'cat']) get(id).me = { ...at('engineer') };
    step(); step();
    // Both at the same moment, before either has heard of the other.
    expect(get('ann').crew.take('engineer', now())).toBe(true);
    expect(get('bob').crew.take('engineer', now())).toBe(true);
    step(); step();
    for (const id of ['ann', 'bob', 'cat']) expect(get(id).crew.holder('engineer')?.id).toBe('ann');
    expect(get('bob').crew.myPost()).toBeNull();
    expect(get('cat').crew.take('engineer', now())).toBe(false);
  });

  it('leaves a post by walking away, or by leaving the ship', () => {
    const { get, step, now } = crewOf('ann', 'bob');
    get('ann').me = { ...at('cook') };
    step();
    get('ann').crew.take('cook', now());
    step(); step();
    expect(get('bob').crew.manned('cook')).toBe(true);
    get('ann').me = { x: 0, z: 2 };
    step(); step();
    expect(get('bob').crew.manned('cook')).toBe(false);
    get('ann').me = { ...at('life') };
    step();
    get('ann').crew.take('life', now());
    get('ann').me = null;
    step(1); step(1.5);
    expect(get('ann').crew.wire()).toBeNull();
    expect(get('bob').crew.aboard().map((m) => m.id)).toEqual(['bob']);
  });

  it('has seven places, for the first seven aboard, the same on every device', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const { all, get, step } = crewOf(...ids);
    for (const a of all) a.me = null;
    for (const id of [...ids].reverse()) { get(id).me = { x: 0, z: 0 }; step(); }
    step(); step();
    expect(all.filter((a) => a.crew.over()).map((a) => a.id)).toEqual(['a']);
    for (const a of all) expect(a.crew.aboard().map((m) => m.id)).toEqual(['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']);
  });

  it('shares the newest course, set only by the navigator', () => {
    const { get, step, now } = crewOf('ann', 'bob');
    const n: Vec3 = [0, 1, 0];
    get('bob').crew.setCourse(n, 'Volcano', now());
    expect(get('bob').crew.course()).toBeNull();
    get('ann').me = { ...at('navigator') };
    step();
    get('ann').crew.take('navigator', now());
    get('ann').crew.setCourse(n, 'Volcano', now());
    step();
    expect(get('bob').crew.course()?.name).toBe('Volcano');
    get('ann').crew.setCourse(null, '', now());
    step(); step();
    expect(get('ann').crew.course()).toBeNull();
    expect(get('bob').crew.course()).toBeNull();
  });

  it('knows a ghost among them', () => {
    const { step, get } = crewOf('ann', 'bob');
    get('bob').crew.ghost = true;
    step(); step();
    expect(get('ann').crew.aboard().map((m) => m.ghost)).toEqual([false, true]);
  });

  it('believes nothing impossible from the network', () => {
    expect(decodeCrew({ j: 5, p: 'cook', q: 6 }, 10)).toEqual({ j: 5, p: 'cook', q: 6 });
    expect(decodeCrew({ j: 5, p: 'king', q: 6 }, 10)).toEqual({ j: 5 });
    expect(decodeCrew({ j: 5, p: 'cook', q: 6, g: 1 }, 10)).toEqual({ j: 5, p: 'cook', q: 6, g: 1 });
    for (const bad of [null, {}, { j: -1 }, { j: 1e9 }, { j: 'x' }]) expect(decodeCrew(bad, 10)).toBeNull();
    expect(decodeCourse({ n: [0, 1, 0], name: 'x'.repeat(99), t: 5 }, 10)?.name).toHaveLength(24);
    for (const bad of [{ n: [0, 3, 0], name: 'a', t: 5 }, { n: [0, 1, 0], name: 4, t: 5 }, { n: [0, 1, 0], name: 'a', t: 99 }]) expect(decodeCourse(bad, 10)).toBeNull();
  });
});

describe('the posts aboard', () => {
  it('can be stood at, inside the room they belong to, clear of the doorways', () => {
    for (const s of POST_SPOTS) {
      const free = [];
      for (let x = -4; x <= 4; x += 0.1) for (let z = s.z - 2; z <= s.z + 2; z += 0.1) {
        if (Math.hypot(x - s.x, z - s.z) < s.reach && roomAt(x, z) === roomAt(s.x, s.z) && !confineInShip(x, z, 0, 0.3, 0)) free.push([x, z]);
      }
      expect(free.length, s.id).toBeGreaterThan(20);
    }
    for (const p of SOLIDS.filter((s) => s.id.startsWith('panel'))) expect(p.x1).toBeLessThan(-DOOR_HALF);
  });
});

describe('a bearing', () => {
  it('is measured from the bow', () => {
    const { pose } = getRavenBerth()!;
    const off = (v: Vec3, m: number): Vec3 => {
      const a = m / EARTH_RADIUS;
      return pose.up.map((u, i) => u * Math.cos(a) + v[i] * Math.sin(a)) as Vec3;
    };
    expect(sayBearing(bearingTo(pose, off(pose.heading, 500)))).toBe('500 m, dead ahead');
    expect(sayBearing(bearingTo(pose, off(pose.starboard, 1500)))).toBe('1.5 km, 90° to starboard');
    expect(sayBearing(bearingTo(pose, off(pose.starboard.map((v) => -v) as Vec3, 200)))).toBe('200 m, 90° to port');
    expect(sayBearing(bearingTo(pose, pose.up))).toBe('right below');
  });
});
