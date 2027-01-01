import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startBackgroundSharing } from '@/lib/p2p/backgroundSharing';
import { BackgroundSharingCard } from '../BackgroundSharingCard';

let said: Record<string, unknown>;
beforeEach(() => {
  said = { on: false, speed: 1, data: 50, out: false, node: true };
  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm.localhost' });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') said = { ...said, ...JSON.parse(String(init.body)) };
    return Response.json(said);
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('is there only in Swarm Browser, off at first, and shows the limits once on', async () => {
  const { container } = render(<BackgroundSharingCard />);
  expect(container).toBeEmptyDOMElement();
  await startBackgroundSharing();
  const toggle = await screen.findByRole('switch');
  expect(toggle).not.toBeChecked();
  expect(screen.queryByText('Upload speed, at most')).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
  expect(said.on).toBe(true);
  expect(screen.getByText('1 MB a second')).toBeInTheDocument();
  expect(screen.getByText('50 GB')).toBeInTheDocument();
});
