import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(async () => ({ id: 'u1' })) }));
vi.mock('@/lib/projects', () => ({
  getUserProjects: vi.fn(async () => [{ id: 'proj-a', name: 'Alpha' }]),
}));

import { DropPortalModal } from '@/components/brain/DropPortalModal';

describe('DropPortalModal', () => {
  it('lists placed portals with a remove button, even for projects not in the list', async () => {
    const onDelete = vi.fn();
    render(
      <DropPortalModal
        open
        onClose={() => {}}
        onConfirm={() => {}}
        placedPortals={[
          { id: 'portal-1', projectId: 'proj-a', projectName: 'Alpha' },
          { id: 'portal-2', projectId: 'gone', projectName: 'Old Project' },
        ]}
        onDeletePortal={onDelete}
      />,
    );
    await waitFor(() => expect(screen.getByText('placed · tap to move')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove portal to Old Project' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(onDelete).toHaveBeenCalledWith('portal-2');
  });

  it('hides the placed section when nothing is placed', async () => {
    render(<DropPortalModal open onClose={() => {}} onConfirm={() => {}} onDeletePortal={() => {}} />);
    await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument());
    expect(screen.queryByText('Your placed portals')).not.toBeInTheDocument();
  });
});
