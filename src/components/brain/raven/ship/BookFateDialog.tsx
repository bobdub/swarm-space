import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Download, ImagePlus, X } from 'lucide-react';
import { BOOK_FATE_INSCRIPTION, MAX_CAPTION, MAX_MEMENTOS, STARTER_MEMENTOS, prepareMemento, type BookFate } from '@/lib/raven/ship/bookFate';
import { getWorldClock, worldDateLabel } from '@/lib/time/worldClock';

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#a37a42] px-3 py-2 text-sm text-[#fae9c7] hover:bg-[#674322] disabled:opacity-40';

export function BookFateDialog({ album, close }: { album: BookFate; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { photos, ready, error } = useSyncExternalStore(album.subscribe, album.get);
  const [page, setPage] = useState(0);
  const [photo, setPhoto] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [remove, setRemove] = useState<string | null>(null);
  const items = [...STARTER_MEMENTOS.map((m) => ({ ...m, date: 'Crew keepsake', starter: true })),
    ...photos.map((m) => ({ ...m, starter: false }))];
  const active = page > 0 ? items[Math.min(page, items.length) - 1] : undefined;
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => { if (el.open) el.close(); };
  }, []);
  const choose = async (file: File) => {
    setBusy(true); setNotice(''); setPhoto(null);
    try { setPhoto(await prepareMemento(file)); }
    catch (e) { setNotice(e instanceof Error ? e.message : 'This photo could not be prepared.'); }
    finally { setBusy(false); }
  };
  const keep = async () => {
    if (!photo) return;
    setBusy(true); setNotice('');
    try {
      await album.add(photo, caption, new Date().toISOString().slice(0, 10));
      setPhoto(null); setCaption(''); setPage(STARTER_MEMENTOS.length + album.get().photos.length);
    } catch (e) { setNotice(e instanceof Error ? e.message : 'The photo could not be saved.'); }
    finally { setBusy(false); }
  };
  const erase = async (id: string) => {
    setBusy(true); setNotice('');
    try { await album.remove(id); setPage((n) => Math.max(0, n - 1)); setRemove(null); }
    catch (e) { setNotice(e instanceof Error ? e.message : 'The photo could not be removed.'); }
    finally { setBusy(false); }
  };
  const clock = getWorldClock();
  return (
    <dialog ref={dialog} data-no-look="true" aria-label="Book.Fate photo album" onCancel={(e) => { e.preventDefault(); close(); }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(96vw,55rem)] overflow-y-auto rounded-xl border-2 border-[#a37a42] bg-[#2d1e16] p-0 text-[#fae9c7] shadow-2xl backdrop:bg-black/75">
      <header className="flex items-center justify-between gap-3 border-b border-[#a37a42]/60 px-4 py-3">
        <div className="flex items-center gap-3"><BookOpen className="h-7 w-7 text-[#eab85d]" /><div><h1 className="text-lg font-bold tracking-widest">Book.Fate</h1><p className="text-xs text-[#e0bb82]">Dan · SatoriD, the fictional Bee Shaman aboard The Raven</p></div></div>
        <button type="button" onClick={close} className={button} aria-label="Close Book.Fate"><X className="h-5 w-5" /></button>
      </header>
      <div className="grid gap-3 p-4 md:grid-cols-2">
        <section className="flex min-h-60 flex-col justify-between rounded border border-[#ad8250] bg-[#eeddb7] p-5 text-[#442819] shadow-inner">
          <div><p className="text-xs uppercase tracking-[0.18em]">The Raven · Mementos</p><h2 className="mt-3 font-serif text-3xl">Book.Fate</h2><pre className="mt-6 whitespace-pre-wrap break-words font-mono text-sm leading-relaxed">{BOOK_FATE_INSCRIPTION.join('\n')}</pre></div>
          <p className="mt-8 border-t border-[#b39162] pt-3 font-serif text-sm italic">A place for the little things we keep. · {worldDateLabel(clock)}, Year {clock.year}</p>
        </section>
        <section className="flex min-h-60 flex-col rounded border border-[#ad8250] bg-[#eeddb7] p-4 text-[#442819] shadow-inner">
          {active ? <>
            <img src={active.photo} alt={active.caption || 'A memento aboard The Raven'} className="max-h-[43vh] w-full rounded border-4 border-white object-contain shadow-md" />
            <p className="mt-3 break-words font-serif">{active.caption || 'Untitled moment'}</p><p className="text-xs">{active.starter ? 'Shared starter memento' : active.date + ' · Your private photo'}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a className="inline-flex items-center gap-1 rounded border border-[#9a7449] px-2 py-1 text-sm" href={active.photo} download={`book-fate-${active.id}.${active.starter ? "webp" : "jpg"}`}><Download className="h-4 w-4" /> Download to share</a>
              {!active.starter && (remove === active.id ? <><button type="button" disabled={busy} onClick={() => void erase(active.id)} className="rounded border border-[#8d4e40] px-2 py-1">Confirm remove</button><button type="button" onClick={() => setRemove(null)} className="underline">Cancel</button></> : <button type="button" onClick={() => setRemove(active.id)} className="underline">Remove</button>)}
            </div>
          </> : <div className="m-auto text-center"><BookOpen className="mx-auto h-12 w-12 opacity-40" /><p className="mt-4 font-serif text-xl">The first page</p><p className="mt-2 text-sm">Ask Dan for a look. Put a photograph from your travels into the book.</p></div>}
          <nav aria-label="Album pages" className="mt-auto flex items-center justify-between gap-2 pt-4 text-sm">
            <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => { setPage((n) => n - 1); setRemove(null); }} className="rounded border border-[#9a7449] p-2 disabled:opacity-30"><ArrowLeft className="h-4 w-4" /></button>
            <span>{page === 0 ? 'Cover' : `${page} / ${items.length}`}</span>
            <button type="button" aria-label="Next page" disabled={page >= items.length} onClick={() => { setPage((n) => n + 1); setRemove(null); }} className="rounded border border-[#9a7449] p-2 disabled:opacity-30"><ArrowRight className="h-4 w-4" /></button>
          </nav>
        </section>
      </div>
      <section className="space-y-2 border-t border-[#a37a42]/60 p-4">
        <p className="text-sm text-[#e0bb82]">{album.persistent ? 'Your additions are encrypted on this device for this account only. Crew starter pages are shared by the app. Download your photos to share them intentionally.' : 'Your additions last only for this visit. Download any photo you want to keep.'}</p>
        {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
        {notice && <p role="alert" className="text-sm text-red-200">{notice}</p>}
        {!ready && <p role="status">Opening your album…</p>}
        {ready && !error && <>
          {photo ? <div className="space-y-2">
            <img src={photo} alt="Preview of selected memento" className="max-h-36 rounded border border-[#a37a42] object-contain" />
            <label className="block text-sm">Caption <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={MAX_CAPTION} className="mt-1 block w-full rounded border border-[#a37a42] bg-[#1f160e] p-2" /></label>
            <div className="flex gap-2"><button type="button" className={button} disabled={busy} onClick={() => void keep()}>Keep photo</button><button type="button" disabled={busy} className={button} onClick={() => setPhoto(null)}>Cancel</button></div>
          </div> : <label className={`${button} cursor-pointer ${busy || photos.length >= MAX_MEMENTOS ? 'opacity-40' : ''}`}><ImagePlus className="h-4 w-4" /> Add a photo
              <input type="file" aria-label="Add a photo" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={busy || photos.length >= MAX_MEMENTOS} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f); }} />
            </label>}
          <span className="ml-3 text-xs text-[#e0bb82]">{photos.length} / {MAX_MEMENTOS} personal photos</span>
        </>}
      </section>
    </dialog>
  );
}
