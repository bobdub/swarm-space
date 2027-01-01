import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { publish } from '../app-publish.mjs';

/** A release on a GitHub of its own. `fails(words, tries)` says whether a call fails: 'before' or 'after' it did its work. */
function github(files, fails = () => null) {
  let last = 0;
  const assets = [];
  const put = (name, text) => assets.push({ id: ++last, name, text, size: text.length, state: 'uploaded' });
  for (const [name, text] of Object.entries(files)) put(name, text);
  /** What somebody can download after every step. */
  const seen = [];
  const calls = {};
  const error = (status) => Object.assign(new Error('gh failed'), { stderr: `HTTP ${status}` });
  const answer = (words) => {
    if (words[0] === 'release') {
      assert.deepEqual(words.slice(0, 4), ['release', 'upload', 'swarm-browser', '--clobber']);
      for (const file of words.slice(4)) {
        const at = assets.findIndex(({ name }) => name === path.basename(file));
        if (at >= 0) assets.splice(at, 1);
        put(path.basename(file), readFileSync(file, 'utf8'));
      }
      return '';
    }
    const place = words.find((word) => word.startsWith('repos/me/it/releases/'));
    if (place.endsWith('/tags/swarm-browser')) return JSON.stringify({ id: 7 });
    if (place.includes('/7/assets?')) return JSON.stringify(assets.slice((Number(place.split('page=').at(-1)) - 1) * 100).slice(0, 100));
    const at = assets.findIndex(({ id }) => id === Number(place.split('/').at(-1)));
    if (at < 0) throw error(404);
    if (words.length === 2) return JSON.stringify(assets[at]);
    if (words.includes('DELETE')) return void assets.splice(at, 1);
    const name = words.at(-1).replace('name=', '');
    // Also when it is the file's own name already.
    if (assets.some((each) => each.name === name)) throw error(422);
    assets[at].name = name;
    return '{}';
  };
  const gh = (...words) => {
    const key = words.join(' ');
    calls[key] = (calls[key] ?? 0) + 1;
    const when = fails(words, calls[key]);
    if (when === 'before') throw error(500);
    const said = answer(words);
    seen.push(Object.fromEntries(assets.map(({ name, text }) => [name, text])));
    if (when === 'after') throw error(500);
    return said;
  };
  return { gh, seen, now: () => Object.fromEntries(assets.map(({ name, text }) => [name, text])) };
}

const folder = mkdtempSync(path.join(tmpdir(), 'publish-test-'));
const files = ['a.deb', 'b.exe', 'list.json'].map((name) => {
  writeFileSync(path.join(folder, name), `new ${name}`);
  return path.join(folder, name);
});
const OLD = { 'a.deb': 'old a', 'b.exe': 'old b', 'list.json': 'old list', 'phone.apk': 'phone' };
const NEW = { 'a.deb': 'new a.deb', 'b.exe': 'new b.exe', 'list.json': 'new list.json', 'phone.apk': 'phone' };
const run = (hub) => publish('swarm-browser', files, { gh: hub.gh, pause: async () => {}, say: () => {}, repo: 'me/it' });
const renames = (words) => words.includes('PATCH');

test('the new files take the place of the old, and nothing else changes', async () => {
  const hub = github(OLD);
  await run(hub);
  assert.deepEqual(hub.now(), NEW);
  for (const then of hub.seen) {
    for (const name of Object.keys(OLD)) {
      // Only its name is on the way for a moment: the old file is there until all of the new ones have theirs.
      assert.ok(then[name] ?? then[`old-list.json-${name}`], `${name} was gone`);
    }
    if (then['list.json'] === NEW['list.json']) assert.ok(then['a.deb'] === NEW['a.deb'] && then['b.exe'] === NEW['b.exe'], 'the list came before its files');
  }
});

test('a release that had none of them gets them', async () => {
  const hub = github({});
  await run(hub);
  assert.deepEqual(Object.keys(hub.now()).sort(), ['a.deb', 'b.exe', 'list.json']);
});

test('GitHub may fail once at every step, before or after it did what it was asked', async () => {
  for (const when of ['before', 'after']) {
    const hub = github(OLD, (_words, tries) => (tries === 1 ? when : null));
    await run(hub);
    assert.deepEqual(hub.now(), NEW, when);
  }
});

test('an upload that fails for good leaves the old files as they were', async () => {
  const hub = github(OLD, (words) => (words[0] === 'release' ? 'before' : null));
  await assert.rejects(run(hub), /Could not upload: HTTP 500/);
  assert.deepEqual(hub.now(), OLD);
});

test('a file that did not arrive whole replaces nothing', async () => {
  const hub = github(OLD);
  const gh = (...words) => {
    const said = hub.gh(...words);
    return words[1].includes('assets?') ? JSON.stringify(JSON.parse(said).map((each) => (each.name === 'next-list.json-b.exe' ? { ...each, size: 1 } : each))) : said;
  };
  await assert.rejects(run({ gh }), /b\.exe did not arrive whole/);
  for (const [name, text] of Object.entries(OLD)) assert.equal(hub.now()[name], text);
});

test('when the names can not change hands, every old file gets its own back', async () => {
  for (const stuck of ['old-list.json-a.deb', 'a.deb', 'old-list.json-b.exe', 'b.exe', 'old-list.json-list.json', 'list.json']) {
    let broken = true;
    const hub = github(OLD, (words, tries) => {
      if (!broken || !renames(words) || words.at(-1) !== `name=${stuck}`) return null;
      // It works again once the way back begins.
      if (tries === 4) broken = false;
      return 'before';
    });
    await assert.rejects(run(hub), /as it was before/, stuck);
    for (const [name, text] of Object.entries(OLD)) assert.equal(hub.now()[name], text, `${stuck}: ${name}`);
    // And the next run clears what was left, and goes through.
    await run(hub);
    assert.deepEqual(hub.now(), NEW);
  }
});

test('wherever a run is cut off, the next one puts the old files back together before it does anything else', async () => {
  let steps = 0;
  const all = github(OLD, () => void steps++);
  await run(all);
  for (let last = 1; last < steps; last++) {
    let done = 0;
    let cut = true;
    const hub = github(OLD, (words) => (cut ? (done++ < last ? null : 'before') : (words[0] === 'release' ? 'before' : null)));
    await assert.rejects(run(hub)).catch(() => {}); // cut off while it tidies up, a run has done its work
    const list = hub.now()['list.json'];
    cut = false;
    await assert.rejects(run(hub), /Could not upload/);
    // All old, or all new: never a file that is not the one in the list.
    assert.deepEqual(hub.now(), list === NEW['list.json'] ? NEW : OLD, `cut off after ${last} of ${steps} steps`);
  }
});

test('what another set left is not touched', async () => {
  const others = { 'old-phone.json-phone.apk': 'old phone', 'next-phone.json-phone.json': 'new list' };
  const hub = github({ ...OLD, ...others });
  await run(hub);
  assert.deepEqual(hub.now(), { ...NEW, ...others });
});
