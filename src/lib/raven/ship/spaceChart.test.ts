import { afterEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, MOON_ORBIT_RADIUS, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { getHomeNormal } from '@/lib/brain/mapLandmarks';
import { logFind } from '@/lib/brain/starHuntStore';
import { starboardOf } from '@/lib/brain/sea/dockSite';
import { chartFrom, getSpaceChart, stanceOn } from './spaceChart';
import type { ShipPose } from './berth';
import { WORLDS } from './worlds';

afterEach(() => setEarthPoseTime(null));

const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return v.map((q) => q / l) as Vec3; };
/** A ship at `origin`, her bow towards `to`. */
function facing(origin: Vec3, to: Vec3): ShipPose {
  const heading = unit(to.map((v, i) => v - origin[i]) as Vec3);
  const side = starboardOf(heading, Math.abs(heading[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const starboard = unit(side);
  const up = starboardOf(heading, starboard).map((v) => -v) as Vec3;
  return { up, heading, starboard: starboardOf(up, heading), deckRadius: 0, origin };
}

describe('the chart of space', () => {
  it('puts what her bow points at straight up the map, and the Earth behind her astern', () => {
    setEarthPoseTime(5000);
    const moon = WORLDS.moon.frame().origin;
    const from = unit(moon).map((v) => v * 4000) as Vec3;
    const { worlds: [earth, there] } = chartFrom(facing(from, moon));
    expect(there.x).toBeCloseTo(0, 3);
    expect(there.above).toBeCloseTo(0, 3);
    expect(there.ahead).toBeCloseTo(MOON_ORBIT_RADIUS - 4000, 1);
    expect(earth.ahead).toBeCloseTo(-4000, 1);
    expect(earth.sight.metres).toBeCloseTo(4000 - EARTH_RADIUS, 1);
  });

  it('shows the village only from its own side of the Earth', () => {
    const h = getHomeNormal();
    const over = h.map((v) => v * 4000) as Vec3;
    const behind = h.map((v) => v * -4000) as Vec3;
    expect(chartFrom(facing(over, [0, 0, 0])).home?.ahead).toBeCloseTo(4000 - EARTH_RADIUS, 1);
    expect(chartFrom(facing(behind, [0, 0, 0])).home).toBeNull();
  });

  it('gives away no star figure you have not found', () => {
    const pose = facing([0, 5000, 0], [0, 0, 0]);
    expect(chartFrom(pose).sky.map((s) => s.id)).toEqual(['sun']);
    logFind('cat', 1);
    expect(chartFrom(pose).sky.map((s) => s.id)).toEqual(['sun', 'cat']);
  });

  it('hangs from the Moon under your feet when you walk there, and leaves the Earth to its own map', () => {
    setEarthPoseTime(5000);
    const { origin, y } = WORLDS.moon.frame();
    const at = origin.map((v, i) => v + y[i] * WORLDS.moon.radius) as Vec3;
    const chart = chartFrom(stanceOn(WORLDS.moon, at, null));
    expect(chart.worlds[1].above).toBeCloseTo(-WORLDS.moon.radius, 1);
    expect(Math.hypot(chart.worlds[1].x, chart.worlds[1].ahead)).toBeLessThan(0.01);
    expect(getSpaceChart(at, 'moon', null)).not.toBeNull();
    expect(getSpaceChart([0, EARTH_RADIUS, 0], undefined, null)).toBeNull();
  });
});
