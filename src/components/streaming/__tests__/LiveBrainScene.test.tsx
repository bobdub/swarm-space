import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { StreamRoom } from '@/types/streaming';
import { LivePostPreview } from '../LivePostPreview';

const loaded = vi.hoisted(() => ({ scene: false }));
vi.mock('@/components/brain/BrainUniverseScene', () => {
  loaded.scene = true;
  return { default: () => <p>the world</p> };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ getPeerId: () => null }) }));

const room = { id: 'room-1', title: 'Evening call', state: 'live', participants: [] } as unknown as StreamRoom;

it('a live post fetches the 3D world only when Brain is chosen, then keeps it', async () => {
  render(<LivePostPreview room={room} onPopOut={() => {}} />);
  await new Promise((r) => setTimeout(r, 50));
  expect(loaded.scene).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Brain' }));
  expect(screen.getByText('Loading the Brain…')).toBeInTheDocument();
  expect(await screen.findByText('the world')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Live' }));
  expect(screen.getByText('the world')).toBeInTheDocument();
});
