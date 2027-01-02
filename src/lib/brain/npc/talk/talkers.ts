/**
 * talkers — everybody a player can talk to: the villagers, and the people of
 * Ember's Brew, who are in no roster (`emberIsle/emberLife.ts`).
 */
import { getEarthPoseTime } from '../../earth';
import { emberFolkOf, emberPeopleAt } from '../../emberIsle/emberLife';
import { getNpc, listNpcs } from '../npcRegistry';
import type { Npc } from '../npcTypes';

export const getTalker = (id: string): Npc | undefined => getNpc(id) ?? emberFolkOf(id)?.npc;
export const listTalkers = (): Npc[] => [...listNpcs(), ...emberPeopleAt(getEarthPoseTime()).map((f) => f.npc)];
