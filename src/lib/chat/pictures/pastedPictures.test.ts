import { describe, expect, it } from 'vitest';
import { pastedPictures } from './pastedPictures';

const shot = new File(['x'], 'image.png', { type: 'image/png' });
const clipboard = (types: string[], files: File[]) => ({ types, files }) as unknown as DataTransfer;

describe('pastedPictures', () => {
  it('takes a screenshot, and no other file', () => {
    expect(pastedPictures(clipboard(['Files'], [shot, new File(['x'], 'a.pdf', { type: 'application/pdf' })]))).toEqual([shot]);
  });

  it('leaves text alone, also when it comes with a picture of itself', () => {
    expect(pastedPictures(clipboard(['text/plain'], []))).toEqual([]);
    expect(pastedPictures(clipboard(['text/plain', 'Files'], [shot]))).toEqual([]);
  });
});
