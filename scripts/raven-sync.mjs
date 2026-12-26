#!/usr/bin/env node
// Copy only reviewed, portable Raven sources from an immutable upstream commit.
// The host ship belongs to Swarm. This tool never fetches, commits, pushes, or deploys.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOTS = ['src/lib/raven/', 'src/components/brain/raven/', 'public/raven/'];
const HOST_PREFIXES = ['src/lib/raven/ship/', 'src/components/brain/raven/ship/'];
const HOST_FILES = new Set([
  'src/lib/raven/flag.ts', 'src/lib/raven/flag.test.ts',
  'src/components/brain/raven/RavenLayer.tsx', 'public/raven/LICENSE.txt',
]);
const MANIFEST = 'scripts/raven-sync.manifest.json';
const SHA = /^[a-f0-9]{40}$/;
const REPO = 'https://github.com/bobdub/the-raven.git';
const SAVE = 'src/lib/raven/save.ts';
const COMPANY = 'src/components/brain/raven/CompanyPanel.tsx';
/** The only edits Swarm makes to a shared file: what its compiler settings need, reapplied to each new version. */
const RULES = {
  [SAVE]: { name: 'es2020-error-cause-v1', edits: [[
    '  constructor(code: SaveErrorCode, message: string = code, options?: { cause?: unknown }) {\n    super(message, options)',
    '  readonly cause?: unknown\n  constructor(code: SaveErrorCode, message: string = code, options?: { cause?: unknown }) {\n    super(message)\n    if (options) this.cause = options.cause',
  ]] },
  [COMPANY]: { name: 'explicit-body-type-v1', edits: [
    ['import { useId, useState, type FormEvent } from "react"', 'import { useId, useState, type FormEvent, type ReactNode } from "react"'],
    ['  let body = null\n', '  let body: ReactNode = null\n'],
  ] },
};

/** The sources were read and compared, and what changed needs a person's decision. */
export class ReviewNeeded extends Error {}
export const REVIEW_NEEDED_EXIT = 3;

function git(dir, args, { allowFailure = false } = {}) {
  const result = spawnSync('git', ['-C', dir, ...args], { maxBuffer: 128 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString().trim()}`);
  }
  return result;
}
const out = (dir, args) => git(dir, args).stdout.toString().trim();
const protectedPath = path => HOST_FILES.has(path) || HOST_PREFIXES.some(prefix => path.startsWith(prefix));
const validPath = path => typeof path === 'string' && ROOTS.some(prefix => path.startsWith(prefix)) &&
  !path.includes('\\') && !path.split('/').some(part => !part || part === '.' || part === '..');
const equal = (a, b) => a === null || b === null ? a === b : a.equals(b);

function tree(dir, sha) {
  const entries = new Map();
  const data = git(dir, ['ls-tree', '-rz', sha, '--', ...ROOTS]).stdout.toString();
  for (const item of data.split('\0').filter(Boolean)) {
    const tab = item.indexOf('\t');
    const [mode, kind, hash] = item.slice(0, tab).split(' ');
    const path = item.slice(tab + 1);
    if (!validPath(path)) throw new Error(`Unsafe path in Git tree: ${path}`);
    entries.set(path, { mode, kind, hash });
  }
  return entries;
}
function blob(dir, entry, path) {
  if (!entry) return null;
  if (entry.kind !== 'blob' || entry.mode !== '100644') {
    throw new Error(`Manual review required: non-regular source file ${path} (${entry.mode})`);
  }
  return git(dir, ['cat-file', 'blob', entry.hash]).stdout;
}

function transform(path, content, compatibility) {
  if (content === null || !compatibility[path]) return content;
  const rule = Object.hasOwn(RULES, path) ? RULES[path] : null;
  if (!rule || compatibility[path] !== rule.name) throw new Error(`Unexpected compatibility rule: ${path}`);
  let source = content.toString('utf8');
  for (const [original, replacement] of rule.edits) {
    if (source.split(original).length !== 2) throw new Error(`Manual review required: upstream ${path} no longer matches compatibility patch`);
    source = source.replace(original, () => replacement);
  }
  return Buffer.from(source);
}

function validateManifest(manifest) {
  if (manifest.version !== 1 || manifest.upstream !== REPO || !SHA.test(manifest.baseSha)) throw new Error('Invalid Raven sync manifest or base SHA');
  if (!Array.isArray(manifest.sharedPaths) || !Array.isArray(manifest.upstreamOnlyPaths)) throw new Error('Manifest path lists missing');
  const paths = [...manifest.sharedPaths, ...manifest.upstreamOnlyPaths];
  if (new Set(paths).size !== paths.length) throw new Error('Duplicate path classification in manifest');
  for (const path of paths) if (!validPath(path) || protectedPath(path)) throw new Error(`Unsafe or Swarm-owned manifest path: ${path}`);
  // Each rule goes with its file: neither can be dropped, or a new one added, from the manifest alone.
  const needed = Object.keys(RULES).filter(path => path === SAVE || manifest.sharedPaths.includes(path));
  const given = manifest.compatibility ?? {};
  if (!manifest.sharedPaths.includes(SAVE) || Object.keys(given).length !== needed.length || needed.some(path => given[path] !== RULES[path].name)) {
    throw new Error('The explicit compatibility patches must remain in the manifest');
  }
}

function requireCommit(dir, sha) {
  if (!SHA.test(sha) || out(dir, ['rev-parse', '--verify', sha + '^{commit}']) !== sha) throw new Error('A full 40-character commit SHA is required');
}
function clean(dir) {
  if (out(dir, ['status', '--porcelain=v1', '--untracked-files=all'])) throw new Error(`Worktree must be clean: ${dir}`);
}
function dependencyChanges(upstreamDir, base, target) {
  // Swarm installs its own dependency lock. Any declared upstream dependency
  // change requires explicit integration review, even if that dependency might
  // be unused in the shared files.
  const fields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  const stable = (value) => JSON.stringify(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const old = JSON.parse(out(upstreamDir, ['show', base + ':package.json']));
  const next = JSON.parse(out(upstreamDir, ['show', target + ':package.json']));
  return fields.filter(field => stable(old[field]) !== stable(next[field]));
}

// This is a conservative preflight for new static imports, not a substitute
// for the TypeScript/build checks. Resolve only portable, allowlisted files.
function imports(content) {
  if (!content) return new Set();
  return new Set([...content.toString('utf8').matchAll(
    /\b(?:import\s*\(\s*|(?:import|export)\s+(?:[\w\s{},.*]+?\s+from\s*)?)["']([^"'\r\n]+)["']/g
  )].map(match => match[1]));
}
function addedImportErrors(path, previous, next, shared, tree, hostPackages) {
  if (!/\.[mc]?[jt]sx?$/.test(path)) return [];
  const before = imports(previous);
  const errors = [];
  for (const spec of imports(next)) {
    if (before.has(spec)) continue;
    if (spec.startsWith('.') || spec.startsWith('@/')) {
      const raw = spec.split('?')[0];
      const dest = spec.startsWith('@/') ? 'src/' + raw.slice(2) : posix.normalize(posix.join(posix.dirname(path), raw));
      const candidates = [dest, ...['.ts','.tsx','.js','.jsx','.css','.json'].map(ext => dest + ext), dest + '/index.ts', dest + '/index.tsx'];
      if (!candidates.some(candidate => shared.has(candidate) && tree.has(candidate))) errors.push(`New import outside reviewed portable paths: ${path} → ${spec}`);
      continue;
    }
    const name = spec.startsWith('@') ? spec.split('/').slice(0,2).join('/') : spec.split('/')[0];
    if (!hostPackages.has(name)) errors.push(`New import has no declared Swarm dependency: ${path} → ${spec}`);
  }
  return errors;
}

/** Return validated changes; never write during planning. */
export function planSync({ swarmDir, upstreamDir, target, manifest }) {
  validateManifest(manifest);
  clean(swarmDir);
  const swarmHead = out(swarmDir, ['rev-parse', 'HEAD']);
  requireCommit(upstreamDir, manifest.baseSha);
  requireCommit(upstreamDir, target);
  if (git(upstreamDir, ['merge-base', '--is-ancestor', manifest.baseSha, target], { allowFailure: true }).status !== 0) throw new Error('Target is not a descendant of the current Raven pin');
  const baseTree = tree(upstreamDir, manifest.baseSha);
  const incoming = tree(upstreamDir, target);
  const host = tree(swarmDir, swarmHead);
  const shared = new Set(manifest.sharedPaths);
  const excluded = new Set(manifest.upstreamOnlyPaths);
  const errors = [];
  const changes = [];
  const hostPackage = JSON.parse(out(swarmDir, ['show', swarmHead + ':package.json']));
  const hostPackages = new Set(['dependencies','devDependencies','peerDependencies','optionalDependencies'].flatMap(key => Object.keys(hostPackage[key] ?? {})));
  for (const path of [...new Set([...baseTree.keys(), ...incoming.keys()])].sort()) {
    if (!shared.has(path) && !excluded.has(path)) errors.push(`Unclassified upstream path: ${path}`);
  }
  for (const path of host.keys()) {
    if (!shared.has(path) && !protectedPath(path)) errors.push(`Unclassified Swarm path: ${path}`);
  }
  const depFields = dependencyChanges(upstreamDir, manifest.baseSha, target);
  if (depFields.length) errors.push(`Upstream dependency declarations changed: ${depFields.join(', ')}. Review the host dependency contract before importing.`);
  for (const path of [...shared].sort()) {
    try {
      const previous = transform(path, blob(upstreamDir, baseTree.get(path), path), manifest.compatibility);
      const next = transform(path, blob(upstreamDir, incoming.get(path), path), manifest.compatibility);
      const existing = blob(swarmDir, host.get(path), path);
      if (!equal(previous, existing)) errors.push(`Swarm diverged from pinned Raven source: ${path}`);
      if (previous !== null && next === null) errors.push(`Upstream removed a shared file: ${path}. Review and remove explicitly.`);
      else if (next === null) errors.push(`Manifest shared path not present in target: ${path}`);
      else if (!equal(previous, next)) {
        errors.push(...addedImportErrors(path, previous, next, shared, incoming, hostPackages));
        changes.push({ path, previous, next });
      }
    } catch (e) { errors.push(e.message); }
  }
  if (errors.length) throw new ReviewNeeded('Sync stopped before writing files:\n' + errors.map(s => ' - ' + s).join('\n'));
  return { swarmHead, target, changes };
}

function safeDestination(root, path) {
  const steps = path.split('/');
  let current = root;
  for (const part of steps) {
    current = resolve(current, part);
    // lstat also finds dangling symlinks.
    let stat;
    try { stat = lstatSync(current); } catch (e) { if (e.code !== 'ENOENT') throw e; continue; }
    if (stat.isSymbolicLink()) throw new Error(`Refusing symlink destination: ${path}`);
  }
  return current;
}

/** Apply a plan to a clean isolated branch only; nothing is committed. */
export function applySync({swarmDir, upstreamDir, target, manifest}) {
  const branch = out(swarmDir, ['branch', '--show-current']);
  if (!branch || /^(main|master)$/.test(branch)) throw new Error('Create and switch to an isolated review branch before --apply');
  // Re-plan immediately before any write; no partial changes on validation failure.
  const plan = planSync({ swarmDir, upstreamDir, target, manifest });
  const manifestFile = safeDestination(swarmDir, MANIFEST);
  const destinations = plan.changes.map(c => ({...c, file: safeDestination(swarmDir, c.path)}));
  // Git status can miss ignored files: verify actual destination bytes too.
  for (const c of destinations) {
    const actual = existsSync(c.file) ? readFileSync(c.file) : null;
    if (!equal(actual, c.previous)) throw new Error(`Destination contents differ from the pinned source: ${c.path}`);
  }
  if (target === manifest.baseSha) return plan;
  const originalManifest = readFileSync(manifestFile);
  const applied = [];
  try {
    for (const c of destinations) {
      mkdirSync(dirname(c.file), { recursive: true });
      applied.push(c);
      writeFileSync(c.file, c.next);
    }
    writeFileSync(manifestFile, JSON.stringify({...manifest, baseSha: target}, null, 2) + '\n');
  } catch (error) {
    // Restore the reviewed bytes in this isolated branch if a write fails.
    for (const c of applied.reverse()) {
      if (c.previous === null) { if (existsSync(c.file)) unlinkSync(c.file); }
      else writeFileSync(c.file, c.previous);
    }
    writeFileSync(manifestFile, originalManifest);
    throw error;
  }
  return plan;
}

function main(args) {
  let upstreamDir, target, apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--upstream') upstreamDir = resolve(args[++i]);
    else if (args[i] === '--target') target = args[++i];
    else if (args[i] === '--apply') apply = true;
    else throw new Error('Unknown option: ' + args[i]);
  }
  if (!upstreamDir || !SHA.test(target ?? '')) throw new Error('Usage: node scripts/raven-sync.mjs --upstream /path/to/the-raven --target FULL_COMMIT_SHA [--apply]');
  const swarmDir = out(process.cwd(), ['rev-parse', '--show-toplevel']);
  const manifest = JSON.parse(readFileSync(resolve(swarmDir, MANIFEST), 'utf8'));
  if (out(upstreamDir, ['config', '--get', 'remote.origin.url']) !== REPO) throw new Error('Upstream clone must have the canonical Raven repository as origin');
  // Require a reviewed commit on upstream main rather than arbitrary PR code.
  const main = out(upstreamDir, ['rev-parse', '--verify', 'refs/remotes/origin/main']);
  requireCommit(upstreamDir, target);
  if (git(upstreamDir, ['merge-base', '--is-ancestor', target, main], {allowFailure:true}).status !== 0) throw new Error('Target is not on the fetched upstream main branch');
  const plan = (apply ? applySync : planSync)({swarmDir, upstreamDir, target, manifest});
  console.log(`${apply ? 'Imported' : 'Would import'} ${plan.changes.length} file(s), ${manifest.baseSha} → ${target}`);
  for (const change of plan.changes) console.log(`  ${change.previous ? 'M' : 'A'} ${change.path}`);
  console.log(apply ? 'Review the diff and run Swarm checks before opening a draft PR. Nothing was committed or pushed.' : 'Dry run only; nothing written.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(e.message);
    process.exitCode = e instanceof ReviewNeeded ? REVIEW_NEEDED_EXIT : 1;
  }
}
