/**
 * Teaches the approved books at start-up, from lessons that ship with the app:
 * nothing is fetched from the author's page. What a book taught lives only in
 * memory, apart from what people taught, so it is gone when the book is.
 */
import type { SemanticLattice } from '../../uqrc/semanticBasins';
import { APPROVED_SOURCES } from './approvedSources';
import { tiesOf, type Lesson } from './lesson';

const FORGOTTEN_KEY = 'infinity-forgotten-books';
const lessons = import.meta.glob<Lesson>('./lessons/*.json', { import: 'default' });

/** Books switched off on this device. */
function forgotten(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FORGOTTEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

export const isBookOn = (id: string): boolean => !forgotten().includes(id);

async function teachBook(semantic: SemanticLattice, id: string): Promise<void> {
  const load = lessons[`./lessons/${id}.json`];
  if (!load) return;
  try {
    const ties = tiesOf(await load());
    // It may have been switched off while the lesson was loading.
    if (isBookOn(id)) semantic.teach(id, ties);
  } catch (err) { console.warn(`[Infinity] could not read the lesson of ${id}`, err); }
}

export async function teachApprovedSources(semantic: SemanticLattice): Promise<void> {
  for (const { id } of APPROVED_SOURCES) if (isBookOn(id)) await teachBook(semantic, id);
}

/** Forget a book on this device, or let Infinity learn from it again. */
export async function setBookOn(semantic: SemanticLattice, id: string, on: boolean): Promise<void> {
  const off = forgotten().filter((other) => other !== id);
  if (!on) off.push(id);
  try { localStorage.setItem(FORGOTTEN_KEY, JSON.stringify(off)); } catch { /* it still holds until the page reloads */ }
  if (on) await teachBook(semantic, id);
  else semantic.forget(id);
}
