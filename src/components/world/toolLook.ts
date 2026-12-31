/**
 * toolLook: what each carried tool looks like, as a shape and its head's
 * colour. `ToolModel` builds it in the world and `PrefabIcon` draws it on the
 * tile with the same colours, so the two match.
 */
import { getToolAny, type ToolActionKind } from '@/lib/brain/toolCatalog';

export const WOOD = '#a86f3b';
export const DARK_WOOD = '#6f4524';
export const STONE = '#aab2bc';
export const IRON = '#7f8a97';
export const CORD = '#dcc08a';
export const GOLD = '#f5c542';
export const PENNANT = '#f2664b';
const SALT = '#f3dcd8';

export type ToolShape = 'knife' | 'axe' | 'shovel' | 'pick' | 'sickle' | 'marker' | 'salt';

export interface ToolLook {
  shape: ToolShape;
  /** Colour of the working end. */
  head: string;
  metal?: boolean;
}

const BY_ID: Record<string, ToolLook> = {
  tool_knife_stone: { shape: 'knife', head: STONE },
  tool_axe_stone: { shape: 'axe', head: STONE },
  tool_shovel_stone: { shape: 'shovel', head: STONE },
  tool_pick_stone: { shape: 'pick', head: STONE },
  tool_pick_prospector: { shape: 'pick', head: IRON, metal: true },
  tool_boundary_marker: { shape: 'marker', head: PENNANT },
  consumable_salt_rock: { shape: 'salt', head: SALT },
};

const BY_ACTION: Record<Exclude<ToolActionKind, 'fish'>, ToolShape> = {
  whittle: 'knife', chop: 'axe', dig: 'shovel', mine: 'pick', gather: 'sickle', claim: 'marker',
};

/**
 * The look of a carried tool, a forged one by the work it does. Null for what
 * has a model of its own (the bucket, the rods) and for anything not carried.
 */
export function toolLook(prefabId: string): ToolLook | null {
  if (BY_ID[prefabId]) return BY_ID[prefabId];
  const tool = getToolAny(prefabId);
  if (!tool || tool.actionKind === 'fish') return null;
  return { shape: BY_ACTION[tool.actionKind], head: tool.color };
}
