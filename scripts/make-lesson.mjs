#!/usr/bin/env node
/**
 * Makes the lesson of a book that is on the approved list:
 *
 *   node scripts/make-lesson.mjs <id> <folder with the text>
 *
 * It reads the plain files directly in the folder (not hidden ones, folders,
 * sound or pictures) and writes src/lib/brain/sources/lessons/<id>.json. The text itself is
 * never copied into the repository. See docs/features/infinity-books.md.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = join(root, 'src/lib/brain/sources');
const [id, folder] = process.argv.slice(2);

const vite = await createServer({
  root, configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
try {
  const { APPROVED_SOURCES } = await vite.ssrLoadModule(join(sources, 'approvedSources.ts'));
  const { makeLesson } = await vite.ssrLoadModule(join(sources, 'lesson.ts'));
  if (!folder || !APPROVED_SOURCES.some((source) => source.id === id)) {
    throw new Error('Usage: make-lesson.mjs <id> <folder>. The id must be in approvedSources.ts, with the author\'s permission.');
  }
  const texts = readdirSync(folder, { withFileTypes: true })
    .filter((file) => file.isFile() && !file.name.startsWith('.') && ['', '.txt', '.md'].includes(extname(file.name)))
    .map((file) => readFileSync(join(folder, file.name), 'utf8'));
  const lesson = makeLesson(texts);
  writeFileSync(join(sources, 'lessons', `${id}.json`), `${JSON.stringify(lesson)}\n`);
  console.log(`${texts.length} texts read: ${lesson.words.length} words and ${lesson.pairs.length} pairs kept.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await vite.close();
}
