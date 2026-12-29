import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActiveHotBoxShares } from '@/components/hotbox/ActiveHotBoxShares';
import { BotTasks } from '@/components/hotbox/BotTasks';
import { ShareTasks } from '@/components/hotbox/ShareTasks';
import { createShare, endShare, listShares, type HotBoxShare } from '@/lib/hotbox/hotboxStore';
import { deleteDraft, saveDraft } from '@/lib/sites/siteDrafts';

const session = vi.hoisted(() => ({ user: { id: '0123456789abcdef' } }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: session.user, isLoading: false }) }));
vi.mock('@/lib/p2p/nodeIdentity', () => ({ loadOrCreateNodeId: () => 'peer-owner' }));

const PAGE = '11111111-1111-4111-8111-111111111111';
let share: HotBoxShare;
const held = async () => (await listShares())[0];

beforeEach(async () => {
  await saveDraft(session.user.id, { id: PAGE, name: 'cats', content: { title: 'Cats', html: '<p>mine</p>', css: '', js: '' }, updatedAt: 1, changed: false });
  share = await createShare(PAGE, 60_000);
});
afterEach(async () => {
  cleanup();
  await endShare(share.id);
  await deleteDraft(session.user.id, PAGE);
});

it('lets the owner write tasks for the bot, shows which are done, and takes one away', async () => {
  const view = render(<ShareTasks share={share} name="Claude" />);
  const box = screen.getByRole('textbox', { name: 'Tasks and ideas for Claude' });
  const send = screen.getByRole('button', { name: 'Send to Claude' });
  expect(send).toBeDisabled();
  fireEvent.change(box, { target: { value: 'Add a gallery' } });
  fireEvent.click(send);
  await waitFor(() => expect(box).toHaveValue(''));
  expect((await held()).tasks).toMatchObject([{ text: 'Add a gallery' }]);

  const [task] = (await held()).tasks!;
  view.rerender(<ShareTasks share={{ ...share, tasks: [{ ...task, doneAt: 5, doneNote: 'Six photos' }] }} name="Claude" />);
  expect(screen.getByText(/Claude says it's done: Six photos/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove task: Add a gallery' }));
  await waitFor(async () => expect((await held()).tasks).toEqual([]));
});

it('offers the task box only once a bot holds the page', async () => {
  render(<ActiveHotBoxShares heading="Who can edit this page" draftId={PAGE} />);
  await screen.findByText('Waiting for a bot');
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('shows the bot its tasks and lets it mark one done', async () => {
  const done = vi.fn(async () => ({ ok: false as const, message: 'The share is over.' }));
  render(<BotTasks tasks={[{ id: 'a', text: 'Add a gallery', done: false }, { id: 'b', text: 'Old one', done: true }]} online onDone={done} />);
  expect(screen.getAllByRole('button', { name: 'Mark done' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The share is over.');
  expect(done).toHaveBeenCalledWith('a');
});
