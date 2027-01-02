#!/usr/bin/env node
/**
 * Puts files on one of our GitHub releases, in the place of those with the same names.
 *
 *   node scripts/app-publish.mjs <release> <file>...
 *     The list that installed apps read goes last, so that it never names a file that is not there yet.
 *
 * `gh release upload --clobber` removes the old files before the new ones are up: when GitHub failed halfway, the
 * downloads were gone. Here everything is uploaded first, under names of its own. Only then the names change hands, which
 * takes moments, and when that fails the old files get theirs back.
 *
 * Uses only Node and gh, because it runs beside the signing key. Two of these must not run at once for one release: the
 * workflows see to that with their concurrency group.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const PAUSES_MS = [2_000, 10_000, 30_000];

const realGh = (...words) => execFileSync('gh', words, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });

export async function publish(release, files, { gh = realGh, pause = sleep, say = console.log, repo = process.env.GH_REPO } = {}) {
  const names = files.map((file) => path.basename(file));
  if (!files.length || new Set(names).size !== names.length) throw new Error('Give files, each with a name of its own.');
  // Files belong together by their list: several sets can be on one release, such as those for computers and for Android.
  const list = names.at(-1);
  /** A file that is up, and waits for the name it is meant for. */
  const NEXT = `next-${list}-`;
  /** The file it takes the place of, until all of them are in theirs. */
  const OLD = `old-${list}-`;

  /** GitHub fails now and then, and may have done what it was asked all the same. So `work` has to bear being done twice. */
  const insist = async (what, work) => {
    for (let tries = 0; ; tries++) {
      try { return work(); } catch (error) {
        const why = String(error.stderr || error.message).trim();
        if (tries === PAUSES_MS.length) throw new Error(`${what}: ${why}`);
        say(`${what}: ${why}. Trying again.`);
        await pause(PAUSES_MS[tries]);
      }
    }
  };
  const look = () => insist('Could not see what is on the release', () => {
    const { id } = JSON.parse(gh('api', `repos/${repo}/releases/tags/${release}`));
    const all = [];
    for (let page = 1; ; page++) {
      const some = JSON.parse(gh('api', `repos/${repo}/releases/${id}/assets?per_page=100&page=${page}`));
      all.push(...some);
      if (some.length < 100) return new Map(all.map((asset) => [asset.name, asset]));
    }
  });
  const rename = ({ id }, name) => insist(`Could not name a file ${name}`, () => {
    const place = `repos/${repo}/releases/assets/${id}`;
    try { gh('api', '-X', 'PATCH', place, '-f', `name=${name}`); } catch (error) {
      // Refused, because the name is taken: perhaps by this file, when the try before did work.
      if (!/HTTP 422/.test(String(error.stderr || error.message)) || JSON.parse(gh('api', place)).name !== name) throw error;
    }
  });
  const remove = ({ id, name }) => insist(`Could not remove ${name}`, () => {
    try { gh('api', '-X', 'DELETE', `repos/${repo}/releases/assets/${id}`); } catch (error) {
      if (!/HTTP 404/.test(String(error.stderr || error.message))) throw error;
    }
  });

  // What a run of this set that was cut off left behind. The list is the last to change hands: while the new one still
  // waits, the others are not all in place, and every old file gets its name back. It is also the last to be removed, so
  // that this can be cut off too.
  const left = await look();
  const unfinished = left.has(NEXT + list);
  for (const [name, asset] of left) {
    if (!name.startsWith(OLD)) continue;
    const own = name.slice(OLD.length);
    if (!unfinished) await remove(asset);
    else {
      if (left.has(own)) await rename(left.get(own), NEXT + own);
      await rename(asset, own);
    }
  }
  const waits = [...await look()].filter(([name]) => name.startsWith(NEXT)).sort(([a], [b]) => (a === NEXT + list) - (b === NEXT + list));
  for (const [, asset] of waits) await remove(asset);

  // gh names a file on the release as it is named here.
  const folder = mkdtempSync(path.join(tmpdir(), 'publish-'));
  try {
    const waiting = files.map((file, at) => {
      const link = path.join(folder, NEXT + names[at]);
      symlinkSync(path.resolve(file), link);
      return link;
    });
    await insist('Could not upload', () => gh('release', 'upload', release, '--clobber', ...waiting));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  const there = await look();
  files.forEach((file, at) => {
    const up = there.get(NEXT + names[at]);
    if (up?.state !== 'uploaded' || up.size !== statSync(file).size) throw new Error(`${names[at]} did not arrive whole. Nothing was replaced.`);
  });

  const undo = [];
  try {
    for (const name of names) {
      const [next, old] = [there.get(NEXT + name), there.get(name)];
      // Noted before it is done: a step that failed may have worked all the same.
      if (old) {
        undo.unshift(() => rename(old, name));
        await rename(old, OLD + name);
      }
      undo.unshift(() => rename(next, NEXT + name));
      await rename(next, name);
    }
  } catch (error) {
    say(`${error.message}. The old files get their names back.`);
    const stuck = [];
    for (const back of undo) await back().catch((again) => stuck.push(again.message));
    throw new Error(stuck.length ? `The release is half changed: ${stuck.join(' ')}` : 'The release is as it was before.');
  }
  say(`On ${release}: ${names.join(', ')}`);

  // Everything is in its place. What can't be removed now goes with the next version.
  for (const name of names) {
    const old = there.get(name);
    if (old) await remove({ ...old, name: OLD + name }).catch((error) => say(`::warning::${error.message}`));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [release, ...files] = process.argv.slice(2);
  publish(release, files).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
