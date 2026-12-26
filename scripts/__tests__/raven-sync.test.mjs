import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { planSync, applySync, ReviewNeeded } from '../raven-sync.mjs';

const save = 'src/lib/raven/save.ts', shared = 'src/lib/raven/voyage.ts', ship = 'src/lib/raven/ship/flight.ts';
const saveUpstream = `export class SaveError extends Error {
  readonly code: SaveErrorCode
  constructor(code: SaveErrorCode, message: string = code, options?: { cause?: unknown }) {
    super(message, options)
    this.code = code
  }
}
`;
const saveSwarm = saveUpstream.replace('  constructor(', '  readonly cause?: unknown\n  constructor(').replace('super(message, options)', 'super(message)\n    if (options) this.cause = options.cause');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], {encoding:'utf8', stdio:['ignore','pipe','pipe']}).trim();
const write = (dir, path, content) => {let f=join(dir,path);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,content);};
const read = (dir,path) => readFileSync(join(dir,path),'utf8');
const commit = (dir,msg) => {git(dir,'add','-A');git(dir,'commit','-m',msg);return git(dir,'rev-parse','HEAD');};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'raven-sync-test-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const upstreamDir = join(root,'upstream'), swarmDir = join(root,'swarm');
  for (const dir of [upstreamDir,swarmDir]) {
    mkdirSync(dir);git(dir,'init','-b','main');git(dir,'config','user.name','Raven test');git(dir,'config','user.email','raven-test@example.invalid');
    write(dir,'package.json',JSON.stringify({dependencies:{react:'19'}}));
    write(dir,shared,'export const voyage = 1;\n');
  }
  write(upstreamDir,save,saveUpstream);const baseSha = commit(upstreamDir,'base');
  const manifest = {version:1,upstream:'https://github.com/bobdub/the-raven.git',baseSha,sharedPaths:[save,shared],upstreamOnlyPaths:[],compatibility:{[save]:'es2020-error-cause-v1'}};
  write(swarmDir,save,saveSwarm);write(swarmDir,ship,'host-owned ship');write(swarmDir,'src/components/brain/raven/RavenLayer.tsx','host layer');
  write(swarmDir,'scripts/raven-sync.manifest.json',JSON.stringify(manifest));commit(swarmDir,'host');git(swarmDir,'switch','-c','review/sync');
  const target = (path,content) => {write(upstreamDir,path,content);return commit(upstreamDir,'upstream change');};
  return {root, upstreamDir,swarmDir,manifest,target};
}
test('dry-run then apply only reviewed paths; ship and compatibility stay intact',t=>{
  const f=fixture(t), target=f.target(shared,'export const voyage = 2;\n');
  let plan=planSync({...f,target});assert.equal(plan.changes.length,1);
  assert.equal(read(f.swarmDir,shared),'export const voyage = 1;\n');
  applySync({...f,target});
  assert.equal(read(f.swarmDir,ship),'host-owned ship');
  assert.equal(read(f.swarmDir,'src/components/brain/raven/RavenLayer.tsx'),'host layer');
  assert.equal(read(f.swarmDir,save),saveSwarm);
  assert.equal(read(f.swarmDir,shared),'export const voyage = 2;\n');
  assert.equal(JSON.parse(read(f.swarmDir,'scripts/raven-sync.manifest.json')).baseSha,target);
});
test('compatibility patch is reapplied to new SaveError source',t=>{
  const f=fixture(t), target=f.target(save,saveUpstream+'// upstream improvement\n');
  applySync({...f,target});assert.equal(read(f.swarmDir,save),saveSwarm+'// upstream improvement\n');
});
test('the company panel keeps its own compiler edit, and neither can be dropped',t=>{
  const f=fixture(t), company='src/components/brain/raven/CompanyPanel.tsx';
  const upstream='import { useId, useState, type FormEvent } from "react"\n  let body = null\n';
  const swarm='import { useId, useState, type FormEvent, type ReactNode } from "react"\n  let body: ReactNode = null\n';
  const baseSha=f.target(company,upstream), manifest={...f.manifest,baseSha,sharedPaths:[...f.manifest.sharedPaths,company]};
  write(f.swarmDir,company,swarm);commit(f.swarmDir,'company panel');
  assert.throws(()=>planSync({...f,manifest,target:baseSha}),/compatibility patches must remain/);
  manifest.compatibility={...manifest.compatibility,[company]:'explicit-body-type-v1'};
  const target=f.target(company,upstream+'// newer\n');
  applySync({...f,manifest,target});assert.equal(read(f.swarmDir,company),swarm+'// newer\n');
  commit(f.swarmDir,'synced');manifest.baseSha=target;
  const moved=f.target(company,'const body = null\n');
  assert.throws(()=>planSync({...f,manifest,target:moved}),/no longer matches compatibility patch/);
});
test('host drift stops entire sync before touching even an unrelated source',t=>{
  const f=fixture(t), target=f.target(shared,'export const voyage = 2;\n');
  write(f.swarmDir,save,saveSwarm+'// local edit');commit(f.swarmDir,'local edit');
  assert.throws(()=>applySync({...f,target}),/Swarm diverged.*save\.ts/);
  assert.equal(read(f.swarmDir,shared),'export const voyage = 1;\n');
});
test('new unclassified upstream paths and imports fail closed',t=>{
  const f=fixture(t), helper='src/lib/raven/new-helper.ts';
  write(f.upstreamDir,helper,'export const x=1;');
  const target=f.target(shared,'import { x } from "./new-helper";\nexport const voyage = x;\n');
  assert.throws(()=>applySync({...f,target}),/Unclassified upstream path.*new-helper/);
  assert.equal(git(f.swarmDir,'status','--porcelain'),'');
  // Explicitly reviewed path classification is required to allow a new dependency.
  f.manifest.sharedPaths.push(helper);write(f.swarmDir,'scripts/raven-sync.manifest.json',JSON.stringify(f.manifest));commit(f.swarmDir,'review helper');
  assert.equal(planSync({...f,target}).changes.length,2);
  applySync({...f,target});assert.equal(read(f.swarmDir,helper),'export const x=1;');
});
test('new imports outside the portable scope and package changes stop',t=>{
  const f=fixture(t);let target=f.target(shared,'import { x } from "../../outside";\nexport const voyage = x;\n');
  assert.throws(()=>planSync({...f,target}),/New import outside reviewed portable paths/);
  target=f.target('package.json',JSON.stringify({dependencies:{react:'19',newPackage:'1'}}));
  assert.throws(()=>planSync({...f,target}),/Upstream dependency declarations changed/);
});
test('manifest cannot classify a ship path and apply refuses main',t=>{
  const f=fixture(t), target=f.target(shared,'export const voyage = 2;\n');
  f.manifest.sharedPaths.push(ship);assert.throws(()=>planSync({...f,target}),/Swarm-owned manifest path/);
  f.manifest.sharedPaths.pop();git(f.swarmDir,'switch','main');
  assert.throws(()=>applySync({...f,target}),/isolated review branch/);
});
test('dirty target and missing compatibility anchor fail without writing',t=>{
  const f=fixture(t), target=f.target(save,saveUpstream.replace('super(message, options)','super(message)'));
  assert.throws(()=>planSync({...f,target}),/no longer matches compatibility patch/);
  write(f.swarmDir,shared,'unsaved');assert.throws(()=>planSync({...f,target}),/Worktree must be clean/);
});
test('changes that need a decision are told apart from real faults',t=>{
  const f=fixture(t), target=f.target('src/lib/raven/new.ts','export {};\n');
  assert.throws(()=>planSync({...f,target}),ReviewNeeded);
  assert.throws(()=>planSync({...f,target:'0'.repeat(40)}),e=>!(e instanceof ReviewNeeded));
});
