import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({ dropTokens: vi.fn(async () => ({})), claimDrop: vi.fn(async () => {}) }));
const token = { id: 'creator:t', ticker: 'TOK', balance: 50, kind: 'creator' };
vi.mock('@/lib/auth', async (load) => ({ ...await load<object>(), getCurrentUser: () => ({ id: 'me' }) }));
vi.mock('@/lib/tokenHolds/holdActions', () => ({ ...m, droppableAssets: async () => [token] }));
vi.mock('@/lib/tokenHolds/dropSpot', () => ({ dropSpot: () => ({ world: 'earth', dir: [0, 1, 0], lift: 0 }) }));
vi.mock('@/lib/tokenHolds/useHolds', async () => {
  const { useSyncExternalStore } = await import('react');
  const { isOnlinePlay, subscribePlayMode } = await import('@/lib/world/playMode');
  return { useHolds: () => [], useOnline: () => useSyncExternalStore(subscribePlayMode, isOnlinePlay) };
});
vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => null }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({ subscribeMintedPrefabs: () => () => {} }));
vi.mock('@/lib/brain/toolMintStore', () => ({ subscribeForgedTools: () => () => {} }));

import { BuilderInventory, INVENTORY_SECTIONS } from '@/components/brain/builder/BuilderInventory';
import { _resetPlayModeForTest, setMeshOnline } from '@/lib/world/playMode';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';

const builder = { selectPrefab: vi.fn(), selectedPrefabId: null } as unknown as UseBrainBuilder;
const open = (projectId: string | null = null) => {
  render(<BuilderInventory open builder={builder} onClose={() => {}} projectId={projectId} />);
  fireEvent.click(screen.getByTestId('inventory-section-drops'));
};

describe('Builder Drops tab', () => {
  beforeEach(() => { vi.clearAllMocks(); _resetPlayModeForTest({ online: true }); });

  it('keeps every tab in the rail that scrolls', () => {
    open();
    const rail = screen.getByTestId('inventory-rail');
    for (const s of INVENTORY_SECTIONS.filter((x) => x.id !== 'apps')) {
      expect(rail.contains(screen.getByTestId(`inventory-section-${s.id}`))).toBe(true);
    }
  });

  it('drops an amount that is held, and only while a peer is connected', async () => {
    open();
    const amount = await screen.findByLabelText('Amount of TOK to drop');
    const drop = screen.getByRole<HTMLButtonElement>('button', { name: 'Drop' });
    expect(drop.disabled).toBe(true);
    fireEvent.change(amount, { target: { value: '51' } });
    expect(drop.disabled).toBe(true);
    fireEvent.change(amount, { target: { value: '20' } });
    act(() => setMeshOnline(false));
    expect(drop.disabled).toBe(true);
    act(() => setMeshOnline(true));
    fireEvent.click(drop);
    await waitFor(() => expect(m.dropTokens).toHaveBeenCalledWith(token, 20, { world: 'earth', dir: [0, 1, 0], lift: 0 }));
  });

  it('points to the Main Brain from inside a project', () => {
    open('p1');
    expect(screen.getByText(/Main Brain/)).toBeTruthy();
    expect(m.dropTokens).not.toHaveBeenCalled();
  });
});
