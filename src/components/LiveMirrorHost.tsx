import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { liveMirror, sharedPage } from '@/lib/account/liveMirror';
import { completeBrainEntry, isBrainEntryComplete } from '@/lib/brain/brainMicChoice';
import { loadHubPrefs, saveHubPrefs } from '@/lib/virtualHub/avatars';

/** Fields the member put something in, and when. */
const filled = new Map<HTMLElement, number>();
/** A picked file leaves no text to see, so it counts for this long. */
const FILE_MS = 10 * 60_000;

function noteFilled(e: Event): void {
  const el = e.target;
  if (!e.isTrusted || !(el instanceof HTMLElement) || (el instanceof HTMLInputElement && (el.type === 'search' || el.getAttribute('role') === 'searchbox'))) return;
  filled.set(el, Date.now());
}

const seen = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0;

/** Something is written or picked here and not sent yet: another device must not take the page away. */
function isWriting(): boolean {
  for (const [el, at] of filled) {
    const isFile = el instanceof HTMLInputElement && el.type === 'file';
    if (!el.isConnected || (isFile && Date.now() - at > FILE_MS)) { filled.delete(el); continue; }
    // File fields are usually hidden behind a button.
    if (isFile || (seen(el) && ((el as HTMLInputElement).value ?? el.textContent ?? '').trim() !== '')) return true;
  }
  return Array.from(document.querySelectorAll<HTMLElement>('textarea, [contenteditable="true"]'))
    .some((el) => seen(el) && ((el as HTMLTextAreaElement).value ?? el.textContent ?? '').trim() !== '')
    // A form in an open window: a payment about to be sent, for one.
    || Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')).some((el) => seen(el) && el.querySelector('input, select'));
}

/** Opens the page the member's other device goes to, and tells it where this one goes. */
export function LiveMirrorHost() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const address = pathname + search;
  const here = useRef(address);
  here.current = address;

  useEffect(() => { liveMirror.wentTo(address, pathname === '/brain' ? loadHubPrefs().avatarId : undefined); }, [address, pathname]);

  useEffect(() => {
    const touched = (e: Event) => { if (e.isTrusted) liveMirror.touched(); };
    const signs = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const sign of signs) window.addEventListener(sign, touched, { capture: true, passive: true });
    for (const sign of ['input', 'change']) window.addEventListener(sign, noteFilled, true);
    const off = liveMirror.onPage((page, avatarId) => {
      const held = sharedPage(here.current);
      if (held === null || held === page || isWriting()) return;
      // In by the other device's side, with its shape and no microphone of its own.
      if (page === '/brain' && !isBrainEntryComplete()) {
        if (avatarId) saveHubPrefs({ avatarId });
        completeBrainEntry({ avatarId: avatarId ?? loadHubPrefs().avatarId, hasMic: false });
      }
      navigate(page);
    });
    return () => {
      off();
      for (const sign of ['input', 'change']) window.removeEventListener(sign, noteFilled, true);
      for (const sign of signs) window.removeEventListener(sign, touched, { capture: true });
    };
  }, [navigate]);

  return null;
}
