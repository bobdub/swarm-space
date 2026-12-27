import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MemoryRouter } from 'react-router-dom';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { remarkAppLinks } from '@/lib/routing/remarkAppLinks';
import { InviteLinkToggle } from '../InviteLinkChoice';
import { SwarmLink } from '../SwarmLink';

const WEB = 'https://swarm-space.lovable.app/meetings/tea/peer-a';
const app = globalThis as { swarmNearbyPort?: number };
const writeText = vi.fn(async () => undefined);

beforeEach(() => {
  writeText.mockClear();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
});
afterEach(() => { cleanup(); delete app.swarmNearbyPort; vi.unstubAllGlobals(); });

it('copies the web link at once on the website', async () => {
  render(<CopyLinkButton url={WEB} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(WEB));
});

it.each([[/^swarm:/, 'swarm://home/meetings/tea/peer-a'], [/^https:/, WEB]])('asks in Swarm Browser: %s', async (name, link) => {
  app.swarmNearbyPort = 41234;
  render(<CopyLinkButton url={WEB} />);
  fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' });
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(link));
});

it('offers both kinds above a box, only in Swarm Browser', () => {
  const onChange = vi.fn();
  const { rerender } = render(<InviteLinkToggle app onChange={onChange} />);
  expect(screen.queryByRole('group')).toBeNull();
  app.swarmNearbyPort = 41234;
  rerender(<InviteLinkToggle app onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'https://' }));
  expect(onChange).toHaveBeenCalledWith(false);
});

it('makes a swarm:// link in chat a link within the app, but not in code', () => {
  render(
    <MemoryRouter>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkAppLinks]} components={{ a: SwarmLink }}>
        {'**Join** swarm://home/brain/join#peer-a_b. Not `swarm://home/wallet` or swarm://homestead'}
      </ReactMarkdown>
    </MemoryRouter>,
  );
  const link = screen.getByRole('link');
  expect(link.textContent).toBe('swarm://home/brain/join#peer-a_b');
  expect(link.getAttribute('href')).toBe('/brain/join#peer-a_b');
});
