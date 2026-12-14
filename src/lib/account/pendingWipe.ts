/**
 * Finishes an account wipe after a reload, before the app mounts, so no
 * connection from this tab can hold a database open. Plain DOM on purpose:
 * nothing here may import a module that opens IndexedDB.
 */
import {
  clearPendingAccountWipe,
  PENDING_WIPE_KEY,
  describeLocalWipe,
  wipeLocalDatabases,
  type LocalWipeOptions,
} from './localWipe';

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.style.cssText = 'margin:0.5rem 0.5rem 0 0;padding:0.5rem 1rem;border-radius:0.5rem;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer';
  b.addEventListener('click', onClick);
  return b;
}

export async function finishPendingAccountWipe(
  root: HTMLElement,
  deps: { factory?: IDBFactory; options?: LocalWipeOptions; reload?: () => void } = {},
): Promise<boolean> {
  const reload = deps.reload ?? (() => window.location.replace('/'));
  root.innerHTML = '';
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.style.cssText = 'max-width:32rem;margin:15vh auto;padding:1.5rem;font-family:system-ui,sans-serif;color:#e5e7eb;line-height:1.5';
  const text = document.createElement('p');
  text.textContent = 'Finishing account removal on this device…';
  box.appendChild(text);
  root.appendChild(box);

  try { localStorage.clear(); } catch { /* ignore */ }
  try { sessionStorage.clear(); } catch { /* ignore */ }
  // localStorage.clear() dropped the marker; keep it until the outcome is known.
  try { localStorage.setItem(PENDING_WIPE_KEY, '1'); } catch { /* ignore */ }

  const summary = describeLocalWipe(
    await wipeLocalDatabases(deps.factory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined), deps.options),
  );
  text.textContent = summary.ok
    ? 'Your account data was removed from this device.'
    : summary.message;
  if (summary.ok) {
    clearPendingAccountWipe();
    box.appendChild(button('Continue', reload));
  } else {
    // The marker stays, so Retry runs this again on a fresh page.
    if (summary.canRetry) box.appendChild(button('Retry', reload));
    box.appendChild(button('Leave anyway', () => { clearPendingAccountWipe(); reload(); }));
  }
  return summary.ok;
}
