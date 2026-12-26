import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Note } from '@/lib/apps/notepad';
import { ACCOUNT_RECORDS_EVENT } from '@/lib/account/recordEvents';
import { NotePadDialog } from '../NotePadDialog';

/** A store whose writes land, and whose lists arrive, only when let. */
const store = vi.hoisted(() => ({ notes: new Map<string, Note>(), writes: [] as string[], land: null as null | (() => void), slow: false, arrive: null as null | (() => void), slowList: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/apps/notepad', () => ({
  GUEST_NOTES: 'guest',
  listNotes: async () => {
    const notes = [...store.notes.values()];
    if (store.slowList) await new Promise<void>((go) => { store.arrive = go; });
    return { notes, unreadable: 0 };
  },
  deleteNote: async (_account: string, id: string) => { store.notes.delete(id); },
  saveNote: async (_account: string, note: Note) => {
    if (store.slow) await new Promise<void>((go) => { store.land = go; });
    store.writes.push(note.text);
    store.notes.set(note.id, note);
  },
}));
beforeEach(() => {
  Object.assign(store, { writes: [], land: null, slow: false, arrive: null, slowList: false });
  store.notes = new Map([['a', { id: 'a', text: 'old', updatedAt: 1 }]]);
});
afterEach(cleanup);

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' });
const mirrored = () => act(async () => { window.dispatchEvent(new CustomEvent(ACCOUNT_RECORDS_EVENT)); });

it('keeps what was typed when another device writes before the save has landed', async () => {
  render(<NotePadDialog open onOpenChange={() => undefined} />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: 'new' } });
  store.slow = true;
  await waitFor(() => expect(store.land).toBeTruthy());
  store.notes.set('b', { id: 'b', text: 'from the phone', updatedAt: 2 });
  await mirrored();
  expect(box().value).toBe('new');
  store.slow = false;
  await act(async () => { store.land!(); });
  expect(box().value).toBe('new');
  await screen.findByRole('button', { name: 'from the phone' });
  fireEvent.change(box(), { target: { value: 'new!' } });
  await waitFor(() => expect(store.notes.get('a')?.text).toBe('new!'));
  expect(store.writes).toEqual(['new', 'new!']);
});

it('does not show a list read before the save landed', async () => {
  render(<NotePadDialog open onOpenChange={() => undefined} />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: 'new' } });
  store.slowList = true;
  await mirrored();
  // Long enough for the save of what was typed, were it not in turn.
  await act(async () => { await new Promise((go) => setTimeout(go, 400)); });
  await act(async () => { store.arrive!(); });
  expect(box().value).toBe('new');
  await waitFor(() => expect(store.notes.get('a')?.text).toBe('new'));
});
