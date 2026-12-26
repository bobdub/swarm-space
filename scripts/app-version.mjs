#!/usr/bin/env node
/**
 * Gives a build of Swarm Browser a version of its own, so that installed apps can
 * tell a newer one: the first two numbers come from the app's package.json, and the
 * last is the number of the workflow run, which only ever goes up.
 *
 *   node scripts/app-version.mjs <desktop|mobile> <run number>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [app, run] = process.argv.slice(2);
if (!['desktop', 'mobile'].includes(app) || !/^[1-9]\d*$/.test(run ?? '')) {
  console.error('Usage: app-version.mjs <desktop|mobile> <run number>');
  process.exit(1);
}
const file = path.join(import.meta.dirname, '..', app, 'package.json');
const text = readFileSync(file, 'utf8');
const version = [...JSON.parse(text).version.split('.').slice(0, 2), run].join('.');
writeFileSync(file, text.replace(/("version": ")[^"]+/, `$1${version}`));
console.log(version);
