import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/brain/builder/ToolPurchaseCard', () => ({ ToolPurchaseCard: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => null }));
vi.mock('@/lib/world/toolPurchases', () => ({ ownsTool: async () => false, TOOL_PURCHASE_EVENT: 'tool-purchase' }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({ subscribeMintedPrefabs: () => () => {} }));
vi.mock('@/lib/brain/toolMintStore', () => ({ subscribeForgedTools: () => () => {} }));

import { MemoryRouter } from 'react-router-dom';
import { BrainBuilderBar } from '@/components/brain/builder/BrainBuilderBar';
import { BuilderInventory } from '@/components/brain/builder/BuilderInventory';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';
import { _resetPlayModeForTest, setMeshOnline } from '@/lib/world/playMode';
import { LOOKUP_WAIT_MS, _resetSpeciesLookupsForTest, attachSpeciesNameGossip } from '@/lib/world/speciesNameLookup';
import { NAMING_SINCE_MS, _resetSpeciesNamesForTest, mergeSpeciesName, recordDiscovery } from '@/lib/world/speciesNamesStore';

const NOW = NAMING_SINCE_MS + 86_400_000;
const LOOK = { swatch: '#a0b0c0', rooted: true, elements: [0.25, 0.15, 0.1, 0.3, 0.1, 0.1] };
const builder = { selectPrefab: vi.fn(), selectedPrefabId: null, activeSection: 'walls' } as unknown as UseBrainBuilder;
const send = vi.fn();

function open() {
  render(<BuilderInventory open builder={builder} selfId="me" onClose={() => {}} />);
  fireEvent.click(screen.getByTestId('inventory-section-discovered'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  send.mockClear();
  _resetSpeciesNamesForTest();
  _resetSpeciesLookupsForTest();
  _resetPlayModeForTest({ online: true });
  attachSpeciesNameGossip(send);
});
afterEach(() => { vi.useRealTimers(); });

describe('the Discovered tab', () => {
  it('shows what was seen, asks peers, then takes a name and marks it gold', () => {
    recordDiscovery(7, LOOK, NOW);
    open();
    const entry = screen.getByTestId('discovered-7');
    expect(entry.textContent).toMatch(/Unknown species/);
    expect(entry.textContent).toMatch(/Rooted/);
    expect(entry.textContent).toMatch(/H25%C15%N10%O30%P10%S10%/);
    expect(entry.textContent).toMatch(/Discovered .*Year \d+/);
    expect(screen.queryByLabelText('Species name')).toBeNull();
    act(() => { vi.advanceTimersByTime(LOOKUP_WAIT_MS); });
    fireEvent.change(screen.getByLabelText('Species name'), { target: { value: 'Glimfoot' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByTestId('discovered-name').textContent).toBe('Glimfoot');
    expect(screen.getByTestId('discovered-gold')).toBeTruthy();
    expect(screen.queryByLabelText('Species name')).toBeNull();
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'species-name-record', speciesId: 7, name: 'Glimfoot', namedBy: 'me' }));
  });

  it("another player's name has no gold and can't be changed", () => {
    recordDiscovery(7, LOOK, NOW);
    mergeSpeciesName({ speciesId: 7, name: 'Theirs', namedBy: 'ann', namedAt: NOW }, NOW);
    open();
    expect(screen.getByTestId('discovered-name').textContent).toBe('Theirs');
    expect(screen.queryByTestId('discovered-gold')).toBeNull();
    expect(screen.queryByLabelText('Species name')).toBeNull();
    // Only asked whether anyone holds an earlier one.
    expect(send.mock.calls).toEqual([[{ type: 'species-name-query', speciesId: 7 }]]);
  });

  it('offline it only says to connect, and asks as soon as there is a peer', () => {
    _resetPlayModeForTest({ online: false });
    recordDiscovery(7, LOOK, NOW);
    open();
    expect(screen.getByTestId('discovered-offline').textContent).toMatch(/Connect with other players/);
    expect(send).not.toHaveBeenCalled();
    act(() => setMeshOnline(true));
    expect(screen.getByTestId('discovered-asking')).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('asks once the mesh is attached, when the tab was open before it', () => {
    attachSpeciesNameGossip(null);
    recordDiscovery(7, LOOK, NOW);
    open();
    expect(send).not.toHaveBeenCalled();
    act(() => attachSpeciesNameGossip(send));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is a tab of the builder bar too', () => {
    render(<MemoryRouter><BrainBuilderBar builder={builder} selfId="me" /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('builder-tab-discovered'));
    expect(screen.getByTestId('discovered-empty')).toBeTruthy();
  });
});
