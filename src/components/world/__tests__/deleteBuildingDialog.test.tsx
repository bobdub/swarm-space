import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { deleteBuilding, putBackBuilding, toast } = vi.hoisted(() => ({
  deleteBuilding: vi.fn(), putBackBuilding: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/world/deletedBuildings', () => ({ canPutBack: () => true, deleteBuilding, putBackBuilding }));

import { DeleteBuildingDialog } from '../DeleteBuildingDialog';
import type { PlacementRecord } from '@/lib/world/worldPlacementsStore';

const record = { placementId: 'h', prefabId: 'structure_user_house' } as PlacementRecord;

describe('deleting a building', () => {
  const onDeleted = vi.fn(), onClose = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    deleteBuilding.mockResolvedValue({ record, deletedAt: 1 });
    putBackBuilding.mockResolvedValue({ ok: true });
    render(<DeleteBuildingDialog record={record} onDeleted={onDeleted} onClose={onClose} />);
  });

  it('deletes nothing until it is confirmed', () => {
    expect(document.activeElement?.textContent).toBe('Keep it');
    fireEvent.click(screen.getByText('Keep it'));
    expect(onClose).toHaveBeenCalled();
    expect(deleteBuilding).not.toHaveBeenCalled();
  });

  it('offers Undo after deleting', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(deleteBuilding).toHaveBeenCalledWith('h');
    expect(onDeleted).toHaveBeenCalledWith(record);
    toast.mock.calls[0][1].action.onClick();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(putBackBuilding).toHaveBeenCalledWith({ record, deletedAt: 1 });
  });
});
