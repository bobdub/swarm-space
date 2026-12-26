/** Makes a file the author picked ready for a site: a plain name, a size peers can carry, and its bytes stored here. */
import { MEDIA_FILE_MAX_BYTES, MEDIA_TYPES, type SiteMedia } from './siteDocument';
import { putMedia } from './siteMedia';

/** Pictures larger than this are made smaller; the rest stay as they are. */
const SHRINK_OVER_BYTES = 200 * 1024;
const MAX_EDGE = 1600;
const QUALITY = 0.82;

/** Names some systems give the same kinds of file. */
const SAME_TYPE: Record<string, string> = { 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/mp3': 'audio/mpeg' };

async function shrink(file: File): Promise<Blob> {
  if (file.size <= SHRINK_OVER_BYTES || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return file;
  const picture = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', QUALITY));
    return small && small.size < file.size ? small : file;
  } finally { picture.close(); }
}

/** `My Cat.JPG` as `my-cat.webp`, or `my-cat-2.webp` when that is taken. */
export function mediaName(fileName: string, type: string, taken: readonly string[]): string {
  const base = fileName.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'file';
  for (let n = 1; ; n++) {
    const name = `${base}${n > 1 ? `-${n}` : ''}.${MEDIA_TYPES[type]}`;
    if (!taken.includes(name)) return name;
  }
}

/** The file as a site lists it. Throws with words for the author when it can't be used. */
export async function prepareMedia(file: File, taken: readonly string[]): Promise<SiteMedia> {
  if (!MEDIA_TYPES[SAME_TYPE[file.type] ?? file.type]) {
    throw new Error(`${file.name} can't be used. Add a picture, a sound, a video or a WOFF2 font.`);
  }
  const ready = await shrink(file).catch(() => file);
  const type = SAME_TYPE[ready.type] ?? ready.type;
  if (!ready.size) throw new Error(`${file.name} is empty.`);
  if (ready.size > MEDIA_FILE_MAX_BYTES) throw new Error(`${file.name} is over the ${MEDIA_FILE_MAX_BYTES / 1024 / 1024} MB limit for one file.`);
  const bytes = new Uint8Array(await new Response(ready).arrayBuffer());
  return { name: mediaName(file.name, type, taken), type, hash: await putMedia(bytes), size: bytes.length };
}
