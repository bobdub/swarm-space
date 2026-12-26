/** Makes a picked picture ready for chat, seals it with a key of its own, and opens a sealed one. */
import { hashBytes } from '@/lib/sites/siteRecord';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';
import { PICTURE_TYPES, type PictureRef, type PictureType } from './pictureLine';

/** Largest picture that is sent, and that is taken from a peer. */
export const MAX_PICTURE_BYTES = 1024 * 1024;
/** What AES-GCM adds. */
export const MAX_SEALED_BYTES = MAX_PICTURE_BYTES + 16;

/** Tried in turn until the picture is small enough. */
const STEPS = [
  { edge: 1600, quality: 0.82 },
  { edge: 1280, quality: 0.7 },
  { edge: 960, quality: 0.6 },
];
const AIM_BYTES = 400 * 1024;
/** Every key seals exactly one picture, so the nonce may stay the same. */
const NONCE = new Uint8Array(12);

export const PICTURE_ACCEPT = PICTURE_TYPES.map((t) => `image/${t}`).join(',');

const bytesOf = (blob: Blob): Promise<Uint8Array> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** What the bytes really are, whatever anybody calls them. */
export function pictureTypeOf(bytes: Uint8Array): PictureType | null {
  if (ascii(bytes, 1, 4) === 'PNG' && bytes[0] === 0x89) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'webp';
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'gif';
  return null;
}

export interface ReadyPicture { bytes: Uint8Array; type: PictureType; width: number; height: number }

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

async function redraw(picture: ImageBitmap, edge: number, quality: number): Promise<ReadyPicture | null> {
  const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  let blob = await encode(canvas, 'image/webp', quality);
  if (blob?.type !== 'image/webp') {
    // Safari can't write WebP. JPEG has no see-through parts, so they turn white.
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    blob = await encode(canvas, 'image/jpeg', quality);
  }
  if (!blob) return null;
  const bytes = await bytesOf(blob);
  const type = pictureTypeOf(bytes);
  return type && { bytes, type, width: canvas.width, height: canvas.height };
}

/**
 * The picture as it is sent. It is always drawn afresh, which leaves behind
 * what a camera wrote into the file, such as where the photo was taken. Only a
 * GIF goes as it is, to keep moving. Throws with words for the person.
 */
export async function preparePicture(file: File): Promise<ReadyPicture> {
  const name = file.name || 'That picture';
  const type = pictureTypeOf(await bytesOf(file.slice(0, 16)));
  if (!type) throw new Error(`${name} can't be sent. Pick a PNG, JPEG, WebP or GIF.`);
  if (type === 'gif' && file.size > MAX_PICTURE_BYTES) {
    throw new Error(`${name} is over the ${MAX_PICTURE_BYTES / 1024 / 1024} MB limit for a GIF.`);
  }
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error(`${name} could not be opened. The file may be damaged.`);
  try {
    if (type === 'gif') {
      return { bytes: await bytesOf(file), type, width: picture.width, height: picture.height };
    }
    let ready: ReadyPicture | null = null;
    for (const { edge, quality } of STEPS) {
      ready = await redraw(picture, edge, quality);
      if (ready && ready.bytes.length <= AIM_BYTES) return ready;
    }
    if (!ready || ready.bytes.length > MAX_PICTURE_BYTES) throw new Error(`${name} could not be made small enough to send.`);
    return ready;
  } finally { picture.close(); }
}

const toUrlSafe = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrlSafe = (text: string) => base64ToArrayBuffer(`${text.replace(/-/g, '+').replace(/_/g, '/')}=`);

export async function sealPicture({ bytes, type, width, height }: ReadyPicture): Promise<{ ref: PictureRef; sealed: Uint8Array }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: NONCE }, key, bytes as BufferSource));
  return { ref: { hash: await hashBytes(sealed), key: toUrlSafe(arrayBufferToBase64(raw.buffer)), type, width, height }, sealed };
}

/** The picture, or null when the key doesn't fit or it isn't a picture. */
export async function openPicture(ref: PictureRef, sealed: Uint8Array): Promise<Blob | null> {
  try {
    const key = await crypto.subtle.importKey('raw', fromUrlSafe(ref.key), 'AES-GCM', false, ['decrypt']);
    const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: NONCE }, key, sealed as BufferSource));
    const type = pictureTypeOf(bytes);
    return type && new Blob([bytes as BlobPart], { type: `image/${type}` });
  } catch { return null; }
}
