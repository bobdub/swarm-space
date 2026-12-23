import { afterEach, describe, expect, it } from 'vitest';
import { setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { RavenCrew } from '@/lib/raven/ship/crew';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { WORLDS, type WorldId } from '@/lib/raven/ship/worlds';
import { courseLine, nextWorld, skyLine } from './CrewHud';

afterEach(() => setEarthPoseTime(null));

/** A ship with someone at the controls, out in space or low over `at`. */
function ship(at: WorldId, inSpace: boolean): RavenFlight {
  setEarthPoseTime(5000);
  const crew = new RavenCrew();
  const { origin, y } = WORLDS[at].frame();
  const from = origin.map((v, i) => v + y[i] * (WORLDS[at].radius + 1200)) as Vec3;
  const pose = { up: [0, 1, 0], heading: [1, 0, 0], starboard: [0, 0, 1], deckRadius: 0, origin: from };
  return { crew, inSpace: () => inSpace, world: () => WORLDS[at], piloting: () => true, now: () => ({ pose, rampLength: 0 }) } as unknown as RavenFlight;
}
const name = (r: RavenFlight) => skyLine(r)?.split(':')[0];

describe("the pilot's line to another world", () => {
  it('steps through every world, and round again', () => {
    const r = ship('earth', true);
    const seen = [name(r)];
    for (let i = 0; i < 5; i++) { nextWorld(r); seen.push(name(r)); }
    expect(seen).toEqual(['The Moon', 'Cindra', 'Verdane', 'Nivara', 'The Earth', 'The Moon']);
  });

  it('leads home from a planet, and never to the one below', () => {
    const r = ship('cindra', false);
    expect(name(r)).toBe('The Earth');
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 8; i++) { nextWorld(r); seen.add(name(r)); }
    expect(seen).toEqual(new Set(['The Earth', 'The Moon', 'Verdane', 'Nivara']));
  });

  it('is silent over the Earth, where the course says the way instead', () => {
    const r = ship('earth', false);
    nextWorld(r);
    expect(skyLine(r)).toBeNull();
    expect(courseLine(r)).toMatch(/^Cindra: \d+\.\d km, /);
  });
});
