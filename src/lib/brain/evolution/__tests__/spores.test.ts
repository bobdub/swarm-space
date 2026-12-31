import { describe, expect, it } from 'vitest';
import { FIRST_DEATH_EPOCH } from '@/lib/world/evolvedDeaths';
import { EMBER_MUSHROOMS, onEmberTrace, planNormal } from '../../emberIsle/emberIslePlan';
import { travel } from '../../sea/dockSite';
import { MUSHROOM_BEDS_VIEW_M } from '../constants';
import { bodyKin } from '../kin';
import { lifeAt } from '../lifecycle';
import { BASE_CELL_ID } from '../lifeWorld';
import { MUSHROOM_BED_R, getMeadows, getMushroomBeds, lifeSitesNear, mushroomGround } from '../shore';
import { SPORES, SPORE_EPOCH, findSpores } from '../spores';

const beds = getMushroomBeds();

describe("the mushrooms of Ember's Brew", () => {
  it('come from the mushrooms that evolved in the meadows, as a full replay finds them', () => {
    expect(findSpores(getMeadows(), EMBER_MUSHROOMS.map((p) => mushroomGround(planNormal(p))))).toEqual(SPORES);
    expect(new Set(SPORES.map((s) => s.speciesId)).size).toBe(EMBER_MUSHROOMS.length);
  });

  it('took hold after the wind took them, before any player could kill a mushroom', () => {
    expect(beds).toHaveLength(EMBER_MUSHROOMS.length);
    for (const b of beds) {
      expect(b.env.founder!.epoch).toBeGreaterThan(SPORE_EPOCH);
      expect(b.env.founder!.epoch).toBeLessThan(FIRST_DEATH_EPOCH);
    }
  });

  it('are alive in every bed, seen beside the path, and each can be gathered', () => {
    for (const b of beds) {
      const { checkpoint, colony: { cells: c, count } } = lifeAt(b.env, 4310, 80);
      expect(checkpoint.lineages.every((l) => l.rootId === BASE_CELL_ID)).toBe(true);
      let seen = 0;
      for (let i = 0; i < count; i++) {
        const v = [0, 1, 2].map((a) => b.e1[a] * c.x[i] + b.e2[a] * c.z[i]) as [number, number, number];
        const far = Math.hypot(...v);
        expect(far).toBeLessThanOrEqual(MUSHROOM_BED_R);
        expect(bodyKin(checkpoint, b.env, c.lineage[i], c.derived, i)).toBe('mushroom');
        if (!onEmberTrace(travel(b.home, v.map((x) => x / far) as [number, number, number], far), 0.3)) seen++;
      }
      expect(seen, b.id).toBeGreaterThanOrEqual(8);
    }
  });

  it('are worked out only for somebody near', () => {
    const at = (m: number) => lifeSitesNear(travel(beds[4].home, [beds[4].e1[0] / (4 / 9), beds[4].e1[1] / (4 / 9), beds[4].e1[2] / (4 / 9)], m), 170).map((s) => s.id);
    expect(at(5)[0]).toBe(beds[4].id);
    expect(at(MUSHROOM_BEDS_VIEW_M + 5)).not.toContain(beds[4].id);
  });
});
