import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '@/lib/brain/earth';
import { JETTY_TOP } from '@/lib/brain/sea/dockSite';
import { findDockSpot } from './RavenLayer';

describe("The Raven's dock", () => {
  it('finds dry land beside the village jetty, the same on every device', () => {
    const spot = findDockSpot();
    expect(spot).not.toBeNull();
    expect(spot!.position.length()).toBeGreaterThan(EARTH_RADIUS + JETTY_TOP);
    expect(findDockSpot()!.position.toArray()).toEqual(spot!.position.toArray());
  });
});
