/** A small, private, device-local album. Dan is its fictional in-world keeper;
 * added photographs never enter presence, crew learning, or the mesh.
 *
 * The list of pages is one encrypted save and each photo another, read when its page is opened, so a thick
 * book costs no more to open or add to. Release 0.595 kept the photos in the list itself: those still open. */
import { getWorldClock, worldDateLabel } from '@/lib/time/worldClock';
import { deleteVoyage, readVoyage, savesSupported, SaveError, writeVoyage } from '../save';
import { localDay, startVoyage, type Voyage } from '../voyage';

export const BOOK_FATE_INSCRIPTION = [
  'Poem.Encode();',
  'reality.Rewrite();',
  'Imaginarium.open();',
  'Transmission.broadcast();',
  '2027 // YEAR OF THE BEE SHAMAN',
] as const;
export const MAX_MEMENTOS = 365;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const MAX_DATA_LENGTH = 260_000;
export const MAX_CAPTION = 160;
const MAX_DATE = 40;
/** `photo` only on a page from 0.595; the others have theirs in a save of its own. */
export interface Memento { id: string; photo?: string; caption: string; date: string }
export interface StarterMemento { id: string; photo: string; caption: string }
export const STARTER_MEMENTOS: readonly StarterMemento[] = [
  { id: 'year-day-calendar', photo: '/book-fate/Year-Day-Calendar.webp', caption: 'Year Day, Year 7 · The Raven’s calendar artwork, rendered from the game at 09:38 NZ, 1 January 2027.' },
  { id: 'year-day-clock', photo: '/book-fate/Year-Day-Clock.webp', caption: 'Year Day, Year 7 · The Raven’s chronometer artwork, rendered from the game at 09:38 NZ.' },
  { id: 'felis-calendar', photo: '/book-fate/Felis-Calendar.webp', caption: '1 Felis, Year 8 · Calendar artwork rendered with the game clock advanced to 11:21 NZ, 1 January 2027; a recreation, not a live photograph.' },
  { id: 'felis-clock', photo: '/book-fate/Felis-Clock.webp', caption: '1 Felis, Year 8 · Chronometer artwork rendered with the game clock advanced to 11:21 NZ; a recreation.' },
];
type AlbumSave = Voyage & { bookFate?: Memento[] };
type PhotoSave = Voyage & { bookFatePhoto?: string };
const recordOf = (owner: string) => owner + '#book-fate';
const photoRecordOf = (owner: string, id: string) => `${recordOf(owner)}#${id}`;
const blank = () => startVoyage(localDay(new Date()));

/** The world's date, as a photo kept now is dated. */
export function mementoDate(): string {
  const clock = getWorldClock();
  return `${worldDateLabel(clock)}, Year ${clock.year}`;
}

export function isPhoto(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_DATA_LENGTH && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function validPhoto(raw: unknown): raw is Memento {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Partial<Memento>;
  return typeof p.id === 'string' && p.id.length <= 100 && (p.photo === undefined || isPhoto(p.photo)) &&
    typeof p.caption === 'string' && p.caption.length <= MAX_CAPTION &&
    typeof p.date === 'string' && p.date.length > 0 && p.date.length <= MAX_DATE;
}

/** Re-encode a user-selected still, strip its metadata, bound its size and
 * reject SVG/HTML (including an image that only claims to be JPEG). */
export async function prepareMemento(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_PHOTO_BYTES) {
    throw new Error('Choose a JPEG, PNG or WebP photo no larger than 12 MB.');
  }
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This photo could not be read.'); });
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 32_000_000) throw new Error('This photo is too large.');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not prepare the photo.');
    for (const edge of [960, 720, 480]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = '#f2e2c2';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL('image/jpeg', 0.8);
      if (isPhoto(photo)) return photo;
    }
    throw new Error('This photo could not fit in the album.');
  } finally { bitmap.close(); }
}

function refused(e: unknown): never {
  if (e instanceof SaveError && e.code === 'denied') throw new Error('This browser would not store it. It may be out of space.');
  throw e;
}

interface AlbumState { photos: readonly Memento[]; ready: boolean; error: string | null }

/** Save first, then show the result; a stale revision is read again before
 * attempting the explicit change, so two tabs cannot erase the other's photo. */
export class BookFate {
  private state: AlbumState = { photos: [], ready: false, error: null };
  private listeners = new Set<() => void>();
  private work: Promise<void>;
  private revision = 0;
  /** A guest's photos, for the visit. */
  private loose = new Map<string, string>();
  readonly persistent: boolean;

  constructor(private readonly owner: string | null) {
    this.persistent = owner !== null && savesSupported();
    this.work = this.persistent ? this.load() : Promise.resolve();
    if (!this.persistent) this.state = { photos: [], ready: true, error: null };
  }

  get = (): AlbumState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  settled = (): Promise<void> => this.work;
  private show(state: AlbumState) { this.state = state; this.listeners.forEach((fn) => fn()); }

  private async read(): Promise<readonly Memento[]> {
    const stored = await readVoyage(recordOf(this.owner!));
    const value = (stored?.value as AlbumSave | undefined)?.bookFate ?? [];
    if (!Array.isArray(value) || value.length > MAX_MEMENTOS || !value.every(validPhoto)) throw new Error('Unreadable album');
    this.revision = stored?.revision ?? 0;
    return value;
  }
  private async load() {
    try { this.show({ photos: await this.read(), ready: true, error: null }); }
    catch { this.show({ photos: [], ready: true, error: 'The private album could not be opened. Nothing has been overwritten.' }); }
  }

  /** The picture of a page, or null when it is no longer in the book. */
  async photo(id: string): Promise<string | null> {
    const inList = this.state.photos.find((p) => p.id === id)?.photo;
    if (inList) return inList;
    if (!this.persistent) return this.loose.get(id) ?? null;
    const value = ((await readVoyage(photoRecordOf(this.owner!, id)))?.value as PhotoSave | undefined)?.bookFatePhoto;
    return isPhoto(value) ? value : null;
  }

  async add(photo: string, caption: string, date: string): Promise<void> {
    if (!isPhoto(photo)) throw new Error('Choose a prepared photograph.');
    const entry: Memento = { id: crypto.randomUUID(), caption: caption.trim().slice(0, MAX_CAPTION), date };
    if (!validPhoto(entry)) throw new Error('Invalid memento.');
    const full = (photos: readonly Memento[]) => { if (photos.length >= MAX_MEMENTOS) throw new Error('The album is full. Download or remove a photo first.'); };
    await this.work;
    full(this.state.photos);
    // The photo first, so the list never names one that was not saved.
    if (this.persistent) {
      const value: PhotoSave = { ...blank(), bookFatePhoto: photo };
      await writeVoyage(photoRecordOf(this.owner!, entry.id), value, 0).catch(refused);
    } else this.loose.set(entry.id, photo);
    try { await this.change((photos) => { full(photos); return [...photos, entry]; }); }
    catch (e) { await this.erase(entry.id); throw e; }
  }

  async remove(id: string): Promise<void> {
    await this.change((photos) => photos.filter((p) => p.id !== id));
    await this.erase(id);
  }

  /** What is left behind when this fails is out of the list, and encrypted. */
  private async erase(id: string): Promise<void> {
    this.loose.delete(id);
    if (this.persistent) await deleteVoyage(photoRecordOf(this.owner!, id)).catch(() => undefined);
  }

  private change(edit: (photos: readonly Memento[]) => readonly Memento[]): Promise<void> {
    const operation = this.work.then(async () => {
      if (this.state.error) throw new Error(this.state.error);
      let current = this.state.photos;
      for (let tries = 0; tries < 4; tries++) {
        const next = edit(current);
        if (this.persistent) {
          const value: AlbumSave = { ...blank(), bookFate: [...next] };
          try { this.revision = await writeVoyage(recordOf(this.owner!), value, this.revision); }
          catch (e) {
            if (!(e instanceof SaveError) || e.code !== 'stale') return refused(e);
            // Shown at once: the revision just read must never stand beside an older list, or the next edit would drop what the other tab added.
            current = await this.read();
            this.show({ photos: current, ready: true, error: null });
            continue;
          }
        }
        this.show({ photos: next, ready: true, error: null });
        return;
      }
      throw new Error('Another tab is editing the book. Try again.');
    });
    this.work = operation.catch(() => undefined);
    return operation;
  }
}
