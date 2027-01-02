import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookFate } from '@/lib/raven/ship/bookFate';
import { BookFateDialog } from './BookFateDialog';

const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
const { showModal, close } = proto;
beforeEach(() => {
  proto.showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
  proto.close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
});
afterEach(() => { cleanup(); proto.showModal = showModal; proto.close = close; });

describe('Dan shares Book.Fate', () => {
  it('opens the cover, turns through the app-supplied pages and offers download, not a broadcast', () => {
    const closeBook = vi.fn();
    render(<BookFateDialog album={new BookFate(null)} close={closeBook} />);
    expect(screen.getByText(/YEAR OF THE BEE SHAMAN/)).toBeVisible();
    expect(screen.getByRole('dialog')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText(/Year Day, Year 7 · The Raven’s calendar artwork/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Download to share' })).toHaveAttribute('download', 'book-fate-year-day-calendar.webp');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText(/recreation, not a live photograph/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close Book.Fate' }));
    expect(closeBook).toHaveBeenCalledOnce();
  });
});
