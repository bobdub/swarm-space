import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { GUEST_DRAFTS, adoptGuestDraft, closeSiteDrafts, deleteDraft, listDrafts, saveDraft, type SiteDraft } from '@/lib/sites/siteDrafts';

const draft = (id: string, updatedAt: number): SiteDraft => ({
  id, name: id, content: { title: id, html: '<p>x</p>', css: '', js: '' }, updatedAt, changed: true,
});

afterEach(async () => {
  closeSiteDrafts();
  await new Promise((resolve) => { indexedDB.deleteDatabase('swarm-site-drafts').onsuccess = resolve; });
});

it('keeps each account to its own drafts, last edited first', async () => {
  await saveDraft('ann', draft('a', 1));
  await saveDraft('ann', draft('b', 2));
  await saveDraft('bob', draft('c', 3));
  closeSiteDrafts();
  expect(await listDrafts('ann')).toEqual([draft('b', 2), draft('a', 1)]);
  await deleteDraft('ann', 'c');
  expect(await listDrafts('bob')).toEqual([draft('c', 3)]);
});

it('hands over only the guest draft that was asked for', async () => {
  await saveDraft(GUEST_DRAFTS, draft('mine', 1));
  await saveDraft(GUEST_DRAFTS, draft('other', 2));
  await adoptGuestDraft('ann', 'mine');
  await adoptGuestDraft('ann', 'missing');
  expect(await listDrafts('ann')).toEqual([draft('mine', 1)]);
  expect(await listDrafts(GUEST_DRAFTS)).toEqual([draft('other', 2)]);
});
