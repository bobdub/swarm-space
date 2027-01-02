/** A small, private, device-local album. Dan is its fictional in-world keeper;
 * added photographs never enter presence, crew learning, or the mesh. */
import { readVoyage, savesSupported, SaveError, writeVoyage } from '../save';
import { localDay, startVoyage, type Voyage } from '../voyage';

export const BOOK_FATE_INSCRIPTION = [
  'Poem.Encode();',
  'reality.Rewrite();',
  'Imaginarium.open();',
  'Transmission.broadcast();',
  '2027 // YEAR OF THE BEE SHAMAN',
] as const;
export const MAX_MEMENTOS = 24;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const MAX_DATA_LENGTH = 260_000;
export const MAX_CAPTION = 160;
export interface Memento { id: string; photo: string; caption: string; date: string }
export interface StarterMemento { id: string; photo: string; caption: string }
export const STARTER_MEMENTOS: readonly StarterMemento[] = [
  { id: 'year-day-calendar', photo: '/book-fate/Year-Day-Calendar.webp', caption: 'Year Day, Year 7 · The Raven’s calendar artwork, rendered from the game at 09:38 NZ, 1 January 2027.' },
  { id: 'year-day-clock', photo: '/book-fate/Year-Day-Clock.webp', caption: 'Year Day, Year 7 · The Raven’s chronometer artwork, rendered from the game at 09:38 NZ.' },
  { id: 'felis-calendar', photo: '/book-fate/Felis-Calendar.webp', caption: '1 Felis, Year 8 · Calendar artwork rendered with the game clock advanced to 11:21 NZ, 1 January 2027; a recreation, not a live photograph.' },
  { id: 'felis-clock', photo: '/book-fate/Felis-Clock.webp', caption: '1 Felis, Year 8 · Chronometer artwork rendered with the game clock advanced to 11:21 NZ; a recreation.' },
];
type AlbumSave = Voyage & { bookFate?: Memento[] };
const recordOf = (owner: string) => owner + '#book-fate';

export function isPhoto(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_DATA_LENGTH && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function validPhoto(raw: unknown): raw is Memento {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Partial<Memento>;
  return typeof p.id === 'string' && p.id.length <= 100 && isPhoto(p.photo) &&
    typeof p.caption === 'string' && p.caption.length <= MAX_CAPTION &&
    typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date);
}

/** Re-encode a user-selected still, strip its metadata, bound its size and
 * reject SVG/HTML (including an image that only claims to be JPEG). */
export async function prepareMemento(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_PHOTO_BYTES) {
    throw new Error('Choose a JPEG, PNG or WebP photo no larger than 12 MB.');
  }
  const bitmap = await createImageBitmap(file);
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

interface AlbumState { photos: readonly Memento[]; ready: boolean; error: string | null }

/** Save first, then show the result; a stale revision is read again before
 * attempting the explicit change, so two tabs cannot erase the other's photo. */
export class BookFate {
  private state: AlbumState = { photos: [], ready: false, error: null };
  private listeners = new Set<() => void>();
  private work: Promise<void>;
  private revision = 0;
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
    this.revision = stored?.revision ?? 0;
    const value = (stored?.value as AlbumSave | undefined)?.bookFate;
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_MEMENTOS || !value.every(validPhoto)) throw new Error('Unreadable album');
    return value;
  }
  private async load() {
    try { this.show({ photos: await this.read(), ready: true, error: null }); }
    catch { this.show({ photos: [], ready: true, error: 'The private album could not be opened. Nothing has been overwritten.' }); }
  }

  add(photo: string, caption: string, date: string): Promise<void> {
    if (!isPhoto(photo)) return Promise.reject(new Error('Choose a prepared photograph.'));
    const entry: Memento = { id: crypto.randomUUID(), photo, caption: caption.trim().slice(0, MAX_CAPTION), date };
    if (!validPhoto(entry)) return Promise.reject(new Error('Invalid memento.'));
    return this.change((photos) => {
      if (photos.length >= MAX_MEMENTOS) throw new Error('The album is full. Download or remove a photo first.');
      return [...photos, entry];
    });
  }

  remove(id: string): Promise<void> { return this.change((photos) => photos.filter((p) => p.id !== id)); }

  private change(edit: (photos: readonly Memento[]) => readonly Memento[]): Promise<void> {
    const operation = this.work.then(async () => {
      if (this.state.error) throw new Error(this.state.error);
      let current = this.state.photos;
      for (let tries = 0; tries < 4; tries++) {
        const next = edit(current);
        if (this.persistent) {
          const value: AlbumSave = { ...startVoyage(localDay(new Date())), bookFate: [...next] };
          try { this.revision = await writeVoyage(recordOf(this.owner!), value, this.revision); }
          catch (e) {
            if (!(e instanceof SaveError) || e.code !== 'stale') throw e;
            current = await this.read();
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
