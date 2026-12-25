import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Note } from '@/lib/apps/notepad';
import { NotePadDialog } from '../NotePadDialog';

const store = vi.hoisted(() => ({ full: false, saved: new Map<string, string>() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/apps/notepad', () => ({
  GUEST_NOTES: 'guest',
  listNotes: async () => ({ notes: [{ id: 'a', text: 'one', updatedAt: 2 }, { id: 'b', text: 'two', updatedAt: 1 }], unreadable: 0 }),
  deleteNote: async () => undefined,
  saveNote: async (_account: string, note: Note) => {
    if (store.full) throw new Error('quota');
    store.saved.set(note.id, note.text);
  },
}));
afterEach(cleanup);

it('keeps every edited note for the next try when saving fails', async () => {
  store.full = true;
  const { unmount } = render(<NotePadDialog open onOpenChange={() => undefined} />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: 'one more' } });
  fireEvent.click(screen.getByRole('button', { name: 'two' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'two more' } });
  await screen.findByText(/Couldn't save/);
  store.full = false;
  unmount();
  await waitFor(() => expect([...store.saved.values()].sort()).toEqual(['one more', 'two more']));
});
