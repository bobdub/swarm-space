import { afterEach, describe, expect, it } from 'vitest';
import { blocksBrainKeyboard, hasOpenBrainDialog } from './keyboardTarget';

afterEach(() => { document.body.replaceChildren(); });

describe('Brain keyboard ownership', () => {
  it('allows movement outside a closed cinema but not while the film dialog is open', () => {
    const dialog = document.createElement('dialog');
    const button = document.createElement('button');
    dialog.append(button);
    document.body.append(dialog);
    expect(blocksBrainKeyboard(document.body)).toBe(false);
    expect(blocksBrainKeyboard(button)).toBe(false);
    dialog.setAttribute('open', '');
    expect(hasOpenBrainDialog()).toBe(true);
    expect(blocksBrainKeyboard(button)).toBe(true);
    // A document/body-targeted key or focus in the cinema iframe may not bubble from the dialog.
    expect(blocksBrainKeyboard(document.body)).toBe(true);
    dialog.removeAttribute('open');
    expect(hasOpenBrainDialog()).toBe(false);
    expect(blocksBrainKeyboard(document.body)).toBe(false);
  });

  it('stops movement while a window that owns the keys is there', () => {
    const panel = document.createElement('div');
    panel.setAttribute('data-owns-keys', '');
    document.body.append(panel);
    expect(blocksBrainKeyboard(document.body)).toBe(true);
    panel.remove();
    expect(blocksBrainKeyboard(document.body)).toBe(false);
  });

  it('preserves editable-control blocking when there is no modal', () => {
    expect(blocksBrainKeyboard(document.createElement('input'))).toBe(true);
    expect(blocksBrainKeyboard(document.createElement('textarea'))).toBe(true);
    expect(blocksBrainKeyboard(document.createElement('select'))).toBe(true);
  });
});
