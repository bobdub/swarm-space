import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/brain/builder/ToolPurchaseCard', () => ({ ToolPurchaseCard: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => null }));
vi.mock('@/lib/world/toolPurchases', () => ({ ownsTool: async () => false, TOOL_PURCHASE_EVENT: 'tool-purchase' }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({ subscribeMintedPrefabs: () => () => {} }));
vi.mock('@/lib/brain/toolMintStore', () => ({ subscribeForgedTools: () => () => {} }));

vi.mock('@/components/brain/evolution/speciesPortraits', () => ({
  portraitOf: () => undefined,
  requestPortrait: (id: number, _trace: unknown, done: (url: string) => void) => { done(`data:image/jpeg,${id}`); return () => {}; },
}));

import { MemoryRouter } from 'react-router-dom';
import { BrainBuilderBar } from '@/components/brain/builder/BrainBuilderBar';
import { BuilderInventory } from '@/components/brain/builder/BuilderInventory';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';
import { _resetPlayModeForTest, setMeshOnline } from '@/lib/world/playMode';
import { getMeadows } from '@/lib/brain/evolution/shore';
import { genesisCheckpoint, stepCheckpoint } from '@/lib/brain/evolution/lineage';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S } from '@/lib/brain/evolution/constants';
import { _resetSpeciesTracingForTest } from '@/lib/world/speciesTracing';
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
  _resetSpeciesTracingForTest();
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

  it('shows a picture of a species it can trace, where it was met, and only the colour of one it cannot', () => {
    const first = genesisCheckpoint(getMeadows()[0].env);
    const { speciesId } = first.lineages[0];
    recordDiscovery(speciesId, LOOK, EARTH_EPOCH_MS + (LIFE_GENESIS_S + (first.epoch + 0.5) * EPOCH_SECONDS) * 1000);
    recordDiscovery(7, LOOK, NOW);
    open();
    expect(screen.getAllByText(/Drawing its picture/)).toHaveLength(2);
    act(() => { vi.runOnlyPendingTimers(); });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(screen.getByTestId('discovered-picture').getAttribute('src')).toBe(`data:image/jpeg,${speciesId}`);
    expect(screen.getByTestId('discovered-place').textContent).toMatch(/^Met in a meadow, .* of the village\. It /);
    expect(screen.getByTestId('discovered-7').textContent).toMatch(/No picture, only its colour/);
  });

  it('looks again who still lives when an epoch passes while it is open', () => {
    const { env } = getMeadows()[0];
    let cp = genesisCheckpoint(env);
    const { speciesId } = cp.lineages[0];
    const first = cp.epoch;
    while (cp.lineages.some((l) => l.speciesId === speciesId)) cp = stepCheckpoint(cp, env);
    const during = (epoch: number) => EARTH_EPOCH_MS + (LIFE_GENESIS_S + (epoch + 0.5) * EPOCH_SECONDS) * 1000;
    vi.setSystemTime(during(first));
    recordDiscovery(speciesId, LOOK, during(first));
    open();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByTestId('discovered-place').textContent).toMatch(/It still lives there/);
    vi.setSystemTime(during(cp.epoch));
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByTestId('discovered-place').textContent).not.toMatch(/It still lives there/);
  });

  it('is a tab of the builder bar too', () => {
    render(<MemoryRouter><BrainBuilderBar builder={builder} selfId="me" /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('builder-tab-discovered'));
    expect(screen.getByTestId('discovered-empty')).toBeTruthy();
  });
});
