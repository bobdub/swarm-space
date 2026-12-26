import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { ACCOUNT_RECORDS_EVENT } from '@/lib/account/recordEvents';
import { GUEST_NOTES, deleteNote, listNotes, saveNote, type Note } from '@/lib/apps/notepad';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { cn } from '@/lib/utils';

const SAVE_DELAY_MS = 300;

const newNote = (): Note => ({ id: crypto.randomUUID(), text: '', updatedAt: Date.now() });
const noteTitle = (note: Note) => note.text.trim().split('\n')[0].slice(0, 60) || 'New note';

interface NotePadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Private notes: encrypted, on the member's own devices only. */
export function NotePadDialog({ open, onOpenChange }: NotePadDialogProps) {
  const { user } = useAuth();
  const member = canUseMemberFeatures(user);
  const account = member && user ? user.id : GUEST_NOTES;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>NotePad</DialogTitle>
          <DialogDescription className="flex items-start gap-2 text-left">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            {member
              ? 'Encrypted and kept only on your own devices. Never shared.'
              : 'Encrypted and kept only on this device. Anyone using this browser without an account can open these notes.'}
          </DialogDescription>
        </DialogHeader>
        <Notes key={account} account={account} />
      </DialogContent>
    </Dialog>
  );
}

function Notes({ account }: { account: string }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [unreadable, setUnreadable] = useState(0);
  const [status, setStatus] = useState<'' | 'saving' | 'saved' | 'failed'>('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Typed, and not yet in storage. */
  const unsaved = useRef(new Map<string, Note>());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  /** One write or look at a time, so an older text never lands on a newer one, nor is shown over it. */
  const work = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let live = true;
    listNotes(account).then((found) => {
      if (!live) return;
      const list = found.notes.length ? found.notes : [newNote()];
      setNotes(list);
      setSelectedId(list[0].id);
      setUnreadable(found.unreadable);
    }, (error) => {
      console.warn('[NotePad] could not open', error);
      if (live) setLoadFailed(true);
    });
    return () => { live = false; };
  }, [account]);

  // Written or deleted on another of this member's devices.
  useEffect(() => {
    let live = true;
    const reload = () => {
      work.current = work.current.then(() => listNotes(account)).then((found) => {
        if (!live) return;
        const typed = new Set(unsaved.current.keys());
        setNotes((shown) => {
          const kept = new Map(found.notes.map((n) => [n.id, n]));
          // What is being typed here stays, and so does a blank note just opened.
          for (const n of shown ?? []) if (typed.has(n.id) || (!kept.has(n.id) && !n.text.trim())) kept.set(n.id, n);
          const list = [...kept.values()].sort((a, b) => b.updatedAt - a.updatedAt);
          return list.length ? list : [newNote()];
        });
      }, () => undefined);
    };
    window.addEventListener(ACCOUNT_RECORDS_EVENT, reload);
    return () => { live = false; window.removeEventListener(ACCOUNT_RECORDS_EVENT, reload); };
  }, [account]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const batch = [...unsaved.current.values()];
    if (!batch.length) return;
    work.current = work.current.then(async () => {
      let failed = false;
      for (const note of batch) {
        // Deleted, written already, or typed on: then the newer text has a turn of its own.
        if (unsaved.current.get(note.id) !== note) continue;
        try {
          await saveNote(account, note);
          if (unsaved.current.get(note.id) === note) unsaved.current.delete(note.id);
        } catch (error) {
          console.warn('[NotePad] could not save', error);
          // It stays in `unsaved` for the next try.
          failed = true;
        }
      }
      if (failed) setStatus('failed');
      else if (!unsaved.current.size) setStatus('saved');
    });
  }, [account]);

  // Closing the notepad, or leaving the tab, saves what is still waiting.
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

  if (loadFailed) return <p role="alert" className="text-sm text-destructive">Notes can't be opened in this browser. Private windows often block saving.</p>;
  if (!notes) return <p role="status" className="text-sm text-foreground/60">Opening your notes…</p>;

  const selected = notes.find((n) => n.id === selectedId) ?? notes[0];

  const select = (id: string) => { setSelectedId(id); setConfirming(false); };

  const edit = (text: string) => {
    const next = { ...selected, text, updatedAt: Date.now() };
    setNotes((list) => (list ?? []).map((n) => (n.id === next.id ? next : n)));
    unsaved.current.set(next.id, next);
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  };

  const add = () => {
    // An empty note is already waiting: use it.
    const blank = notes.find((n) => !n.text.trim());
    if (blank) { select(blank.id); return; }
    const note = newNote();
    setNotes([note, ...notes]);
    select(note.id);
  };

  const remove = () => {
    const { id } = selected;
    unsaved.current.delete(id);
    work.current = work.current.then(() => deleteNote(account, id)).then(() => {
      setStatus('');
      setNotes((list) => {
        const rest = (list ?? []).filter((n) => n.id !== id);
        return rest.length ? rest : [newNote()];
      });
    }, (error) => {
      console.warn('[NotePad] could not delete', error);
      setStatus('failed');
    });
    setConfirming(false);
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-start gap-2">
        <ul aria-label="Your notes" className="flex max-h-24 min-w-0 flex-1 flex-wrap gap-2 overflow-y-auto">
          {notes.map((note) => (
            <li key={note.id} className="min-w-0 max-w-full">
              <button
                type="button"
                aria-pressed={note.id === selected.id}
                onClick={() => select(note.id)}
                className={cn(
                  'max-w-[12rem] truncate rounded-md border px-3 py-1.5 text-sm',
                  note.id === selected.id ? 'border-primary/50 bg-primary/15 text-foreground' : 'border-border text-foreground/70 hover:text-foreground',
                )}
              >
                {noteTitle(note)}
              </button>
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1" onClick={add}>
          <Plus className="h-4 w-4" /> New
        </Button>
      </div>

      <Textarea
        key={selected.id}
        aria-label="Note"
        autoFocus
        placeholder="Jot something down"
        className="min-h-[14rem] resize-y"
        value={selected.text}
        onChange={(e) => edit(e.target.value)}
      />

      {unreadable > 0 && (
        <p className="text-sm text-foreground/60">
          {unreadable === 1 ? "1 note couldn't be read." : `${unreadable} notes couldn't be read.`}
        </p>
      )}

      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <p role="status" className={cn('text-sm', status === 'failed' ? 'text-destructive' : 'text-foreground/60')}>
          {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved on this device' : status === 'failed' ? "Couldn't save the last change on this device" : ''}
        </p>
        {confirming ? (
          <div className="flex items-center gap-2">
            <span className="text-sm">Delete this note?</span>
            <Button type="button" size="sm" variant="destructive" onClick={remove}>Delete</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>Keep</Button>
          </div>
        ) : (
          <Button type="button" size="sm" variant="ghost" className="gap-1" disabled={!selected.text} onClick={() => setConfirming(true)}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        )}
      </div>
    </div>
  );
}

export default NotePadDialog;
