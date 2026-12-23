import { beforeEach, describe, expect, it } from 'vitest';
import { getHeldTool, setHeldTool } from '@/lib/world/heldToolStore';
import { findCastSpot, isFishingRod } from '../../sea/handRod';
import { travel } from '../../sea/dockSite';
import { getPondCarve, pondDepthAt, pondGroundAt, pondNormal } from '../pondCarve';
import { RACK_REACH_M, ROD_KEEP_M, atPondRack, borrowPondRod, pondRackSite, returnPondRod, returnPondRodIfFar } from '../pondRods';

const site = pondRackSite();
const away = site.toWater.map((v) => -v) as [number, number, number];

beforeEach(() => setHeldTool(null));

describe('the rods by the village pond', () => {
  it('stands on dry bank inside the rim, with water in casting reach', () => {
    expect(pondGroundAt(site.normal)).not.toBeNull();
    expect(pondDepthAt(site.normal)).toBe(0);
    expect(findCastSpot(travel(site.normal, away, 1), site.toWater)).toMatchObject({ pond: true });
  });

  it('is in reach only beside the rack', () => {
    expect(atPondRack(travel(site.normal, away, RACK_REACH_M - 0.5))).toBe(true);
    expect(atPondRack(travel(site.normal, away, RACK_REACH_M + 0.5))).toBe(false);
  });

  it('lends a rod and gives back what was in the hand', () => {
    borrowPondRod('me');
    const rod = getHeldTool()!;
    expect(isFishingRod(rod.prefabId)).toBe(true);
    expect(returnPondRod()).toBe(true);
    expect(getHeldTool()).toBeNull();

    const axe = { prefabId: 'tool_stone_axe', source: rod.source };
    setHeldTool(axe);
    expect(returnPondRod()).toBe(false);
    borrowPondRod('me');
    borrowPondRod('me');
    expect(returnPondRod()).toBe(true);
    expect(getHeldTool()).toBe(axe);
  });

  it('goes back once carried off, and leaves a rod of your own alone', () => {
    const k = getPondCarve();
    const near = pondNormal(k, ROD_KEEP_M - 1, 0);
    const far = pondNormal(k, ROD_KEEP_M + 1, 0);
    borrowPondRod('me');
    const { source, prefabId } = getHeldTool()!;
    expect(returnPondRodIfFar(near)).toBe(false);
    expect(returnPondRodIfFar(far)).toBe(true);
    setHeldTool({ prefabId, source });
    expect(returnPondRodIfFar(far)).toBe(false);
    expect(getHeldTool()).not.toBeNull();
  });
});
