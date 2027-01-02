/**
 * bookOfFate — the pages of book.fate, the picture book Dan carries aboard:
 * bobdub's special syncs, in the order they are listed here.
 *
 * Everything listed ships with the app, so anyone can see it and it can't be
 * taken back. Add a picture only once bobdub has said that everyone may see it.
 */
export interface FatePage {
  src: string;
  caption?: string;
  /** As it should read on the page: a real date, a world one ("1 Felis, Year 8") or both. */
  date?: string;
  /** What the picture shows, for screen readers, where the caption doesn't say. */
  alt?: string;
}

export const BOOK_NAME = 'book.fate';
export const FATE_PAGES: readonly FatePage[] = [];
