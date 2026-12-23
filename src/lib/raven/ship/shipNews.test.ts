import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { tellWhere } from './crewChat';
import type { RavenFlight } from './flight';
import { readNews } from './shipNews';
import { WORLDS, type WorldId } from './worlds';

/** The ship as she tells of herself, at `origin` (Earth-local). */
function ship(origin: Vec3, near: WorldId, over: { space?: boolean; landed?: boolean; height?: number } = {}): RavenFlight {
  const pose = { up: [0, 1, 0] as Vec3, heading: [0, 0, 1] as Vec3, starboard: [-1, 0, 0] as Vec3, deckRadius: Math.hypot(...origin), origin };
  return {
    world: () => WORLDS[near], readout: () => ({ height: 0, landed: false, space: false, speed: 0, climb: 0, ...over }), now: () => ({ pose }),
    voyage: () => 1, pilot: () => null, level: () => 1, pot: { bowls: () => 0 }, crew: { course: () => null, aboard: () => [] },
  } as unknown as RavenFlight;
}
const where = (raven: RavenFlight) => tellWhere(readNews(raven, null, () => ''));

describe('where she is', () => {
  it('out in space: the nearest world, and always the way back to the Earth and the Moon', () => {
    const by = WORLDS.cindra.frame().origin;
    const said = where(ship([by[0], by[1] + 5000, by[2]], 'cindra', { space: true }));
    expect(said).toMatch(/^We are out in space, .* from Cindra\. Cindra: /);
    expect(said).toContain(' The Earth: ');
    expect(said).toContain(' The Moon: ');
    expect(said).not.toMatch(/the Cindra/i);
    expect(said.match(/: /g)!.length).toBeLessThanOrEqual(4);
  });

  it('on a world and over it', () => {
    const at = WORLDS.nivara.frame().origin;
    const there: Vec3 = [at[0], at[1] + WORLDS.nivara.radius, at[2]];
    expect(where(ship(there, 'nivara', { landed: true }))).toMatch(/^We are standing on Nivara\./);
    expect(where(ship(there, 'moon', { height: 60 }))).toMatch(/^We are flying over the Moon, 60 m up\./);
    expect(where(ship([0, EARTH_RADIUS + 50, 0], 'earth', { height: 50 }))).toMatch(/^We are flying over the Earth, 50 m up, holding still\./);
  });
});
