/**
 * The page owner's side of HotBox Shares: the open shares, what they allow,
 * and a page's earlier versions.
 *
 * A share is a row that exists only while it counts. Expiry, Revoke and
 * Decline delete it, so nothing is left that could come back to life. Every
 * edit checks its share and writes its page in one database transaction, so
 * an edit can't slip in behind a Revoke, whichever tab it was pressed in.
 *
 * Time is this device's own clock: peers can nudge the network clock, and a
 * bot must not be able to stretch its own grant.
 */
import { getCurrentUser } from '@/lib/auth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { settleEditors, tellSiteWork } from '@/lib/sites/draftChanges';
import { siteBytes, SITE_MAX_BYTES, SITE_TITLE_MAX, type SiteContent } from '@/lib/sites/siteDocument';
import { contentText, hashBytes } from '@/lib/sites/siteRecord';
import { asDraft, done, DRAFTS, dropDraft, openSiteDrafts, SHARES, VERSIONS, versionsOf, type SiteDraft, type StoredDraft } from '@/lib/sites/siteDrafts';
import { canonicalJson } from '@/lib/utils/canonicalJson';
import { HOTBOX_MAX_MS } from './hotboxInvite';
import {
  cleanBotName, cleanNote, cleanTask, grantCovers, randomHex, signGrant,
  type BotTask, type CallReply, type Changes, type HotBoxGrant, type ShareTask, type Standing,
} from './hotboxWire';

export interface HotBoxShare {
  id: string;
  /** The account whose page it is. */
  owner: string;
  draftId: string;
  secret: string;
  createdAt: number;
  expiresAt: number;
  /** A bot that asked and waits for an answer. */
  request?: { bot: string; name: string; at: number };
  grant?: HotBoxGrant;
  /** The member's own bot this page was lent to over their link (`lib/agents/`), with no invite. */
  agent?: string;
  /** What they asked it for, as older bot scripts read it: the start of the first task. */
  ask?: string;
  /** What the owner wants done, oldest first. They stay on this device, like the share. */
  tasks?: ShareTask[];
  edits: number;
  lastEditAt?: number;
}

export type ListedShare = HotBoxShare & { pageTitle: string };

/** One kept state of a page. `seq` counts up, so it is also the order. */
export interface PageVersion {
  seq: number;
  owner: string;
  draftId: string;
  at: number;
  by: 'you' | 'bot';
  botName?: string;
  note?: string;
  content: SiteContent;
}

/** Counted apart, so a busy bot can't push out what the owner wrote. */
export const VERSIONS_KEPT = { you: 40, bot: 60 } as const;
const MAX_SHARES = 20;
export const MAX_TASKS = 30;

const PARTS = ['title', 'html', 'css', 'js'] as const;
const same = (a: SiteContent, b: SiteContent) => contentText(a) === contentText(b);
const sharesChanged = () => tellSiteWork({ kind: 'shares' });
const draftChanged = (owner: string, id: string) => tellSiteWork({ kind: 'draft', owner, id });

export const isOpen = (share: Pick<HotBoxShare, 'expiresAt'>, now = Date.now()): boolean => now < share.expiresAt;

/** The signed-in member's id. Guests keep no shares. */
export function hotBoxOwner(): string | null {
  const user = getCurrentUser();
  return user && canUseMemberFeatures(user) ? user.id : null;
}

export const pageVersion = async (content: SiteContent): Promise<string> =>
  (await hashBytes(new TextEncoder().encode(contentText(content)))).slice(0, 16);

const get = <T>(store: IDBObjectStore, key: IDBValidKey) => store.get(key) as IDBRequest<T | undefined>;

/** One transaction over shares, drafts and versions. `work` must only wait on its requests. */
async function change(work: (stores: { shares: IDBObjectStore; drafts: IDBObjectStore; versions: IDBObjectStore }) => void): Promise<void> {
  const tx = (await openSiteDrafts()).transaction([SHARES, DRAFTS, VERSIONS], 'readwrite');
  work({ shares: tx.objectStore(SHARES), drafts: tx.objectStore(DRAFTS), versions: tx.objectStore(VERSIONS) });
  await done(tx);
}

async function allShares(): Promise<HotBoxShare[]> {
  const db = await openSiteDrafts();
  return new Promise((resolve, reject) => {
    const all = db.transaction(SHARES).objectStore(SHARES).getAll();
    all.onsuccess = () => resolve(all.result as HotBoxShare[]);
    all.onerror = () => reject(all.error);
  });
}

// ── Shares ───────────────────────────────────────────────────────────────

export const createShare = (draftId: string, durationMs: number): Promise<HotBoxShare> => addShare(draftId, durationMs);

/** Lend a page to the member's own paired bot: one press is the invite and the approval. */
export const lendToAgent = (draftId: string, durationMs: number, to: { bot: string; name: string; key: string; ask: string }): Promise<HotBoxShare> =>
  addShare(draftId, durationMs, async (share) => {
    const grant = await signGrant(share.owner, {
      share: share.id, page: draftId, bot: to.key, botName: to.name, expiresAt: share.expiresAt,
    });
    if (!grant) throw new Error('Unlock your wallet first: your key signs what the bot may do.');
    const first = cleanTask(to.ask);
    return {
      ...share, grant, agent: to.bot, ask: cleanNote(to.ask),
      ...(first && { tasks: [{ id: crypto.randomUUID(), text: first, at: share.createdAt }] }),
    };
  });

/** The pages lent to one session of a member's bot, newest first. */
export const agentShares = async (bot: string, key: string): Promise<ListedShare[]> =>
  (await listShares()).filter((share) => share.agent === bot && share.grant?.bot === key);

/** End the pages lent to a bot, but for those of the session with `exceptKey`. */
export async function endAgentShares(bot: string, exceptKey?: string): Promise<void> {
  const ending = (await allShares()).filter((share) => share.agent === bot && share.grant?.bot !== exceptKey);
  if (!ending.length) return;
  await change(({ shares }) => { for (const { id } of ending) shares.delete(id); });
  sharesChanged();
}

async function addShare(draftId: string, durationMs: number, complete?: (share: HotBoxShare) => Promise<HotBoxShare>): Promise<HotBoxShare> {
  const owner = hotBoxOwner();
  if (!owner) throw new Error('Sign in with an account to share a page.');
  if (!(durationMs > 0 && durationMs <= HOTBOX_MAX_MS)) throw new Error('Choose how long the invite lasts.');
  if ((await listShares()).length >= MAX_SHARES) throw new Error(`You can have ${MAX_SHARES} open shares. Revoke one first.`);
  await settleEditors();
  const now = Date.now();
  const bare: HotBoxShare = {
    id: crypto.randomUUID(), owner, draftId, secret: randomHex(32), createdAt: now, expiresAt: now + durationMs, edits: 0,
  };
  const share = complete ? await complete(bare) : bare;
  let found = false;
  await change(({ shares, drafts }) => {
    const draft = get<StoredDraft>(drafts, [owner, draftId]);
    draft.onsuccess = () => {
      found = !!draft.result;
      if (found) shares.add(share);
    };
  });
  if (!found) throw new Error('This page is not saved on this device yet. Change something in it first.');
  sharesChanged();
  return share;
}

/** The signed-in member's open shares, newest first. */
export async function listShares(): Promise<ListedShare[]> {
  const owner = hotBoxOwner();
  if (!owner) return [];
  const mine = (await allShares()).filter((share) => share.owner === owner && isOpen(share));
  if (!mine.length) return [];
  const db = await openSiteDrafts();
  const titles = await Promise.all(mine.map((share) => new Promise<string>((resolve, reject) => {
    const draft = get<StoredDraft>(db.transaction(DRAFTS).objectStore(DRAFTS), [owner, share.draftId]);
    draft.onsuccess = () => resolve(draft.result?.content.title.trim() || draft.result?.name || 'Untitled site');
    draft.onerror = () => reject(draft.error);
  })));
  return mine.map((share, i) => ({ ...share, pageTitle: titles[i] })).sort((a, b) => b.createdAt - a.createdAt);
}

/** An open share of the signed-in member's, read afresh. */
export async function openShare(id: unknown): Promise<HotBoxShare | null> {
  const owner = hotBoxOwner();
  if (!owner || typeof id !== 'string') return null;
  const db = await openSiteDrafts();
  const share = await new Promise<HotBoxShare | undefined>((resolve, reject) => {
    const found = get<HotBoxShare>(db.transaction(SHARES).objectStore(SHARES), id);
    found.onsuccess = () => resolve(found.result);
    found.onerror = () => reject(found.error);
  });
  return share && share.owner === owner && isOpen(share) ? share : null;
}

/** Revoke, or decline, or simply over: from here on the share grants nothing. */
export async function endShare(id: string): Promise<void> {
  await change(({ shares }) => { shares.delete(id); });
  sharesChanged();
}

/** Deletes what has run out. Returns when the next open share does. */
export async function sweepShares(): Promise<number | null> {
  const now = Date.now();
  const all = await allShares();
  const over = all.filter((share) => !isOpen(share, now));
  if (over.length) {
    await change(({ shares }) => { for (const { id } of over) shares.delete(id); });
    sharesChanged();
  }
  const ends = all.filter((share) => isOpen(share, now)).map((share) => share.expiresAt);
  return ends.length ? Math.min(...ends) : null;
}

/** Where a bot's key stands with a share. */
export function standingOf(share: HotBoxShare, bot: string): Standing {
  if (share.grant) return share.grant.bot === bot ? 'approved' : 'taken';
  if (share.request) return share.request.bot === bot ? 'waiting' : 'taken';
  return 'new';
}

/** Change an open share in place, or do nothing once it is over. */
async function alter(id: string, next: (share: HotBoxShare) => HotBoxShare | null): Promise<HotBoxShare | null> {
  let result: HotBoxShare | null = null;
  let wrote = false;
  await change(({ shares }) => {
    const found = get<HotBoxShare>(shares, id);
    found.onsuccess = () => {
      const share = found.result;
      if (!share || share.owner !== hotBoxOwner() || !isOpen(share)) return;
      const altered = next(share);
      result = altered ?? share;
      if (altered) { shares.put(altered); wrote = true; }
    };
  });
  if (wrote) sharesChanged();
  return result;
}

/** A bot asks to edit the page. The first one to ask is the only one this invite is for. */
export async function askForRights(id: string, bot: string, name: unknown): Promise<Standing | null> {
  const share = await alter(id, (held) =>
    (standingOf(held, bot) === 'new' ? { ...held, request: { bot, name: cleanBotName(name), at: Date.now() } } : null));
  return share && standingOf(share, bot);
}

export type ApproveResult = { ok: true } | { ok: false; message: string };

/** The owner says yes: sign a grant for this bot, this page and this end time. */
export async function approveRequest(id: string, bot: string): Promise<ApproveResult> {
  const over = { ok: false as const, message: 'This share is over. Make a new invite.' };
  const share = await openShare(id);
  if (!share?.request || share.request.bot !== bot) return over;
  const grant = await signGrant(share.owner, {
    share: share.id, page: share.draftId, bot, botName: share.request.name, expiresAt: share.expiresAt,
  });
  if (!grant) return { ok: false, message: 'Unlock your wallet first: your key signs what the bot may do.' };
  const after = await alter(id, (held) =>
    (held.request?.bot === bot && !held.grant ? { ...held, request: undefined, grant } : null));
  return after?.grant?.bot === bot ? { ok: true } : over;
}

// ── Tasks and ideas for the bot ──────────────────────────────────────────

/** The tasks of a share as its bot is given them. */
export const tasksOf = (share: Pick<HotBoxShare, 'tasks'>): BotTask[] =>
  (share.tasks ?? []).map(({ id, text, doneAt }) => ({ id, text, done: !!doneAt }));

/** The owner writes something for the bot to do. It reaches the bot at once, or when it next connects. */
export async function addTask(id: string, text: string): Promise<void> {
  const clean = cleanTask(text);
  if (!clean) throw new Error('Write what the bot should do.');
  let full = false;
  const share = await alter(id, (held) => {
    full = (held.tasks?.length ?? 0) >= MAX_TASKS;
    return full ? null : { ...held, tasks: [...(held.tasks ?? []), { id: crypto.randomUUID(), text: clean, at: Date.now() }] };
  });
  if (!share) throw new Error('This share is over, so the bot can no longer be reached through it.');
  if (full) throw new Error(`A share holds ${MAX_TASKS} tasks. Remove one first.`);
}

export async function removeTask(id: string, taskId: string): Promise<void> {
  await alter(id, (held) => (held.tasks?.some((task) => task.id === taskId)
    ? { ...held, tasks: held.tasks.filter((task) => task.id !== taskId) }
    : null));
}

// ── What an approved bot can do ──────────────────────────────────────────

const refuse = (reason: Extract<CallReply, { ok: false }>['reason'], message: string): CallReply => ({ ok: false, reason, message });
const GONE = refuse('gone', 'This share is over. Ask for a new invite.');
const CHANGED = refuse('changed', 'The page changed since you read it. Read it again and redo your change.');

/** The share, when `bot` holds a grant its owner really signed for exactly this page. */
async function granted(id: string, bot: string): Promise<HotBoxShare | CallReply> {
  const share = await openShare(id);
  if (!share) return GONE;
  const { owner: ownerId, draftId: page, expiresAt, grant } = share;
  if (await grantCovers(grant, { ownerId, share: id, page, bot, expiresAt })) return share;
  return refuse('not-approved', 'The owner has not approved this. Ask with hotbox.request first.');
}

async function readDraft(share: HotBoxShare): Promise<SiteDraft | undefined> {
  const db = await openSiteDrafts();
  return new Promise((resolve, reject) => {
    const found = get<StoredDraft>(db.transaction(DRAFTS).objectStore(DRAFTS), [share.owner, share.draftId]);
    found.onsuccess = () => resolve(found.result);
    found.onerror = () => reject(found.error);
  });
}

export async function readForBot(id: string, bot: string): Promise<CallReply> {
  await settleEditors();
  const share = await granted(id, bot);
  if ('ok' in share) return share;
  const draft = await readDraft(share);
  return draft ? { ok: true, content: draft.content, version: await pageVersion(draft.content) } : GONE;
}

export async function tasksForBot(id: string, bot: string): Promise<CallReply> {
  const share = await granted(id, bot);
  return 'ok' in share ? share : { ok: true, tasks: tasksOf(share) };
}

/** The bot says a task is done. The owner sees it, and the bot's note. */
export async function finishTask(id: string, bot: string, taskId: unknown, note: unknown): Promise<CallReply> {
  const share = await granted(id, bot);
  if ('ok' in share) return share;
  let found = false;
  const after = await alter(id, (held) => {
    const task = held.grant?.bot === bot ? held.tasks?.find((one) => one.id === taskId) : undefined;
    if (!task) return null;
    found = true;
    if (task.doneAt) return null;
    return { ...held, tasks: held.tasks!.map((one) => (one === task ? { ...one, doneAt: Date.now(), doneNote: cleanNote(note) } : one)) };
  });
  if (!after) return GONE;
  return found ? { ok: true } : refuse('invalid', 'That task is not on this page, or no longer.');
}

/** The page with a bot's changes in it, or why they can't be taken. */
function withChanges(content: SiteContent, changes: unknown): SiteContent | string {
  if (!changes || typeof changes !== 'object') return 'Send the parts to change: title, html, css or js.';
  const next = { ...content };
  let any = false;
  for (const part of PARTS) {
    const value = (changes as Changes)[part] as unknown;
    if (value === undefined) continue;
    if (typeof value !== 'string') return `${part} must be text.`;
    next[part] = value;
    any = true;
  }
  if (!any) return 'Send the parts to change: title, html, css or js.';
  if (next.title.length > SITE_TITLE_MAX) return `Keep the title to ${SITE_TITLE_MAX} characters.`;
  if (siteBytes(next) > SITE_MAX_BYTES) return `The page would be over the ${SITE_MAX_BYTES / 1024} KB limit.`;
  return next;
}

export async function writeForBot(id: string, bot: string, call: { base: unknown; changes: unknown; note: unknown }): Promise<CallReply> {
  await settleEditors();
  const share = await granted(id, bot);
  if ('ok' in share) return share;
  const draft = await readDraft(share);
  if (!draft) return GONE;
  if (call.base !== await pageVersion(draft.content)) return CHANGED;
  const next = withChanges(draft.content, call.changes);
  if (typeof next === 'string') return refuse('invalid', next);
  const version = await pageVersion(next);
  if (same(next, draft.content)) return { ok: true, version };

  let result: 'saved' | 'gone' | 'changed' = 'gone';
  await change(({ shares, drafts, versions }) => {
    const now = Date.now();
    const held = get<HotBoxShare>(shares, id);
    held.onsuccess = () => {
      // Checked again here, where nothing can come between the check and the write.
      const current = held.result;
      if (!current || !isOpen(current, now) || current.owner !== hotBoxOwner() || current.grant?.bot !== bot) return;
      const found = get<StoredDraft>(drafts, [share.owner, share.draftId]);
      found.onsuccess = () => {
        const stored = found.result;
        if (!stored) return;
        if (!same(stored.content, draft.content)) { result = 'changed'; return; }
        result = 'saved';
        replacePage(drafts, versions, stored, next, { by: 'bot', botName: current.grant!.botName, note: cleanNote(call.note) }, now);
        shares.put({ ...current, edits: current.edits + 1, lastEditAt: now } satisfies HotBoxShare);
      };
    };
  });
  if (result === 'gone') return GONE;
  if (result === 'changed') return CHANGED;
  draftChanged(share.owner, share.draftId);
  sharesChanged();
  return { ok: true, version };
}

// ── Versions ─────────────────────────────────────────────────────────────

/** Keep what the owner wrote since the last version, before something else takes its place. */
function keepOwn(versions: IDBObjectStore, draft: StoredDraft, note: Pick<PageVersion, 'note'>, then: () => void): void {
  const { owner, id: draftId } = draft;
  const newest = versions.index('page').getAllKeys(versionsOf(owner, draftId));
  newest.onsuccess = () => {
    const last = Math.max(0, ...(newest.result as number[]));
    const held = get<PageVersion>(versions, last);
    held.onsuccess = () => {
      if (!held.result || !same(held.result.content, draft.content)) {
        versions.add({ owner, draftId, at: draft.updatedAt, by: 'you', ...note, content: draft.content } satisfies Omit<PageVersion, 'seq'>);
      }
      then();
      for (const by of ['you', 'bot'] as const) {
        const keys = versions.index('page').getAllKeys(IDBKeyRange.only([owner, draftId, by]));
        keys.onsuccess = () => { for (const key of keys.result.slice(0, -VERSIONS_KEPT[by])) versions.delete(key); };
      }
    };
  };
}

/** Put `next` in the page's place, keeping what was there and noting who wrote this. */
function replacePage(
  drafts: IDBObjectStore, versions: IDBObjectStore, draft: StoredDraft, next: SiteContent,
  who: Pick<PageVersion, 'by' | 'botName' | 'note'>, now: number,
): void {
  keepOwn(versions, draft, {}, () => {
    versions.add({ owner: draft.owner, draftId: draft.id, at: now, ...who, content: next } satisfies Omit<PageVersion, 'seq'>);
    drafts.put({ ...draft, content: next, changed: true, updatedAt: now });
  });
}

const sameDraft = (a: SiteDraft | undefined, b: SiteDraft | undefined) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * A draft as another of the owner's devices has it, or null when it was
 * deleted there. It goes only over `before`, the draft the mirror read here: a
 * bot or an editor that wrote since then keeps what it wrote. The page as it
 * was last written on this device stays among its earlier versions.
 */
export async function takeFromDevice(owner: string, id: string, next: SiteDraft | null, before: SiteDraft | undefined): Promise<void> {
  let took = false;
  await change(({ drafts, versions }) => {
    const found = get<StoredDraft>(drafts, [owner, id]);
    found.onsuccess = () => {
      const held = found.result;
      if (!sameDraft(held && asDraft(held), before)) return;
      took = true;
      if (!next) { dropDraft(drafts.transaction, owner, id); return; }
      const put = () => { drafts.put({ ...next, owner, takenAt: next.updatedAt } satisfies StoredDraft); };
      if (!held || held.takenAt === held.updatedAt || same(held.content, next.content)) put();
      else keepOwn(versions, held, { note: 'Your page before a change from another of your devices' }, put);
    };
  });
  if (!took) return;
  draftChanged(owner, id);
  if (!next) sharesChanged();
}

/** A page's earlier versions, newest first. */
export async function listVersions(draftId: string): Promise<PageVersion[]> {
  const owner = hotBoxOwner();
  if (!owner) return [];
  const db = await openSiteDrafts();
  const all = await new Promise<PageVersion[]>((resolve, reject) => {
    const found = db.transaction(VERSIONS).objectStore(VERSIONS).index('page').getAll(versionsOf(owner, draftId));
    found.onsuccess = () => resolve(found.result as PageVersion[]);
    found.onerror = () => reject(found.error);
  });
  return all.sort((a, b) => b.seq - a.seq);
}

/** Put an earlier version back. What it replaces is kept too. */
export async function restoreVersion(draftId: string, seq: number): Promise<boolean> {
  const owner = hotBoxOwner();
  if (!owner) return false;
  await settleEditors();
  let restored = false;
  await change(({ drafts, versions }) => {
    const version = get<PageVersion>(versions, seq);
    version.onsuccess = () => {
      if (version.result?.owner !== owner || version.result.draftId !== draftId) return;
      const draft = get<StoredDraft>(drafts, [owner, draftId]);
      draft.onsuccess = () => {
        if (!draft.result) return;
        restored = true;
        if (same(draft.result.content, version.result!.content)) return;
        replacePage(drafts, versions, draft.result, version.result!.content, { by: 'you', note: 'Put back an earlier version' }, Date.now());
      };
    };
  });
  if (restored) { draftChanged(owner, draftId); sharesChanged(); }
  return restored;
}
