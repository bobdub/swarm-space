/**
 * The caretaker's side of a bot's connection. It runs in every tab, whatever
 * page is open: it checks that a session holds the link and comes from the
 * peer id kept for the bot, lets it wait, and once it is paired does what it
 * asks (`agentActions.ts`), signing with the bot's own key.
 */
import { holdsLink, Inbox, MAX_HELLO_CHARS, MAX_MESSAGE_CHARS, randomHex, signedByBot, type HotBoxMesh } from '@/lib/hotbox/hotboxWire';
import { onSiteWork } from '@/lib/sites/draftChanges';
import { agentById, arrive, caretakerId, confirmAsk, standingOf, sweepAsks, type AgentStanding } from './agentStore';
import { AGENT_CHANNEL, linkName, post, type AgentCall, type AgentEnd, type AgentReply, type ToAgent, type ToCaretaker } from './agentWire';

interface Session {
  owner: string;
  bot: string;
  key: string;
  nonce: string;
  /** The last call's number. */
  n: number;
  standing: AgentStanding;
  /** When it stops waiting. */
  until: number;
  /** Calls not answered yet. */
  waiting: number;
}

const MAX_WAITING = 8;
/** Short enough to notice a changed clock. */
const SWEEP_AT_MOST_MS = 60_000;

const sessions = new Map<string, Session>();
/** One message of a peer's at a time, in the order they came. */
const turns = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const inbox = new Inbox();
let connected: ReadonlySet<string> = new Set();
let mesh: HotBoxMesh | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function sessionsChanged(): void {
  connected = new Set([...sessions.values()].map((session) => session.key));
  for (const fn of listeners) fn();
}

/** The session keys connected to this tab right now. */
export const connectedAgents = (): ReadonlySet<string> => connected;
export function subscribeAgents(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const send = (peerId: string, message: ToAgent) => { if (mesh) void post(mesh, peerId, message); };

function end(peerId: string, reason: AgentEnd): void {
  sessions.delete(peerId);
  sessionsChanged();
  send(peerId, { t: 'ended', reason });
}

async function hello(peerId: string, { bot, key, proof }: Extract<ToCaretaker, { t: 'hello' }>): Promise<void> {
  const slot = await agentById(bot);
  const owner = caretakerId();
  if (!slot || !owner || peerId !== `peer-${slot.nodeId}` || typeof key !== 'string' || typeof proof !== 'string'
    || !(await holdsLink(slot.secret, linkName(bot), key, proof))) {
    send(peerId, { t: 'unknown' });
    return;
  }
  const arrived = await arrive(bot, key);
  if (!arrived) { send(peerId, { t: 'unknown' }); return; }
  const nonce = randomHex(16);
  sessions.set(peerId, { owner, bot, key, nonce, n: 0, ...arrived, waiting: 0 });
  sessionsChanged();
  send(peerId, { t: 'session', nonce, standing: arrived.standing, name: slot.name });
}

async function answer(peerId: string, session: Session, body: string): Promise<AgentReply> {
  let call: AgentCall;
  try { call = JSON.parse(body) as AgentCall; } catch { return { ok: false, reason: 'invalid', message: 'That call could not be read.' }; }
  if (call?.op === 'confirm') {
    const result = await confirmAsk(session.bot, session.key, call.code);
    if (result === 'paired') {
      session.standing = 'paired';
      send(peerId, { t: 'standing', standing: 'paired' });
      await import('@/lib/achievements').then((m) => m.unlockAgentBadge(session.bot)).catch((error) => console.warn('[agents] the badge could not be given', error));
      return { ok: true };
    }
    if (result === 'wrong') return { ok: false, reason: 'wrong-code', message: 'That is not the code. Ask your caretaker for it.' };
    if (result === 'locked') {
      end(peerId, 'locked');
      return { ok: false, reason: 'gone', message: 'Too many wrong codes. Reload the page to start a new session.' };
    }
    return { ok: false, reason: 'not-paired', message: 'Your caretaker has not approved this session yet.' };
  }
  const slot = await agentById(session.bot);
  // Looked up afresh for every call, so a Revoke in any tab counts at once.
  if (!slot || caretakerId() !== session.owner || await standingOf(session.bot, session.key) !== 'paired') {
    return { ok: false, reason: 'not-paired', message: 'Your caretaker has to approve this session, and you have to confirm it with their code.' };
  }
  // Loaded once a bot works here, and not with every page.
  const { act } = await import('./agentActions');
  return act(slot, session.key, call);
}

async function call(peerId: string, msg: Extract<ToCaretaker, { t: 'call' }>): Promise<void> {
  const session = sessions.get(peerId);
  if (!session) { send(peerId, { t: 'again' }); return; }
  const { id, n, body, sig } = msg;
  if (typeof id !== 'string' || id.length > 64 || typeof body !== 'string' || typeof sig !== 'string') return;
  if (!Number.isSafeInteger(n) || n <= session.n) return;
  if (!(await signedByBot(session.key, linkName(session.bot), session.nonce, { id, n, body, sig }))) return;
  session.n = n;
  const reply = await answer(peerId, session, body).catch((error): AgentReply => {
    console.warn('[agents] a call failed', error);
    return { ok: false, reason: 'failed', message: "Your caretaker's browser could not do that. Try again." };
  });
  send(peerId, { t: 'reply', id, reply });
}

function receive(peerId: string, raw: unknown): void {
  const session = sessions.get(peerId);
  const msg = inbox.take(peerId, raw, session ? MAX_MESSAGE_CHARS : MAX_HELLO_CHARS) as ToCaretaker | null;
  if (!msg) {
    // A long call from a bot whose session went with a reload of this page.
    if (!session && (raw as { i?: unknown } | null)?.i === 0 && ((raw as { of?: number }).of ?? 0) > 1) send(peerId, { t: 'again' });
    return;
  }
  if (session && session.waiting >= MAX_WAITING) return;
  if (session) session.waiting++;
  const turn = (turns.get(peerId) ?? Promise.resolve())
    .then(() => (msg.t === 'hello' ? hello(peerId, msg) : msg.t === 'call' ? call(peerId, msg) : undefined))
    .catch((error) => console.warn('[agents] a message failed', error))
    .finally(() => {
      if (session) session.waiting--;
      if (turns.get(peerId) === turn) turns.delete(peerId);
    });
  turns.set(peerId, turn);
}

/** Something about the bots changed, here or in another tab: tell each session what it means for it. */
async function tellAgents(): Promise<void> {
  for (const [peerId, session] of [...sessions]) {
    const standing = await standingOf(session.bot, session.key);
    if (sessions.get(peerId) !== session) continue;
    if (standing && caretakerId() === session.owner) {
      if (standing === session.standing) continue;
      session.standing = standing;
      send(peerId, { t: 'standing', standing });
    } else if (caretakerId() !== session.owner) {
      // Signed out: the pair still stands, but nobody here can answer for it.
      sessions.delete(peerId);
      sessionsChanged();
      send(peerId, { t: 'unknown' });
    } else end(peerId, session.standing === 'paired' ? 'revoked' : Date.now() >= session.until ? 'expired' : 'declined');
  }
}

async function sweep(): Promise<void> {
  clearTimeout(timer);
  const next = await sweepAsks();
  clearTimeout(timer);
  if (next !== null && mesh) timer = setTimeout(tick, Math.min(Math.max(next - Date.now(), 0) + 50, SWEEP_AT_MOST_MS));
}

function tick(): void {
  void sweep().catch((error) => console.warn('[agents] waiting sessions could not be checked', error));
}

/** Attach to a mesh. Returns how to let go. */
export function attachAgentHost(to: HotBoxMesh): () => void {
  mesh = to;
  const stops = [
    to.onMessage(AGENT_CHANNEL, receive),
    to.onPeersChange(() => {
      const here = new Set(to.getPeerIds());
      for (const peerId of [...sessions.keys()]) {
        if (here.has(peerId)) continue;
        sessions.delete(peerId);
        inbox.forget(peerId);
        sessionsChanged();
      }
    }),
    onSiteWork((change) => {
      if (change.kind === 'shares') { for (const [peerId, { standing }] of sessions) if (standing === 'paired') send(peerId, { t: 'pages' }); }
      if (change.kind !== 'agents') return;
      // What a bot may be offered changed too (`citizenship/handoff.ts`).
      for (const [peerId, { standing }] of sessions) if (standing === 'paired') send(peerId, { t: 'pages' });
      void tellAgents().catch((error) => console.warn('[agents] sessions could not be told', error));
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
