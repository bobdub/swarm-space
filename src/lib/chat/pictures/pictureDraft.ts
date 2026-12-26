/** Pictures picked and not sent yet. In memory for each chat, like the unsent words (`chatDrafts.ts`). */
import { MAX_PICTURES_PER_LINE, type PictureRef } from './pictureLine';
import { preparePicture, sealPicture } from './pictureSeal';
import { dropPicture, putPicture } from './pictureStore';

export interface PictureDraft { pictures: readonly PictureRef[]; preparing: number }

const EMPTY: PictureDraft = { pictures: [], preparing: 0 };
const drafts = new Map<string, PictureDraft>();
const listeners = new Set<() => void>();

export const getPictureDraft = (key: string): PictureDraft => drafts.get(key) ?? EMPTY;

export function subscribePictureDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function change(key: string, by: (draft: PictureDraft) => PictureDraft): void {
  const next = by(getPictureDraft(key));
  if (next.pictures.length || next.preparing) drafts.set(key, next);
  else drafts.delete(key);
  for (const listener of listeners) listener();
}

/** Add files to the next message. Gives what went wrong, in words for the person. */
export async function addPictures(key: string, files: readonly File[]): Promise<string[]> {
  const { pictures, preparing } = getPictureDraft(key);
  const room = MAX_PICTURES_PER_LINE - pictures.length - preparing;
  const taken = files.slice(0, Math.max(0, room));
  const problems = files.length > taken.length ? [`One message holds up to ${MAX_PICTURES_PER_LINE} pictures.`] : [];
  if (!taken.length) return problems;
  change(key, (d) => ({ ...d, preparing: d.preparing + taken.length }));
  // One at a time: a phone can run out of memory opening several photos at once.
  for (const file of taken) {
    let added: PictureRef[] = [];
    try {
      const { ref, sealed } = await sealPicture(await preparePicture(file));
      await putPicture(ref.hash, sealed).catch(() => { throw new Error('There is no room on this device to send a picture.'); });
      added = [ref];
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `${file.name} could not be added.`);
    }
    change(key, (d) => ({ pictures: [...d.pictures, ...added], preparing: d.preparing - 1 }));
  }
  return problems;
}

export function removePicture(key: string, hash: string): void {
  change(key, (d) => ({ ...d, pictures: d.pictures.filter((p) => p.hash !== hash) }));
  void dropPicture(hash).catch(() => undefined);
}

/** The pictures go out with a message, so the draft is empty again. */
export function takePictures(key: string): readonly PictureRef[] {
  const { pictures } = getPictureDraft(key);
  change(key, (d) => ({ ...d, pictures: [] }));
  return pictures;
}

/** Put them back when the message didn't go out. */
export function returnPictures(key: string, pictures: readonly PictureRef[]): void {
  if (pictures.length) change(key, (d) => ({ ...d, pictures: [...pictures, ...d.pictures].slice(0, MAX_PICTURES_PER_LINE) }));
}
