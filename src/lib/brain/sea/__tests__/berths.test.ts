import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setEarthPoseTime, endEarthFrame } from '../../earth';
import { groundElevationAt } from '../../groundHeight';
import { structureFrame } from '@/lib/world/structureFrame';
import { VILLAGE_BERTH, berthById, berthIdFor, berthNear, listBerths, setBuiltBerths } from '../berths';
import { findJettySite, getVillageDockSite, travel, type DockSite } from '../dockSite';
import { Fleet } from '../fleet';
import { _resetCrewForTest } from '../crew';

function farJetty(): DockSite {
  const dock = getVillageDockSite()!;
  for (let b = 0; b < 72; b++) {
    const f = structureFrame(dock.jettyStart, (b * Math.PI) / 36).forward;
    for (let m = 820; m < 3000; m += 8) {
      const dir = travel(dock.jettyStart, f, m);
      if (Math.abs(groundElevationAt(dir)) > 1) continue;
      const r = findJettySite(dir, f);
      if (r.ok) return r.site;
    }
  }
  throw new Error('no far shore');
}

const ID = berthIdFor('abc');
beforeEach(() => { _resetCrewForTest(); setEarthPoseTime(28_000_000); endEarthFrame(); });
afterEach(() => { setBuiltBerths([]); setEarthPoseTime(null); });

describe('a jetty a player built', () => {
  it('has a berth of its own, with a boat moored in deep enough water', () => {
    const site = farJetty();
    expect(Math.min(...site.boatDepths)).toBeGreaterThan(1.5);
    setBuiltBerths([{ id: ID, site }]);
    expect(listBerths().map((b) => b.id)).toEqual([VILLAGE_BERTH, ID]);
    expect(berthNear(site.boatCenter, 30)?.id).toBe(ID);
    expect(berthById(ID)?.site).toBe(site);

    const fleet = new Fleet();
    const boat = fleet.dock(ID)!;
    expect(boat).toMatchObject({ kind: 'dock', berth: ID, owner: null });
    expect(boat.key).not.toBe(fleet.dock()!.key);
    expect(fleet.dock(ID)).toBe(boat);
  });

  it('brings its boat along when the jetty is moved', () => {
    const site = farJetty();
    setBuiltBerths([{ id: ID, site }]);
    const fleet = new Fleet();
    const stock = (fleet as unknown as { stockBerths(): unknown }).stockBerths.bind(fleet);
    stock();
    const before = fleet.dock(ID)!;
    setBuiltBerths([{ id: ID, site: { ...site } }]);
    stock();
    expect(fleet.dock(ID)).toBe(before);
    const moved = { ...site, boatCenter: travel(site.boatCenter, site.boatHeading, 40) };
    setBuiltBerths([{ id: ID, site: moved }]);
    stock();
    expect(fleet.dock(ID)).not.toBe(before);
    expect(fleet.dock(ID)!.vessel.motion.n).toEqual(moved.boatCenter);
  });

  it('gives its boat to whoever sails it, and moors a fresh one', () => {
    setBuiltBerths([{ id: ID, site: farJetty() }]);
    const fleet = new Fleet();
    const first = fleet.dock(ID)!;
    const mine = fleet.claimDock(ID);
    expect(mine).not.toBeNull();
    expect(mine!.berth).toBeUndefined();
    const next = fleet.dock(ID)!;
    expect(next).not.toBe(mine);
    expect(next.berth).toBe(ID);
    expect(first).toBe(mine);
  });
});
