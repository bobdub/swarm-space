/** Native modal dialogs (including the ship's cinema) own keyboard input, and
 * so does any other window marked `data-owns-keys`.
 * Look at the open dialog as well as the target: focus may be on an iframe
 * or move while a movement key is still held. */
export const hasOpenBrainDialog = (): boolean =>
  typeof document !== 'undefined' && !!document.querySelector('dialog[open], [data-owns-keys]');

export function blocksBrainKeyboard(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  return hasOpenBrainDialog() || !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
    || el.tagName === 'SELECT' || !!el.isContentEditable);
}
