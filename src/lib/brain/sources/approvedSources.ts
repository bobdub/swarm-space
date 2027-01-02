/**
 * The books Infinity may learn from. This list is the only way in: a link in a
 * post, comment or chat never adds one, and the app never opens a book's page.
 *
 * Adding one needs the author's permission, written down here, and a lesson
 * made from the text with `node scripts/make-lesson.mjs <id> <folder>`.
 * Taking one out: delete its entry and `lessons/<id>.json`. Nothing else holds
 * anything of it. See docs/features/infinity-books.md.
 */
export interface ApprovedSource {
  /** Also the name of its lesson file. */
  id: string;
  title: string;
  author: string;
  /** Where the author keeps the text; shown as the credit. */
  url: string;
  /** Who said yes, to whom and when. */
  permission: string;
}

export const APPROVED_SOURCES: readonly ApprovedSource[] = [
  {
    id: 'embers-brew',
    title: "Ember's Brew",
    author: 'MindsGaming',
    url: 'https://gitlab.com/MindsGaming/embers-brew',
    permission: 'MindsGaming gave bobdub the link and said it could be used (told by bobdub, 31 December 2026).',
  },
];
