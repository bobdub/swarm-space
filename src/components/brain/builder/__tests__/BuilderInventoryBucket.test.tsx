import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/brain/builder/ToolPurchaseCard', () => ({ ToolPurchaseCard: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => null }));
vi.mock('@/lib/world/toolPurchases', () => ({ ownsTool: async () => false, TOOL_PURCHASE_EVENT: 'tool-purchase' }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({ subscribeMintedPrefabs: () => () => {} }));
vi.mock('@/lib/brain/toolMintStore', () => ({ subscribeForgedTools: () => () => {} }));

import { BuilderInventory } from '@/components/brain/builder/BuilderInventory';
import { equipCatalogTool } from '@/components/brain/builder/BrainBuilderBar';
import { goesStraightToHand, isStoneHandTool } from '@/lib/brain/toolCatalog';
import { FIRE_PIT_ID, TRADING_STAND_ID } from '@/lib/brain/prefabHouseCatalog';
import { toolKindOf } from '@/lib/brain/npc/npcTools';
import { listPrefabsBySection } from '@/lib/brain/prefabHouseCatalog';
import { getHeldTool, setHeldTool } from '@/lib/world/heldToolStore';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';

const BUCKET = 'tool_bucket_wood';

describe('taking the Wooden Bucket from the builder', () => {
  beforeEach(() => setHeldTool(null));

  it('puts it in the hand instead of staging it on the ground', () => {
    const builder = { selectPrefab: vi.fn(), selectedPrefabId: null } as unknown as UseBrainBuilder;
    render(<BuilderInventory open builder={builder} onClose={() => {}} onEquipTool={(id) => equipCatalogTool(id, 'me')} />);
    fireEvent.click(screen.getByTestId('inventory-section-tools'));
    fireEvent.click(screen.getByTestId(`inventory-tile-${BUCKET}`));
    expect(getHeldTool()?.prefabId).toBe(BUCKET);
    expect(builder.selectPrefab).not.toHaveBeenCalledWith(BUCKET);
    expect(isStoneHandTool(BUCKET)).toBe(true);
  });

  it('never raises a tool the villagers would come and take', () => {
    const wanted = listPrefabsBySection('tools').filter((p) => toolKindOf(p.id));
    expect(wanted.map((p) => p.id)).toContain(BUCKET);
    for (const p of wanted) expect(goesStraightToHand(p.id), p.id).toBe(true);
    expect(goesStraightToHand(FIRE_PIT_ID)).toBe(false);
    expect(goesStraightToHand(TRADING_STAND_ID)).toBe(false);
  });
});
