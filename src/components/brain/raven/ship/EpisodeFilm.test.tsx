import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasOpenBrainDialog } from '@/lib/brain/keyboardTarget';
import { EpisodeFrame } from './EpisodeFilm';

const film = () => screen.getByTitle(/episodes on YouTube/);

describe('the DWMW screen aboard The Raven', () => {
  // jsdom has no modal dialogs.
  const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
  const { showModal, close } = proto;
  beforeEach(() => {
    proto.showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    proto.close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
  });
  afterEach(() => { cleanup(); proto.showModal = showModal; proto.close = close; });

  it('plays on its own screen, leaving the walking keys alone', () => {
    render(<EpisodeFrame max={false} onScreen={vi.fn()} />);
    expect(film()).toHaveAttribute('src', expect.stringContaining('playsinline=1'));
    expect(proto.showModal).not.toHaveBeenCalled();
    expect(hasOpenBrainDialog()).toBe(false);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('fills the window and goes back with the same frame, so the episode never starts again', () => {
    const onScreen = vi.fn();
    const view = render(<EpisodeFrame max={false} onScreen={onScreen} />);
    const frame = film();
    view.rerender(<EpisodeFrame max onScreen={onScreen} />);
    expect(proto.showModal).toHaveBeenCalledOnce();
    expect(hasOpenBrainDialog()).toBe(true);
    expect(film()).toBe(frame);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the ship' }));
    expect(onScreen).toHaveBeenLastCalledWith('on');
    view.rerender(<EpisodeFrame max={false} onScreen={onScreen} />);
    expect(hasOpenBrainDialog()).toBe(false);
    expect(film()).toBe(frame);
  });

  it('keeps playing on Esc, and stops on Turn off', () => {
    const onScreen = vi.fn();
    render(<EpisodeFrame max onScreen={onScreen} />);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onScreen).toHaveBeenLastCalledWith('on');
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(onScreen).toHaveBeenLastCalledWith('off');
  });
});
