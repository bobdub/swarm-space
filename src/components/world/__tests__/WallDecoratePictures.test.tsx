import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const hangPicture = vi.fn(async (..._args: unknown[]) => ({}));
const picture = { w: 1000, h: 600, bg: '#f3ead6', strokes: [] };
const mint = (id: string, label: string, projectId?: string, pic?: unknown) =>
  ({ id, projectId, prefab: { id, label, width: 1, height: 1, depth: 1, color: '#8B5A2B', picture: pic } });
vi.mock('@/components/PostComposer', () => ({ PostComposer: () => null }));
vi.mock('@/lib/world/wallDecorations', () => ({ hangPicture: (...a: unknown[]) => hangPicture(...a), decorateWall: vi.fn(), decorateBuildingWall: vi.fn() }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({
  subscribeMintedPrefabs: (fn: (r: unknown[]) => void) => {
    fn([mint('mint:a', 'Sunrise', undefined, picture), mint('mint:b', 'Block'), mint('mint:c', 'Elsewhere', 'p1', picture)]);
    return () => {};
  },
}));
import { WallDecorateComposer } from '../WallDecorateComposer';

it("offers this Brain's Lab pictures and hangs the one picked, without a post", async () => {
  const onClose = vi.fn();
  render(<WallDecorateComposer placementId="house" slot="back" onClose={onClose} />);
  expect(screen.queryByText('Block')).toBeNull();
  expect(screen.queryByText('Elsewhere')).toBeNull();
  fireEvent.click(screen.getByTitle('Hang Sunrise'));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(hangPicture).toHaveBeenCalledWith('house', 'back', picture);
});
