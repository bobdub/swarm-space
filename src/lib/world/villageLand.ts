/**
 * villageLand — the NPC village's own plot.
 *
 * A standing `commons` plot, like the pond's (`pondLand.ts`): the villagers
 * build their homes on it, anyone may walk through, and no player may claim
 * it, dig it up or build on it. It is a fixed place, so every device works
 * it out alike and nothing is claimed, sent or stored. Unlike other public
 * ground it has a fence and a sign (`landFences.ts`). A block somebody
 * claimed before the village moved here stays theirs: signed claims come first.
 */
import { VILLAGE_RECT } from '@/lib/brain/npc/villageSite';
import { WORLD_GRID_ORIGIN_ANCHOR } from './buildGrid';
import type { LandPlot } from './landPlots';

export const NPC_VILLAGE_OWNER = 'npc-village';
export const NPC_VILLAGE_NAME = 'NPC Village';

const PLOT: LandPlot = {
  id: 'npc-village',
  ownerId: NPC_VILLAGE_OWNER,
  cellRect: { ...VILLAGE_RECT },
  anchorId: WORLD_GRID_ORIGIN_ANCHOR,
  priceSwarm: 0,
  claimedAt: 0,
  unlocksLandmarks: false,
  kind: 'commons',
  label: NPC_VILLAGE_NAME,
};

/** The village's plot. */
export function villagePlot(): LandPlot {
  return PLOT;
}

export function isVillagePlot(plot: Pick<LandPlot, 'id'> | null | undefined): boolean {
  return plot?.id === PLOT.id;
}
