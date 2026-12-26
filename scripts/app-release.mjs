#!/usr/bin/env node
/**
 * Prepares a built site as an update for the installed apps, which get it from
 * the GitHub release "swarm-site" (.github/workflows/app-release.yml).
 *
 *   node scripts/app-release.mjs pack <dist> <out>
 *     Two packs of files, app-<release>.pack and media-<release>.pack, and the
 *     file list. Pictures and sounds rarely change, so they stay apart.
 *   node scripts/app-release.mjs seal <list> <signature> <out>
 *     Puts the list and its signature in one file, so they can't be mixed up.
 *   node scripts/app-release.mjs describe <desktop|android> <version> <out> <file>...
 *     The list of the app's own downloads, by which it updates itself.
 *
 * Uses only Node, because `seal` runs beside the signing key. The readers are
 * desktop/src/updates.cjs and appUpdate.cjs, and mobile's Updates.java and AppUpdate.java.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const LIST = 'offline-files.json';

const sized = (bytes) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  return Buffer.concat([size, bytes]);
};

/** A pack is gzip over: name length, name, file length, file, again and again. */
function pack(dist, out) {
  const list = readFileSync(path.join(dist, LIST));
  const { release, files, frames } = JSON.parse(list);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, LIST), list);
  const names = Object.keys({ ...files, ...frames }).sort();
  for (const [kind, wanted] of [
    ['app', (name) => !/^(raven|sounds)\//.test(name)],
    ['media', (name) => /^(raven|sounds)\//.test(name)],
  ]) {
    const parts = names.filter(wanted).flatMap((name) => [sized(Buffer.from(name)), sized(readFileSync(path.join(dist, name)))]);
    writeFileSync(path.join(out, `${kind}-${release}.pack`), gzipSync(Buffer.concat(parts), { level: 9 }));
  }
}

function seal(list, signature, out) {
  writeFileSync(out, JSON.stringify({ list: readFileSync(list, 'utf8'), signature: readFileSync(signature).toString('base64') }));
}

function describe(app, version, out, ...names) {
  const files = Object.fromEntries(names.map((name) => [path.basename(name), createHash('sha256').update(readFileSync(name)).digest('hex')]));
  writeFileSync(out, JSON.stringify({ app, version, files }));
}

const [command, ...args] = process.argv.slice(2);
if (command === 'pack' && args.length === 2) pack(...args);
else if (command === 'seal' && args.length === 3) seal(...args);
else if (command === 'describe' && args.length >= 4) describe(...args);
else {
  console.error('Usage: app-release.mjs pack <dist> <out> | seal <list> <signature> <out> | describe <app> <version> <out> <file>...');
  process.exit(1);
}
