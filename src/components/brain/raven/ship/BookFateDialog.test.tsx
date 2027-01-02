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

  describe('adding several photos', () => {
    // jsdom can't decode or draw pictures.
    beforeEach(() => {
      vi.stubGlobal('createImageBitmap', async (f: File) => {
        if (f.name.startsWith('bad')) throw new Error('no picture');
        return { width: 4, height: 3, close: () => undefined };
      });
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: () => undefined, drawImage: () => undefined } as never);
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,QUJD');
    });
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
    const pick = (...names: string[]) => fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: names.map((n) => new File(['x'], n, { type: 'image/png' })) } });
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

    it('goes through them one by one, then keeps the rest, naming what it cannot read', async () => {
      const album = new BookFate(null);
      render(<BookFateDialog album={album} close={vi.fn()} />);
      pick('a.png', 'b.png', 'c.png', 'bad.png', 'd.png');
      await screen.findByText('5 photos left to go through');
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'The cat' } });
      press('Keep photo');
      await screen.findByText('4 photos left to go through');
      expect(screen.getByLabelText('Caption')).toHaveValue('');
      expect(await screen.findByAltText('The cat')).toBeVisible();
      expect(screen.getByText(/, Year \d+ · Your private photo/)).toBeVisible();
      press('Skip photo');
      await screen.findByText('3 photos left to go through');
      press('Keep all 3');
      expect(await screen.findByText(/bad\.png: This photo could not be read/)).toBeVisible();
      await vi.waitFor(() => expect(screen.queryByLabelText('Caption')).toBeNull());
      expect(album.get().photos.map((p) => p.caption)).toEqual(['The cat', '', '']);
    });
  });
});
