import { describe, it, expect } from 'vitest';
import { toolGeometry, TOOL_HEIGHT } from '../ToolModel';
import { toolLook } from '../toolLook';
import { isBucket } from '../BucketModel';
import { isUnicycle } from '@/lib/brain/unicycle';
import { isFishingRod } from '@/lib/brain/sea/handRod';
import { getPrefab, isCarriedPrefab, listPrefabsBySection } from '@/lib/brain/prefabHouseCatalog';
import { hangsUpright } from '@/lib/brain/npc/rig/villagerAct';
import { deriveForgedTool, FORGE_TOOL_ACTIONS } from '@/lib/brain/toolForge';
import { registerCustomTool } from '@/lib/brain/toolCatalog';

const forged = FORGE_TOOL_ACTIONS.map(({ id: actionKind }) => {
  const tool = deriveForgedTool(
    { id: 'look-test', name: 'Test', constituents: [{ symbol: 'Fe', count: 4 }, { symbol: 'C', count: 6 }] } as never,
    { actionKind },
  );
  registerCustomTool(tool);
  return { actionKind, tool };
});

describe('what a carried tool looks like', () => {
  it('every carried item has a model', () => {
    const carried = [...listPrefabsBySection('tools'), ...listPrefabsBySection('consumables')].filter(isCarriedPrefab);
    expect(carried.length).toBeGreaterThan(6);
    for (const p of carried) {
      expect(!!toolLook(p.id) || isBucket(p.id) || isFishingRod(p.id) || isUnicycle(p.id), p.id).toBe(true);
    }
  });

  it('a forged tool takes the shape of its work, in its own colour', () => {
    const shapes = Object.fromEntries(forged.map(({ actionKind, tool }) => [actionKind, toolLook(tool.id)?.shape]));
    expect(shapes).toEqual({ chop: 'axe', mine: 'pick', dig: 'shovel', gather: 'sickle', fish: undefined });
    for (const { tool } of forged) if (toolLook(tool.id)) expect(toolLook(tool.id)!.head).toBe(tool.color);
  });

  it('building pieces are not tools', () => {
    expect(toolLook(listPrefabsBySection('walls')[0].id)).toBeNull();
  });

  it('each shape stands on the ground at the height it is said to have', () => {
    for (const [shape, height] of Object.entries(TOOL_HEIGHT) as [keyof typeof TOOL_HEIGHT, number][]) {
      let low = Infinity;
      let high = -Infinity;
      for (const g of Object.values(toolGeometry(shape))) {
        g.computeBoundingBox();
        low = Math.min(low, g.boundingBox!.min.y);
        high = Math.max(high, g.boundingBox!.max.y);
      }
      expect(Math.abs(low), shape).toBeLessThan(0.01);
      expect(Math.abs(high - height), shape).toBeLessThan(0.01);
    }
    expect(getPrefab('tool_axe_stone')!.height).toBe(TOOL_HEIGHT.axe);
  });

  it('a villager holds a forged sickle by its handle, and lets a bucket hang', () => {
    expect(hangsUpright(forged.find((f) => f.actionKind === 'gather')!.tool.id)).toBe(false);
    expect(hangsUpright('tool_bucket_wood')).toBe(true);
  });
});
