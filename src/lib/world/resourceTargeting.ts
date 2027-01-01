/**
 * resourceTargeting — which kind of place an NPC's drive is done at. Pure.
 * Where those places are is in `baseResources.ts` and `npc/huntingGrounds.ts`.
 */
import type { NpcDrive } from '@/lib/brain/npc/npcTypes';
import type { ResourceKind } from './baseResources';

/** Map an NPC drive to the resource kind it should head for, if any. */
export function driveToResourceKind(drive: NpcDrive | undefined): ResourceKind | null {
  switch (drive) {
    case 'drink':            return 'water';
    case 'fish':             return 'water';
    case 'gather':           return 'wood';
    // The routine picks which material site (quarry, clay pit, reed bed).
    case 'craft':            return 'stone';
    case 'hunt':             return 'animal';
    case 'eat':              return 'animal';
    default:                 return null;
  }
}
