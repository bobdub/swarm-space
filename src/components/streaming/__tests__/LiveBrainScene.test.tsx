import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { BrainVariant } from '@/lib/brain/variants';
import { LiveBrainScene } from '../LiveBrainScene';

const loaded = vi.hoisted(() => ({ scene: false }));
vi.mock('@/components/brain/BrainUniverseScene', () => {
  loaded.scene = true;
  return { default: ({ variant }: { variant: BrainVariant }) => <p>world of {variant.id}</p> };
});

it('fetches the 3D world only when the Brain view opens, and says so meanwhile', async () => {
  expect(loaded.scene).toBe(false);
  render(<LiveBrainScene variant={{ id: 'room-1' } as unknown as BrainVariant} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading the Brain');
  expect(await screen.findByText('world of room-1')).toBeInTheDocument();
});
