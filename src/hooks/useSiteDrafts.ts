import { useCallback, useEffect, useRef, useState } from 'react';
import { onSiteWork, registerEditor } from '@/lib/sites/draftChanges';
import { deleteDraft, getDraft, listDrafts, saveDraft, type SiteDraft } from '@/lib/sites/siteDrafts';

const SAVE_DELAY_MS = 400;

export type DraftStatus = '' | 'saving' | 'saved' | 'failed';

/** An account's site drafts, saved on this device as they are edited. Mount it once per account. */
export function useSiteDrafts(owner: string) {
  const [drafts, setDrafts] = useState<SiteDraft[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<DraftStatus>('');
  /** Every draft as it stands now, ahead of the next render. */
  const current = useRef(new Map<string, SiteDraft>());
  /** Edited, not yet handed to storage. */
  const unsaved = useRef(new Map<string, SiteDraft>());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  /** Being deleted here: what storage still says of them is old. */
  const leaving = useRef(new Set<string>());
  /** One write at a time, so an older copy never lands on a newer one. */
  const work = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let live = true;
    // In turn with the changes below, so that none of them is undone by an older list.
    work.current = work.current.then(() => listDrafts(owner)).then(
      (found) => {
        if (!live) return;
        current.current = new Map(found.map((draft) => [draft.id, draft]));
        setDrafts(found);
      },
      (error) => {
        console.warn('[Sites] drafts could not be opened', error);
        if (live) setLoadFailed(true);
      },
    );
    return () => { live = false; };
  }, [owner]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const batch = [...unsaved.current.values()];
    if (!batch.length) return work.current;
    unsaved.current.clear();
    work.current = work.current.then(async () => {
      let failed = false;
      for (const draft of batch) {
        try {
          await saveDraft(owner, draft);
        } catch (error) {
          console.warn('[Sites] draft could not be saved', error);
          // Kept for the next try, unless it was edited since (a newer save may already be on its way) or deleted.
          if (current.current.get(draft.id) === draft) unsaved.current.set(draft.id, draft);
          failed = true;
        }
      }
      if (failed) setStatus('failed');
      else if (!unsaved.current.size) setStatus('saved');
    });
    return work.current;
  }, [owner]);

  // A bot's edit, a version put back or a change from another device, made in storage: show it, unless the
  // author has typed since. What they typed then wins, and the other version stays in the page's history.
  useEffect(() => {
    const stops = [registerEditor(flush), onSiteWork((change) => {
      if (change.kind !== 'draft' || change.owner !== owner) return;
      const { id } = change;
      // After the writes under way, or an older copy would be shown.
      work.current = work.current.then(() => getDraft(owner, id)).then((draft) => {
        if (unsaved.current.has(id) || leaving.current.has(id)) return;
        if (draft) current.current.set(id, draft);
        else current.current.delete(id);
        setDrafts((list) => {
          const known = list ?? [];
          if (!draft) return known.filter((d) => d.id !== id);
          return known.some((d) => d.id === id) ? known.map((d) => (d.id === id ? draft : d)) : [draft, ...known];
        });
      }).catch((error) => console.warn('[Sites] a changed draft could not be read', error));
    })];
    return () => { for (const stop of stops) stop(); };
  }, [flush, owner]);

  // Leaving the page or the tab saves what is still waiting.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  /** Change a draft as it stands now, so a slow publish can't undo what was typed meanwhile. `base` starts one not kept yet. */
  const update = useCallback((base: SiteDraft, change: (draft: SiteDraft) => SiteDraft) => {
    const draft = change(current.current.get(base.id) ?? base);
    current.current.set(draft.id, draft);
    setDrafts((list) => {
      const known = list ?? [];
      return known.some((d) => d.id === draft.id) ? known.map((d) => (d.id === draft.id ? draft : d)) : [draft, ...known];
    });
    unsaved.current.set(draft.id, draft);
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  const remove = useCallback((id: string) => {
    current.current.delete(id);
    unsaved.current.delete(id);
    leaving.current.add(id);
    setDrafts((list) => (list ?? []).filter((d) => d.id !== id));
    work.current = work.current.then(() => deleteDraft(owner, id)).catch((error) => {
      console.warn('[Sites] draft could not be deleted', error);
      setStatus('failed');
    }).then(() => { leaving.current.delete(id); });
  }, [owner]);

  return { drafts, loadFailed, status, update, remove };
}
