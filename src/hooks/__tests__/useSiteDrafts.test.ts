import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSiteDrafts } from '@/hooks/useSiteDrafts';
import { settleEditors, tellSiteWork } from '@/lib/sites/draftChanges';
import type { SiteDraft } from '@/lib/sites/siteDrafts';

const store = vi.hoisted(() => ({ saved: new Map<string, string>(), save: vi.fn(), held: undefined as unknown }));
vi.mock('@/lib/sites/siteDrafts', () => ({
  listDrafts: async () => [],
  getDraft: async () => store.held,
  saveDraft: store.save,
  deleteDraft: async (_owner: string, id: string) => { store.saved.delete(id); },
}));

const keep = async (_owner: string, draft: SiteDraft) => { store.saved.set(draft.id, draft.name); };
const base: SiteDraft = { id: 'd', name: '', content: { title: '', html: '', css: '', js: '' }, updatedAt: 0, changed: true };
const flush = () => act(async () => { window.dispatchEvent(new Event('pagehide')); });

beforeEach(() => {
  store.saved.clear();
  store.save.mockReset().mockImplementation(keep);
});

async function open() {
  const hook = renderHook(() => useSiteDrafts('ann'));
  await waitFor(() => expect(hook.result.current.drafts).toEqual([]));
  return { ...hook, name: (name: string) => act(() => hook.result.current.update(base, (d) => ({ ...d, name }))) };
}

/** Make the next save wait, and return what makes it fail. */
function slowFailingSave(): () => Promise<void> {
  let fail: () => void = () => undefined;
  store.save.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('quota')); }));
  return () => act(async () => fail());
}

it('never puts an older copy over a newer one when a slow save fails', async () => {
  const fail = slowFailingSave();
  const { name, unmount } = await open();
  name('old');
  await flush();
  name('new');
  await flush();
  await fail();
  await waitFor(() => expect(store.saved.get('d')).toBe('new'));
  unmount();
  await flush();
  expect(store.saved.get('d')).toBe('new');
});

it('tries a failed save again when leaving', async () => {
  const fail = slowFailingSave();
  const { name, unmount } = await open();
  name('only');
  await flush();
  await fail();
  expect(store.saved.has('d')).toBe(false);
  unmount();
  await waitFor(() => expect(store.saved.get('d')).toBe('only'));
});

it('does not bring back a deleted draft whose save failed', async () => {
  const fail = slowFailingSave();
  const { name, result, unmount } = await open();
  name('gone');
  await flush();
  act(() => result.current.remove('d'));
  await fail();
  unmount();
  await flush();
  expect(store.saved.has('d')).toBe(false);
});

it('shows a change made outside the editor, but never over what was typed since', async () => {
  const { name, result } = await open();
  name('typed');
  await act(() => settleEditors());
  expect(store.saved.get('d')).toBe('typed');

  store.held = { ...base, name: 'from the bot' };
  const told = () => act(async () => tellSiteWork({ kind: 'draft', owner: 'ann', id: 'd' }));
  await told();
  await waitFor(() => expect(result.current.drafts![0].name).toBe('from the bot'));
  name('typed again');
  await told();
  expect(result.current.drafts![0].name).toBe('typed again');
});

it('shows a draft that came from another device, and lets go of one deleted there unless it was typed in', async () => {
  const { name, result } = await open();
  const told = () => act(async () => tellSiteWork({ kind: 'draft', owner: 'ann', id: 'd' }));
  store.held = { ...base, name: 'from the phone' };
  await told();
  await waitFor(() => expect(result.current.drafts!.map((d) => d.name)).toEqual(['from the phone']));
  store.held = undefined;
  name('typed');
  await told();
  expect(result.current.drafts!.map((d) => d.name)).toEqual(['typed']);
  await act(() => settleEditors());
  await told();
  await waitFor(() => expect(result.current.drafts).toEqual([]));
});

it('does not show a draft again that is being deleted here', async () => {
  const { name, result } = await open();
  name('gone');
  await act(() => settleEditors());
  store.held = { ...base, name: 'old copy' };
  await act(async () => {
    tellSiteWork({ kind: 'draft', owner: 'ann', id: 'd' });
    result.current.remove('d');
  });
  expect(result.current.drafts).toEqual([]);
});
