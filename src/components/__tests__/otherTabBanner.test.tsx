import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mesh = vi.hoisted(() => ({ elsewhere: false, tell: () => {}, useThisTab: vi.fn(async () => {}) }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({
  onTabChange: (changed: () => void) => { mesh.tell = changed; return () => {}; },
  isInAnotherTab: () => mesh.elsewhere,
  useThisTab: mesh.useThisTab,
}) }));

import { OtherTabBanner } from '../OtherTabBanner';

afterEach(cleanup);

it('says Swarm is open in another tab, and only then, with a way to use this one', async () => {
  render(<OtherTabBanner />);
  expect(screen.queryByRole('status')).toBeNull();
  act(() => { mesh.elsewhere = true; mesh.tell(); });
  expect(screen.getByRole('status')).toHaveTextContent('already open in another tab');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use this tab' })); });
  expect(mesh.useThisTab).toHaveBeenCalledTimes(1);
  act(() => { mesh.elsewhere = false; mesh.tell(); });
  expect(screen.queryByRole('status')).toBeNull();
});
