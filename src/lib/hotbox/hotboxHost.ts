/**
 * Answers bots from the page owner's browser. It runs in every tab, whatever
 * page is open, and hands each checked call to `hotboxStore`.
 *
 * A bot says hello with proof that it holds the link and gets a session: a
 * fresh nonce that every signed call must carry. Nothing else on the mesh gets
 * an answer that tells it anything.
 */
import { onSiteWork } from '@/lib/sites/draftChanges';
import { askForRights, finishTask, hotBoxOwner, openShare, readForBot, standingOf, sweepShares, tasksForBot, writeForBot, type HotBoxShare } from './hotboxStore';
import {
  holdsLink, HOTBOX_CHANNEL, Inbox, MAX_HELLO_CHARS, MAX_MESSAGE_CHARS, post, randomHex, signedByBot,
  type CallReply, type HotBoxCall, type HotBoxMesh, type Standing, type ToOwner,
} from './hotboxWire';

interface Session {
  share: string;
  owner: string;
  bot: string;
  nonce: string;
  /** The last call's number. */
  n: number;
  standing: Standing;
  /** The tasks the bot was last told of. */
  tasks: string;
  expiresAt: number;
  /** Calls not answered yet. */
  waiting: number;
}

const MAX_WAITING = 8;
/** Long enough for every duration on offer, short enough for a timer, and it notices a changed clock. */
const SWEEP_AT_MOST_MS = 60_000;

const taskIds = (share: HotBoxShare) => (share.tasks ?? []).map((task) => task.id).join();

const sessions = new Map<string, Session>();
const listeners = new Set<() => void>();
let connected: ReadonlySet<string> = new Set();
let mesh: HotBoxMesh | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** One message of a peer's at a time, in the order they came. */
const turns = new Map<string, Promise<void>>();

function sessionsChanged(): void {
  connected = new Set([...sessions.values()].filter((s) => s.standing !== 'taken').map((s) => s.share));
  for (const fn of listeners) fn();
}

/** The shares whose bot is connected to this tab right now. */
export const connectedShares = (): ReadonlySet<string> => connected;
export function subscribeConnected(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const send = (peerId: string, message: Parameters<typeof post>[2]) => { if (mesh) void post(mesh, peerId, message); };

async function hello(peerId: string, msg: Extract<ToOwner, { t: 'hello' }>): Promise<void> {
  const { bot, proof } = msg;
  const share = await openShare(msg.share);
  if (!share || typeof bot !== 'string' || typeof proof !== 'string' || !(await holdsLink(share.secret, share.id, bot, proof))) {
    send(peerId, { t: 'unknown' });
    return;
  }
  const standing = standingOf(share, bot);
  const nonce = randomHex(16);
  sessions.set(peerId, { share: share.id, owner: share.owner, bot, nonce, n: 0, standing, tasks: taskIds(share), expiresAt: share.expiresAt, waiting: 0 });
  sessionsChanged();
  send(peerId, { t: 'session', nonce, standing, ...(standing === 'approved' && { grant: share.grant }) });
}

async function answer(session: Session, body: string): Promise<CallReply> {
  let call: HotBoxCall;
  try { call = JSON.parse(body) as HotBoxCall; } catch { return { ok: false, reason: 'invalid', message: 'That call could not be read.' }; }
  switch (call?.op) {
    case 'request': {
      const standing = await askForRights(session.share, session.bot, call.name);
      if (standing === null) return { ok: false, reason: 'gone', message: 'This share is over. Ask for a new invite.' };
      if (standing === 'taken') return { ok: false, reason: 'taken', message: 'Another bot already used this invite. Ask for a new one.' };
      return { ok: true };
    }
    case 'read': return readForBot(session.share, session.bot);
    case 'write': return writeForBot(session.share, session.bot, call);
    case 'tasks': return tasksForBot(session.share, session.bot);
    case 'done': return finishTask(session.share, session.bot, call.task, call.note);
    default: return { ok: false, reason: 'invalid', message: 'A HotBox Share can only be asked for, read and written, and its tasks read and marked done.' };
  }
}

async function call(peerId: string, msg: Extract<ToOwner, { t: 'call' }>): Promise<void> {
  const session = sessions.get(peerId);
  if (!session) { send(peerId, { t: 'again' }); return; }
  const { id, n, body, sig } = msg;
  if (typeof id !== 'string' || id.length > 64 || typeof body !== 'string' || typeof sig !== 'string') return;
  if (!Number.isSafeInteger(n) || n <= session.n) return;
  if (!(await signedByBot(session.bot, session.share, session.nonce, { id, n, body, sig }))) return;
  session.n = n;
  const reply = await answer(session, body).catch((error): CallReply => {
    console.warn('[hotbox] a call failed', error);
    return { ok: false, reason: 'failed', message: "The owner's browser could not do that. Try again." };
  });
  send(peerId, { t: 'reply', id, reply });
}

function receive(peerId: string, raw: unknown): void {
  const session = sessions.get(peerId);
  const msg = inbox.take(peerId, raw, session ? MAX_MESSAGE_CHARS : MAX_HELLO_CHARS) as ToOwner | null;
  if (!msg) {
    // A long call from a bot whose session went with a reload of this page.
    if (!session && (raw as { i?: unknown } | null)?.i === 0 && ((raw as { of?: number }).of ?? 0) > 1) send(peerId, { t: 'again' });
    return;
  }
  if (session && session.waiting >= MAX_WAITING) return;
  if (session) session.waiting++;
  const turn = (turns.get(peerId) ?? Promise.resolve())
    .then(() => (msg.t === 'hello' ? hello(peerId, msg) : msg.t === 'call' ? call(peerId, msg) : undefined))
    .catch((error) => console.warn('[hotbox] a message failed', error))
    .finally(() => {
      if (session) session.waiting--;
      if (turns.get(peerId) === turn) turns.delete(peerId);
    });
  turns.set(peerId, turn);
}

const inbox = new Inbox();

/** Something about the shares changed, here or in another tab: tell each bot what it means for it. */
async function tellBots(): Promise<void> {
  for (const [peerId, session] of [...sessions]) {
    const share = await openShare(session.share);
    if (sessions.get(peerId) !== session) continue;
    if (!share) {
      sessions.delete(peerId);
      // The owner signed out: the share still stands, but nobody here can answer for it.
      if (hotBoxOwner() !== session.owner) { send(peerId, { t: 'unknown' }); continue; }
      const reason = Date.now() >= session.expiresAt ? 'expired' : session.standing === 'waiting' ? 'declined' : 'revoked';
      send(peerId, { t: 'ended', reason });
      continue;
    }
    const standing = standingOf(share, session.bot);
    if (standing !== session.standing) {
      session.standing = standing;
      send(peerId, { t: 'standing', standing, ...(standing === 'approved' && { grant: share.grant }) });
    }
    const tasks = taskIds(share);
    if (tasks === session.tasks) continue;
    session.tasks = tasks;
    if (standing === 'approved') send(peerId, { t: 'tasks' });
  }
  sessionsChanged();
}

async function sweep(): Promise<void> {
  clearTimeout(timer);
  const next = await sweepShares();
  clearTimeout(timer);
  if (next !== null && mesh) timer = setTimeout(tick, Math.min(Math.max(next - Date.now(), 0) + 50, SWEEP_AT_MOST_MS));
}

function tick(): void {
  void sweep().catch((error) => console.warn('[hotbox] shares could not be checked', error));
}

/** Attach to a mesh. Returns how to let go. */
export function attachHotBoxHost(to: HotBoxMesh): () => void {
  mesh = to;
  const stops = [
    to.onMessage(HOTBOX_CHANNEL, receive),
    to.onPeersChange(() => {
      const here = new Set(to.getPeerIds());
      let left = false;
      for (const peerId of [...sessions.keys()]) {
        if (here.has(peerId)) continue;
        sessions.delete(peerId);
        inbox.forget(peerId);
        left = true;
      }
      if (left) sessionsChanged();
    }),
    onSiteWork((change) => {
      if (change.kind !== 'shares') return;
      void tellBots().catch((error) => console.warn('[hotbox] bots could not be told', error));
      tick();
    }),
  ];
  tick();
  return () => {
    for (const stop of stops) stop();
    clearTimeout(timer);
    sessions.clear();
    sessionsChanged();
    mesh = null;
  };
}
