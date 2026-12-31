/**
 * The game, as the Raven's crew notice it: each thing the player does in the
 * world, as one of the subjects the crew know (`crewMindLines.ts`). Reads the
 * stores that already announce these things; it changes none of them.
 */
import { onLifeDeath, onLifeRebirth } from '@/lib/brain/life/lifeStore';
import { getCrewRole, subscribeCrew } from '@/lib/brain/sea/crew';
import { onStarFound } from '@/lib/brain/starHuntStore';
import { onGrillDone } from '@/lib/world/cooking';
import { onPlayerHarvest } from '@/lib/world/playerHarvest';
import { subscribePlacements } from '@/lib/world/worldPlacementsStore';
import type { GameTopic } from './crewMindLines';

const HARVEST: Record<string, GameTopic> = {
  wood: 'wood', stone: 'stone', water: 'water',
  food: 'forage', honey: 'forage', fibre: 'forage',
  dirt: 'dig', clay: 'dig', gem: 'dig', gold: 'dig', salt: 'dig',
  obsidian: 'dig', firegem: 'dig', copper: 'dig', jade: 'dig', icecrystal: 'dig', silver: 'dig',
  fish: 'fish', shark: 'fish', egg: 'hens', chicken: 'hens',
};

/** Calls `notice` for each thing the player does. Returns the way to stop. */
export function watchGame(notice: (topic: GameTopic) => void): () => void {
  const since = Date.now();
  const built = new Set<string>();
  let afloat = getCrewRole() !== null;
  const stops = [
    onPlayerHarvest((kind) => { if (HARVEST[kind]) notice(HARVEST[kind]); }),
    onGrillDone((done) => { if (done.some((d) => d.outcome === 'cooked')) notice('cook'); }),
    subscribePlacements((records) => {
      // Newest first, so stop at the first one from before we were watching.
      for (const r of records) {
        if (r.createdAt < since) break;
        if (r._origin !== 'local' || built.has(r.placementId)) continue;
        built.add(r.placementId);
        notice('build');
      }
    }),
    subscribeCrew(() => {
      const now = getCrewRole() !== null;
      if (now && !afloat) notice('sail');
      afloat = now;
    }),
    onStarFound(() => notice('stars')),
    onLifeDeath(() => notice('ghost')),
    onLifeRebirth(() => notice('reborn')),
  ];
  return () => stops.forEach((stop) => stop());
}
