import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PublishingDeskDialog } from '../PublishingDeskDialog';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (answer: Response) => {
  const opened = vi.fn();
  const change = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => answer));
  vi.stubGlobal('open', opened);
  render(<MemoryRouter><PublishingDeskDialog open onOpenChange={change} /></MemoryRouter>);
  return { opened, change };
};

it('opens the Desk in Swarm Browser', async () => {
  const address = `${window.location.origin}/?open=publishing-desk`;
  const { opened, change } = show(Response.json({ open: address }));
  await waitFor(() => expect(change).toHaveBeenCalledWith(false));
  expect(opened).toHaveBeenCalledWith(address);
});

it('says where the Desk is on the website and in an older app, and opens nothing', async () => {
  for (const answer of [new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }), Response.json({ url: null }, { status: 404 }), Response.json({ open: 'https://elsewhere.example/' })]) {
    const { opened } = show(answer);
    expect((await screen.findByRole('link', { name: 'Get Swarm Browser' })).getAttribute('href')).toBe('/download');
    expect(opened).not.toHaveBeenCalled();
    cleanup();
  }
});
