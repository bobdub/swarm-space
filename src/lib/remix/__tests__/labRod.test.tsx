import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/components/remix/VectorCanvas', () => ({
  VectorCanvas: ({ onStrokeCommit, onStrokesChange }: { onStrokeCommit: (px: number) => boolean; onStrokesChange: (s: unknown[]) => void }) => (
    <button type="button" onClick={() => {
      onStrokeCommit(1200);
      onStrokesChange([{ material: 'gold', color: '#eab308', mixes: [], points: [{ x: 0, y: 0, pressure: 1 }, { x: 300, y: 200, pressure: 1 }] }]);
    }}>stroke</button>
  ),
}));
vi.mock('@/components/remix/ProjectPicker', () => ({ ProjectPicker: () => null }));

import { getArtState, setArtOn, setLearnAll } from '@/lib/brain/art/artStudio';
import { LabTab } from '@/components/remix/LabTab';
import { _resetForgedToolsForTest, listForgedTools } from '@/lib/brain/toolMintStore';
import { _resetHarvestedForTest, getHarvested, recordHarvestMany } from '@/lib/remix/harvestedInventory';
import { _resetPlayModeForTest } from '@/lib/world/playMode';

beforeEach(() => {
  _resetPlayModeForTest({ online: true });
  _resetHarvestedForTest();
  _resetForgedToolsForTest();
  recordHarvestMany([{ symbol: 'good:gold', count: 20 }]);
  localStorage.setItem('me', JSON.stringify({ id: 'ann', username: 'ann' }));
  setArtOn(true);
  setLearnAll(true);
});
afterEach(cleanup);

describe('drawing a rod in the Lab', () => {
  it('shows what the materials do, then makes a rod that keeps them', async () => {
    render(<MemoryRouter><LabTab embedded /></MemoryRouter>);
    expect(screen.queryByTestId('lab-rod-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('lab-tool-action-fish'));
    expect(screen.getByTestId('lab-tool-action-fish').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Mint size' }).textContent).toBe('Fishing rod');
    expect(screen.getByTestId('lab-material-role-gold').textContent).toBe('Fish 6 · Shark 10');
    // One button makes it; the other purposes keep theirs.
    expect(screen.queryByTestId('lab-forge-tool')).toBeNull();

    fireEvent.click(screen.getByTestId('lab-material-gold'));
    fireEvent.click(screen.getByText('stroke'));
    expect(screen.getByTestId('lab-rod-shark').textContent).toBe('10/10');
    fireEvent.click(screen.getByTestId('lab-mint'));
    await waitFor(() => expect(listForgedTools()).toHaveLength(1));
    expect(listForgedTools()[0].tool).toMatchObject({ actionKind: 'fish', label: 'Gold Rod', rod: { gold: 12 } });
    expect(getHarvested('good:gold')).toBe(8);
    expect(getArtState().memory.humans).toBe(1);

    fireEvent.click(screen.getByTestId('lab-tool-action-mine'));
    expect(screen.queryByTestId('lab-rod-panel')).toBeNull();
    expect(screen.getByTestId('lab-forge-tool')).toBeTruthy();
  });
});
