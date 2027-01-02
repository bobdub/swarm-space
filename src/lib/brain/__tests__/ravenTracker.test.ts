import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, MOON_RADIUS, getEarthPoseTime, setEarthPoseTime, type Vec3 } from '../earth';
import { getNorthFrame, unprojectFromMap } from '../mapProjection';
import { trackRaven } from '../ravenTracker';
import { PLANETS } from '../planets';
import { starboardOf } from '../sea/dockSite';
import { getRavenBerth } from '@/lib/raven/ship/berth';
import { getRaven, launchRaven } from '@/lib/raven/ship/flight';

const NOW = 5000;
const berth = getRavenBerth()!.pose.up;
/** From a spot this far (m) east of a place, on a world of this radius. */
const eastOf = (n: Vec3, m: number, radius = EARTH_RADIUS) => getNorthFrame(unprojectFromMap(getNorthFrame(n), m, 0, radius));
const spot: Vec3 = [0.6, 0.48, 0.64];
const still = { v: 0, c: 0, w: 0, t: NOW, s: NOW - 60, m: 0, b: 'bea', e: NOW * 10 };
/** What a peer says of her, once the next step has put her there. */
function told(rv: object) {
  const h = starboardOf(spot, [0, 1, 0]);
  const l = Math.hypot(...h);
  const raven = getRaven()!;
  raven.hear({ rv: { ...still, n: spot, h: h.map((x) => x / l), l: 0, ...rv } }, getEarthPoseTime(), 'bea');
  const empty = { getBodies: () => [], getBody: () => undefined } as unknown as Parameters<typeof raven.tick>[0];
  raven.tick(empty, 1 / 60, getEarthPoseTime());
}

let land: (() => void) | null = null;
beforeEach(() => { localStorage.clear(); setEarthPoseTime(NOW); land = launchRaven(() => 'ann', () => 'ann'); });
afterEach(() => { land?.(); setEarthPoseTime(null); });

describe('tracking The Raven', () => {
  it('says nothing while there is no Raven', () => {
    land?.();
    expect(trackRaven('earth', eastOf(berth, 500))).toBeNull();
  });

  it('points to her at home', () => {
    const track = trackRaven('earth', eastOf(berth, 500))!;
    expect(track).toMatchObject({ home: true, short: '500 m W', says: '500 m W, at home by the jetty' });
    expect(track.spot!.distanceM).toBeCloseTo(500, 0);
    expect(trackRaven('earth', eastOf(berth, 5))!.short).toBe('right here');
  });

  it('points to her in the air over the Earth, however far', () => {
    told({ r: EARTH_RADIUS + 120 });
    expect(trackRaven('earth', eastOf(spot, 300))).toMatchObject({ home: false, says: '300 m W, in the air' });
    // North turns on the way round so small a world, so only the distance is told here.
    expect(trackRaven('earth', eastOf(spot, 2000))!.spot!.distanceM).toBeCloseTo(2000, 0);
  });

  it('names the world she is on when it is not yours, and points to her once you are there', () => {
    told({ k: 'm', r: MOON_RADIUS + 60 });
    expect(trackRaven('earth', eastOf(berth, 500))).toMatchObject({ spot: null, home: false, says: 'flying over the Moon' });
    expect(trackRaven('moon', eastOf(spot, 300, MOON_RADIUS))).toMatchObject({ short: '300 m W' });
    expect(trackRaven('cindra', eastOf(spot, 300, PLANETS.cindra.radius))!.spot).toBeNull();
  });

  it('says she has landed on another world', () => {
    told({ k: 'cindra', r: PLANETS.cindra.radius + 10, l: 5 });
    expect(trackRaven('earth', eastOf(berth, 500))).toMatchObject({ spot: null, says: 'landed on Cindra', short: 'on Cindra' });
  });

  it('tells how far out she is in space', () => {
    const up = starboardOf(spot, starboardOf(spot, [0, 1, 0]));
    const l = Math.hypot(...up);
    told({ r: EARTH_RADIUS + 5000, f: { u: up.map((x) => x / l), d: [0, 0, 0], q: 0 } });
    const track = trackRaven('earth', eastOf(berth, 500))!;
    expect(track).toMatchObject({ spot: null, short: 'in space' });
    expect(track.says).toMatch(/^in space, [45]\.\d km from the Earth$/);
  });

  it('tells someone on another world that she went home', () => {
    expect(trackRaven('moon', eastOf(spot, 300, MOON_RADIUS))).toMatchObject({ spot: null, says: 'at home on the Earth' });
  });
});
