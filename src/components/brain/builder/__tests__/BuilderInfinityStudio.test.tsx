import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/brain/builder/ToolPurchaseCard', () => ({ ToolPurchaseCard: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => <div data-testid="canvas" /> }));

import { BuilderInventory } from '@/components/brain/builder/BuilderInventory';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';

const builder = { selectPrefab: vi.fn(), selectedPrefabId: null } as unknown as UseBrainBuilder;
afterEach(cleanup);

describe("Infinity's studio in the builder panel", () => {
  it('opens from the Lab section and goes back, also with Escape', () => {
    const onClose = vi.fn();
    render(<BuilderInventory open builder={builder} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('inventory-section-lab'));
    fireEvent.click(screen.getByTestId('inventory-lab-infinity'));
    expect(screen.getByTestId('infinity-studio')).toBeTruthy();
    expect(screen.queryByTestId('canvas')).toBeNull();
    fireEvent.click(screen.getByTestId('infinity-back'));
    fireEvent.click(screen.getByTestId('inventory-lab-infinity'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('infinity-studio')).toBeNull();
    expect(screen.getByTestId('inventory-lab-create')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is not offered in a project, whose pictures it never touches", () => {
    render(<BuilderInventory open builder={builder} onClose={() => {}} projectId="p1" />);
    fireEvent.click(screen.getByTestId('inventory-section-lab'));
    expect(screen.queryByTestId('inventory-lab-infinity')).toBeNull();
  });
});
