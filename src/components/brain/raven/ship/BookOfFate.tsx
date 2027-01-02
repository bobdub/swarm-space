/**
 * BookOfFate — Dan's book.fate, open over the whole window: the cover, then a
 * picture a page with its words and date. Only the open page and the next one
 * are fetched, so the book can be as thick as it likes.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { BOOK_NAME, FATE_PAGES, type FatePage } from '@/lib/raven/ship/bookOfFate';

const BUTTON = 'flex min-h-11 items-center gap-1 rounded-lg border border-[#6b5230] bg-[#2d241a] px-4 font-semibold text-[#ffd9a0] disabled:opacity-40';

export function BookOfFate({ pages = FATE_PAGES, onClose }: { pages?: readonly FatePage[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** 0 is the cover. */
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const page = at ? pages[at - 1] : null;
  const next = pages[at];

  useEffect(() => {
    const d = dialog.current;
    d?.showModal();
    return () => d?.close();
  }, []);

  const go = (to: number) => setAt(Math.max(0, Math.min(pages.length, to)));
  const onKeyDown = (e: KeyboardEvent) => {
    // Keys pressed here never work the ship.
    e.stopPropagation();
    // The slider moves itself.
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowRight') go(at + 1);
    if (e.key === 'ArrowLeft') go(at - 1);
  };

  return (
    <dialog
      ref={dialog}
      data-no-look="true"
      aria-label={BOOK_NAME}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={onKeyDown}
      className="fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col gap-3 border-0 bg-[#050302]/95 p-3 text-[#f6ecd9]"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[#e9a94c]">{BOOK_NAME}</strong>
        <button type="button" onClick={onClose} className={BUTTON}>Close the book</button>
      </div>
      {page ? (
        <figure className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-2 rounded-r-xl rounded-l-sm border-l-8 border-[#5a1a18] bg-[#efe3c8] p-3 text-[#2c1a10] sm:p-5">
          {failed === page.src ? <p role="alert" className="m-auto">This picture could not be loaded.</p> : (
            <img
              key={page.src} src={page.src} alt={page.alt ?? page.caption ?? `Picture ${at}`} onError={() => setFailed(page.src)}
              className="min-h-0 w-full flex-1 object-contain"
            />
          )}
          {(page.caption || page.date) && (
            <figcaption className="max-h-[30%] overflow-y-auto text-center font-serif">
              {page.caption && <p className="whitespace-pre-wrap text-lg">{page.caption}</p>}
              {page.date && <p className="text-sm text-[#6b4a2c]">{page.date}</p>}
            </figcaption>
          )}
        </figure>
      ) : (
        <div className="mx-auto flex aspect-[3/4] min-h-0 max-w-full flex-1 flex-col items-center justify-center gap-4 rounded-r-xl rounded-l-sm border border-l-8 border-[#c9983f] border-l-[#3a0f0e] bg-[#5a1a18] p-6 text-center font-serif">
          <h2 className="text-4xl text-[#ffc56a]">{BOOK_NAME}</h2>
          <p className="text-lg">Our special syncs</p>
          <p className="text-sm text-[#e0c9a6]">{pages.length ? 'Kept by Dan, aboard The Raven' : 'The pages are still blank. Dan is keeping them for the pictures.'}</p>
        </div>
      )}
      {pages.length > 0 && (
        <nav aria-label="Pages" className="mx-auto flex w-full max-w-4xl items-center gap-3">
          <button type="button" aria-label="Previous page" disabled={at === 0} onClick={() => go(at - 1)} className={BUTTON}><ChevronLeft className="h-5 w-5" /></button>
          <div className="flex min-w-0 flex-1 flex-col items-center">
            <span role="status" className="text-sm tabular-nums">{at ? `${at} of ${pages.length}` : 'Cover'}</span>
            <input
              type="range" aria-label="Turn to page" min={0} max={pages.length} value={at} onChange={(e) => go(Number(e.target.value))}
              className="h-8 w-full accent-[#e9a94c]"
            />
          </div>
          <button type="button" aria-label="Next page" disabled={at === pages.length} onClick={() => go(at + 1)} className={BUTTON}><ChevronRight className="h-5 w-5" /></button>
        </nav>
      )}
      {next && <img src={next.src} alt="" hidden />}
    </dialog>
  );
}
