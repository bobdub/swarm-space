import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasOpenBrainDialog } from '@/lib/brain/keyboardTarget';
import type { FatePage } from '@/lib/raven/ship/bookOfFate';
import { BookOfFate } from './BookOfFate';

const pages: FatePage[] = [{ src: '/a.webp', caption: 'The first', date: '3 March 2024' }, { src: '/b.webp' }, { src: '/c.webp', alt: 'A clock at 11:11' }];
const named = (name: string) => screen.getByRole('button', { name });
const sources = (root: HTMLElement) => [...root.querySelectorAll('img')].map((i) => i.getAttribute('src'));

describe('book.fate', () => {
  // jsdom has no modal dialogs.
  const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
  const { showModal, close } = proto;
  beforeEach(() => {
    proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
  });
  afterEach(() => { cleanup(); proto.showModal = showModal; proto.close = close; });

  it('opens on its cover and turns both ways, stopping at the ends', () => {
    render(<BookOfFate pages={pages} onClose={vi.fn()} />);
    expect(hasOpenBrainDialog()).toBe(true);
    expect(screen.getByRole('heading', { name: 'book.fate' })).toBeInTheDocument();
    expect(named('Previous page')).toBeDisabled();
    fireEvent.click(named('Next page'));
    expect(screen.getByRole('img', { name: 'The first' })).toHaveAttribute('src', '/a.webp');
    expect(screen.getByText('3 March 2024')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
    expect(screen.getByRole('img', { name: 'Picture 2' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
    expect(screen.getByRole('status')).toHaveTextContent('3 of 3');
    expect(named('Next page')).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' });
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3');
  });

  it('jumps to a page, and fetches only the open one and the next', () => {
    const { container } = render(<BookOfFate pages={pages} onClose={vi.fn()} />);
    expect(sources(container)).toEqual(['/a.webp']);
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2' } });
    expect(sources(container)).toEqual(['/b.webp', '/c.webp']);
  });

  it('says when a picture will not load, and carries on with the next', () => {
    render(<BookOfFate pages={pages} onClose={vi.fn()} />);
    fireEvent.click(named('Next page'));
    fireEvent.error(screen.getByRole('img', { name: 'The first' }));
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    fireEvent.click(named('Next page'));
    expect(screen.getByRole('img', { name: 'Picture 2' })).toBeInTheDocument();
  });

  it('says so while it has no pictures, and closes on Esc and its button', () => {
    const onClose = vi.fn();
    render(<BookOfFate pages={[]} onClose={onClose} />);
    expect(screen.getByText(/still blank/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    fireEvent.click(named('Close the book'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
