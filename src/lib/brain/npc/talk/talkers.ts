/**
 * talkers — everybody a player can talk to: the villagers, and the people of
 * Ember's Brew, who are in no roster (`emberIsle/emberFolk.ts`).
 */
import { EMBER_FOLK, emberFolkOf } from '../../emberIsle/emberFolk';
import { getNpc, listNpcs } from '../npcRegistry';
import type { Npc } from '../npcTypes';

export const getTalker = (id: string): Npc | undefined => getNpc(id) ?? emberFolkOf(id)?.npc;
export const listTalkers = (): Npc[] => [...listNpcs(), ...EMBER_FOLK.map((f) => f.npc)];
