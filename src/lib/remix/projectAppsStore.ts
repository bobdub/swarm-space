/**
 * projectAppsStore — a project's App Store: outside sites and creations its
 * people promote, as a link or as an embed opened in the builder panel.
 *
 * Two kinds of signed record, both checked by every peer against the project's
 * owner as this device knows it:
 *
 *   • Access: who the owner lets add apps. Only the owner signs it; the newest
 *     wins, so permission can be given or taken away at any time.
 *   • App: one listing, signed by whoever added it. The owner may also sign
 *     its removal. A removal is final (app ids are random, never reused).
 *
 * Taking permission away leaves the person's apps listed: the owner's access
 * record names, by signature, the ones that were there (`kept`). Whatever the
 * person signs afterwards counts for nothing, even if they backdate it, and
 * every peer agrees no matter in which order the records arrive.
 *
 * Records only travel through `projectAppsBridge`.
 */
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import { signWithIdentity, signedByOwner } from '@/lib/world/landClaimsStore';

const STORAGE_KEY = 'brain-project-apps-v1';
const FUTURE_SLACK_MS = 5 * 60_000;
export const MAX_APP_NAME = 40;
export const MAX_APP_DESCRIPTION = 160;
export const MAX_APP_URL = 1000;
/** Listed apps per project. */
export const MAX_PROJECT_APPS = 60;
/** Held records per project, removals included. */
const MAX_RECORDS = 240;
const MAX_EDITORS = 200;

export type ProjectAppMode = 'link' | 'embed';

interface Signed {
  signerPublicKey: string;
  signature: string;
}

export interface ProjectAppAccess extends Signed {
  projectId: string;
  ownerId: string;
  /** User ids, besides the owner, who may add apps. */
  editors: string[];
  /** Signatures of apps that stay listed though their author lost permission. */
  kept: string[];
  updatedAt: number;
}

export interface ProjectApp extends Signed {
  projectId: string;
  appId: string;
  addedBy: string;
  name: string;
  description: string;
  url: string;
  mode: ProjectAppMode;
  createdAt: number;
  updatedAt: number;
  removed: boolean;
  /** The author, or the owner for a removal. */
  signerId: string;
}

export interface ProjectAppsBundle {
  projectId: string;
  access?: ProjectAppAccess;
  apps: ProjectApp[];
}

export interface ProjectAppInput {
  name: string;
  description: string;
  url: string;
  mode: ProjectAppMode;
}

export type ProjectAppResult = { ok: true } | { ok: false; reason: string };

interface ProjectShelf {
  access?: ProjectAppAccess;
  apps: Map<string, ProjectApp>;
}

const shelves = new Map<string, ProjectShelf>();
const listeners = new Set<() => void>();
let gossip: ((bundle: ProjectAppsBundle) => void) | null = null;
let hydrated = false;
let version = 0;

const appKey = (a: Pick<ProjectApp, 'addedBy' | 'appId'>) => `${a.addedBy}:${a.appId}`;

// ── Addresses ───────────────────────────────────────────────────────────

/** A full https address, or null. A bare "example.com" gets its https://. */
export function normalizeAppUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return null;
    return url.href.length <= MAX_APP_URL ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Sandbox for an embedded app. It never gets to move the Swarm Space tab. A
 * site served from our own origin (another page of the same host) would share
 * this app's storage and keys, so it runs with an origin of its own.
 */
export function appSandbox(url: string, ownOrigin: string = window.location.origin): string {
  const base = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-pointer-lock allow-downloads';
  return new URL(url).origin === ownOrigin ? base : `${base} allow-same-origin`;
}

const escapeAttribute = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The page an embed runs in: the app's frame, held to the app's own site by a
 * frame-src policy. The sandbox is set once from the address, so without this
 * a site could redirect its frame to a page on our origin and keep
 * allow-same-origin there. The browser applies the policy to every redirect
 * and later navigation of the frame.
 */
export function appFrameDocument(url: string, title: string, ownOrigin: string = window.location.origin): string {
  const site = new URL(url);
  // A site may move its visitors between its bare and www. address.
  const twin = new URL(url);
  twin.host = site.host.startsWith('www.') ? site.host.slice(4) : `www.${site.host}`;
  const sources = [site.origin, ...(twin.origin === ownOrigin ? [] : [twin.origin])].join(' ');
  return `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${escapeAttribute(sources)}">`
    + '<style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style>'
    + `<iframe src="${escapeAttribute(url)}" title="${escapeAttribute(title)}" sandbox="${appSandbox(url, ownOrigin)}" allow="autoplay; fullscreen; gamepad" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

// ── Shape and signatures ────────────────────────────────────────────────

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isTextList = (v: unknown, max: number, length: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((s) => isText(s, length));

function readAccess(v: unknown): ProjectAppAccess | null {
  const a = v as ProjectAppAccess | null;
  if (!a || typeof a !== 'object' || !isText(a.projectId, 200) || !isText(a.ownerId, 200)
    || !isTextList(a.editors, MAX_EDITORS, 200) || !isTextList(a.kept, MAX_RECORDS, 1024)
    || !isTime(a.updatedAt) || !isText(a.signerPublicKey, 1024) || !isText(a.signature, 1024)) return null;
  return {
    projectId: a.projectId, ownerId: a.ownerId, editors: a.editors, kept: a.kept, updatedAt: a.updatedAt,
    signerPublicKey: a.signerPublicKey, signature: a.signature,
  };
}

function readApp(v: unknown): ProjectApp | null {
  const a = v as ProjectApp | null;
  if (!a || typeof a !== 'object' || !isText(a.projectId, 200) || !isText(a.appId, 64) || !isText(a.addedBy, 200)
    || !isText(a.name, MAX_APP_NAME) || typeof a.description !== 'string' || a.description.length > MAX_APP_DESCRIPTION
    || !isText(a.url, MAX_APP_URL) || normalizeAppUrl(a.url) !== a.url || (a.mode !== 'link' && a.mode !== 'embed')
    || !isTime(a.createdAt) || !isTime(a.updatedAt) || typeof a.removed !== 'boolean'
    || !isText(a.signerId, 200) || (a.signerId !== a.addedBy && !a.removed)
    || !isText(a.signerPublicKey, 1024) || !isText(a.signature, 1024)) return null;
  return {
    projectId: a.projectId, appId: a.appId, addedBy: a.addedBy, name: a.name, description: a.description,
    url: a.url, mode: a.mode, createdAt: a.createdAt, updatedAt: a.updatedAt, removed: a.removed,
    signerId: a.signerId, signerPublicKey: a.signerPublicKey, signature: a.signature,
  };
}

function signingBytes(type: 'project_app' | 'project_app_access', record: object): Uint8Array {
  const { signature: _s, signerPublicKey: _k, ...rest } = record as Partial<Signed>;
  return canonicalJsonBytes({ type, ...rest });
}

async function sign<T extends object>(
  type: 'project_app' | 'project_app_access', signerId: string, record: T,
): Promise<(T & Signed) | null> {
  const user = getCurrentUser();
  if (!user?.publicKey || user.id !== signerId) return null;
  const key = await getCachedPrivateKey().catch(() => null);
  if (!key) return null;
  const bytes = signingBytes(type, record);
  const signature = await signWithIdentity(bytes, key);
  // Never publish what peers would refuse.
  if (!(await signedByOwner(bytes, signature, user.publicKey, signerId))) return null;
  return { ...record, signerPublicKey: user.publicKey, signature };
}

// ── Rules ───────────────────────────────────────────────────────────────

function accessOf(shelf: ProjectShelf | undefined, ownerId: string): ProjectAppAccess | undefined {
  return shelf?.access?.ownerId === ownerId ? shelf.access : undefined;
}

function isAllowed(app: ProjectApp, access: ProjectAppAccess | undefined, ownerId: string): boolean {
  if (app.signerId === ownerId) return true;
  if (app.signerId !== app.addedBy || !access) return false;
  return access.editors.includes(app.addedBy) || access.kept.includes(app.signature);
}

/** Does `a` replace `b` for the same app? Permitted first, then removals, then the newest. */
function appBeats(a: ProjectApp, b: ProjectApp, access: ProjectAppAccess | undefined, ownerId: string): boolean {
  const allowed = Number(isAllowed(a, access, ownerId)) - Number(isAllowed(b, access, ownerId));
  if (allowed !== 0) return allowed > 0;
  if (a.removed !== b.removed) return a.removed;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return a.signature > b.signature;
}

function accessBeats(a: ProjectAppAccess, b: ProjectAppAccess | undefined): boolean {
  if (!b) return true;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return a.signature > b.signature;
}

// ── Storage ─────────────────────────────────────────────────────────────

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as ProjectAppsBundle[];
    if (!Array.isArray(list)) return;
    // Verified when they arrived; shape-check only.
    for (const b of list) {
      if (!isText(b?.projectId, 200)) continue;
      const shelf: ProjectShelf = { access: readAccess(b.access) ?? undefined, apps: new Map() };
      for (const raw of Array.isArray(b.apps) ? b.apps : []) {
        const app = readApp(raw);
        if (app) shelf.apps.set(appKey(app), app);
      }
      shelves.set(b.projectId, shelf);
    }
  } catch { /* storage blocked or corrupt */ }
}

function shelfFor(projectId: string): ProjectShelf {
  hydrate();
  let shelf = shelves.get(projectId);
  if (!shelf) { shelf = { apps: new Map() }; shelves.set(projectId, shelf); }
  return shelf;
}

function changed(): void {
  version += 1;
  try {
    const all = [...shelves.keys()].map((id) => projectAppsBundle(id)).filter((b) => b.access || b.apps.length > 0);
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch { /* storage blocked or full */ }
  for (const fn of listeners) fn();
}

/** Store an app that passed its checks. False when it loses, or the shelf is full. */
function shelve(shelf: ProjectShelf, app: ProjectApp, ownerId: string): boolean {
  const access = accessOf(shelf, ownerId);
  if (!isAllowed(app, access, ownerId)) return false;
  const key = appKey(app);
  const prev = shelf.apps.get(key);
  if (prev && (prev.signature === app.signature || !appBeats(app, prev, access, ownerId))) return false;
  if (!prev && shelf.apps.size >= MAX_RECORDS) {
    // Make room from what no longer counts; never from what does.
    const dead = [...shelf.apps].find(([, a]) => !isAllowed(a, access, ownerId));
    if (!dead) return false;
    shelf.apps.delete(dead[0]);
  }
  shelf.apps.set(key, app);
  return true;
}

// ── Reading ─────────────────────────────────────────────────────────────

export function subscribeProjectApps(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function projectAppsVersion(): number {
  hydrate();
  return version;
}

/** The apps on show, oldest first. */
export function listProjectApps(projectId: string, ownerId: string): ProjectApp[] {
  hydrate();
  const shelf = shelves.get(projectId);
  if (!shelf) return [];
  const access = accessOf(shelf, ownerId);
  return [...shelf.apps.values()]
    .filter((a) => !a.removed && isAllowed(a, access, ownerId))
    .sort((a, b) => a.createdAt - b.createdAt || (a.appId < b.appId ? -1 : 1));
}

/** Everyone but the owner who may add apps. */
export function listAppEditors(projectId: string, ownerId: string): string[] {
  hydrate();
  return accessOf(shelves.get(projectId), ownerId)?.editors ?? [];
}

export function canAddApps(projectId: string, ownerId: string, userId: string | null | undefined): boolean {
  return !!userId && (userId === ownerId || listAppEditors(projectId, ownerId).includes(userId));
}

/** Everything held for a project, to hand to a peer. */
export function projectAppsBundle(projectId: string): ProjectAppsBundle {
  hydrate();
  const shelf = shelves.get(projectId);
  return {
    projectId,
    ...(shelf?.access ? { access: shelf.access } : null),
    apps: shelf ? [...shelf.apps.values()] : [],
  };
}

// ── Changing ────────────────────────────────────────────────────────────

export function attachProjectAppsGossip(fn: ((bundle: ProjectAppsBundle) => void) | null): void {
  gossip = fn;
}

const LOCKED: ProjectAppResult = { ok: false, reason: 'Unlock your account to change the App Store.' };
const NOT_ALLOWED: ProjectAppResult = { ok: false, reason: 'Only the project owner and people they allow can add apps.' };

/** An app always travels with the access record that permits it. */
function announce(projectId: string, apps: ProjectApp[]): void {
  const access = shelves.get(projectId)?.access;
  gossip?.({ projectId, ...(access ? { access } : null), apps });
}

/** Add an app, or edit one you added (`existing`). */
export async function saveProjectApp(
  project: { id: string; owner: string }, input: ProjectAppInput, existing?: ProjectApp, now = Date.now(),
): Promise<ProjectAppResult> {
  const me = getCurrentUser()?.id;
  if (!me || !canAddApps(project.id, project.owner, me)) return NOT_ALLOWED;
  if (existing && existing.addedBy !== me) return { ok: false, reason: 'Only the person who added an app can edit it.' };
  const name = input.name.trim().slice(0, MAX_APP_NAME);
  const url = normalizeAppUrl(input.url);
  if (!name) return { ok: false, reason: 'Give the app a name.' };
  if (!url) return { ok: false, reason: 'Enter a full web address that starts with https://.' };
  if (!existing && listProjectApps(project.id, project.owner).length >= MAX_PROJECT_APPS) {
    return { ok: false, reason: `This App Store is full (${MAX_PROJECT_APPS} apps).` };
  }
  const signed = await sign('project_app', me, {
    projectId: project.id,
    appId: existing?.appId ?? crypto.randomUUID(),
    addedBy: me,
    name,
    description: input.description.trim().slice(0, MAX_APP_DESCRIPTION),
    url,
    mode: input.mode,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing ? Math.max(now, existing.updatedAt + 1) : now,
    removed: false,
    signerId: me,
  });
  if (!signed) return LOCKED;
  // Checked again on shelving: permission may have been taken away while signing.
  if (!shelve(shelfFor(project.id), signed, project.owner)) return { ok: false, reason: 'This app could not be saved. It may have been removed.' };
  changed();
  announce(project.id, [signed]);
  return { ok: true };
}

/** Take an app out: the owner any app, others their own while they have permission. */
export async function removeProjectApp(
  project: { id: string; owner: string }, app: ProjectApp, now = Date.now(),
): Promise<ProjectAppResult> {
  const me = getCurrentUser()?.id;
  if (!me || (me !== project.owner && (me !== app.addedBy || !canAddApps(project.id, project.owner, me)))) return NOT_ALLOWED;
  const { signature: _s, signerPublicKey: _k, ...rest } = app;
  const signed = await sign('project_app', me, {
    ...rest, removed: true, signerId: me, updatedAt: Math.max(now, app.updatedAt + 1),
  });
  if (!signed) return LOCKED;
  if (!shelve(shelfFor(project.id), signed, project.owner)) return { ok: false, reason: 'This app could not be removed.' };
  changed();
  announce(project.id, [signed]);
  return { ok: true };
}

/** Owner only: let someone add apps, or stop them. Their listed apps stay. */
export async function setAppEditor(
  project: { id: string; owner: string }, userId: string, allowed: boolean, now = Date.now(),
): Promise<ProjectAppResult> {
  if (getCurrentUser()?.id !== project.owner) return { ok: false, reason: 'Only the project owner can change who adds apps.' };
  const shelf = shelfFor(project.id);
  const before = accessOf(shelf, project.owner);
  if (userId === project.owner || (before?.editors.includes(userId) ?? false) === allowed) return { ok: true };
  const editors = allowed ? [...(before?.editors ?? []), userId] : (before?.editors ?? []).filter((id) => id !== userId);
  if (editors.length > MAX_EDITORS) return { ok: false, reason: `At most ${MAX_EDITORS} people can add apps.` };
  // Name every app on show whose author is not (or no longer) an editor. What
  // the last record kept stays too: this device may not hold all of it.
  const showing = listProjectApps(project.id, project.owner)
    .filter((a) => a.addedBy !== project.owner && !editors.includes(a.addedBy))
    .map((a) => a.signature);
  const kept = [...new Set([...showing, ...(before?.kept ?? [])])].slice(0, MAX_RECORDS);
  const signed = await sign('project_app_access', project.owner, {
    projectId: project.id, ownerId: project.owner, editors, kept,
    updatedAt: Math.max(now, (before?.updatedAt ?? 0) + 1),
  });
  if (!signed) return LOCKED;
  if (accessOf(shelf, project.owner)?.signature !== before?.signature) {
    return { ok: false, reason: 'Permissions just changed. Try again.' };
  }
  shelf.access = signed;
  changed();
  gossip?.(projectAppsBundle(project.id));
  return { ok: true };
}

/**
 * Records from a peer, for a project this device knows is owned by `ownerId`.
 * What was new is passed on; returns whether anything was.
 */
export async function acceptProjectApps(payload: unknown, ownerId: string, now = Date.now()): Promise<boolean> {
  const bundle = payload as ProjectAppsBundle | null;
  if (!bundle || !isText(bundle.projectId, 200) || !Array.isArray(bundle.apps) || bundle.apps.length > MAX_RECORDS) return false;
  const { projectId } = bundle;
  const shelf = shelfFor(projectId);
  let newAccess = false;

  const access = readAccess(bundle.access);
  if (access && access.projectId === projectId && access.ownerId === ownerId && access.updatedAt <= now + FUTURE_SLACK_MS
    && accessBeats(access, accessOf(shelf, ownerId))
    && await signedByOwner(signingBytes('project_app_access', access), access.signature, access.signerPublicKey, ownerId)
    && accessBeats(access, accessOf(shelf, ownerId))) {
    shelf.access = access;
    newAccess = true;
  }

  const fresh: ProjectApp[] = [];
  for (const raw of bundle.apps) {
    const app = readApp(raw);
    if (!app || app.projectId !== projectId || app.updatedAt > now + FUTURE_SLACK_MS) continue;
    if (shelf.apps.get(appKey(app))?.signature === app.signature) continue;
    if (!isAllowed(app, accessOf(shelf, ownerId), ownerId)) continue;
    if (!(await signedByOwner(signingBytes('project_app', app), app.signature, app.signerPublicKey, app.signerId))) continue;
    if (shelve(shelf, app, ownerId)) fresh.push(app);
  }
  if (!newAccess && fresh.length === 0) return false;
  changed();
  if (newAccess) gossip?.(projectAppsBundle(projectId));
  else announce(projectId, fresh);
  return true;
}

/** Test hook. */
export function _resetProjectAppsForTest(clearStorage = true): void {
  shelves.clear();
  gossip = null;
  hydrated = false;
  if (clearStorage) globalThis.localStorage?.removeItem(STORAGE_KEY);
}
