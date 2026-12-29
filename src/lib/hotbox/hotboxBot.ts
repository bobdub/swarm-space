/**
 * A coding bot's side of a HotBox Share, in the bot's own browser.
 *
 * Its key for this invite is kept in localStorage, so the same browser profile
 * can reload, or lose its connection, and go on without asking again. The key
 * is thrown away once the owner's browser says the share has ended.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';
import type { HotBoxInvite } from './hotboxInvite';
import {
  grantCovers, HOTBOX_CHANNEL, Inbox, makeBotKeys, MAX_MESSAGE_CHARS, post, proveLink, signCall,
  type BotKeys, type BotTask, type CallFailure, type CallReply, type Changes, type EndReason, type HotBoxCall, type HotBoxGrant, type HotBoxMesh, type Standing, type ToBot,
} from './hotboxWire';

/** `connecting` until the owner's browser answers; `unknown` when it doesn't know the share. */
export type BotStatus = 'connecting' | 'unknown' | Standing | EndReason;

type Failure = CallFailure | 'offline' | 'timeout' | EndReason;
export type BotResult<T = object> = ({ ok: true } & T) | { ok: false; reason: Failure; message: string };

const HELLO_AGAIN_MS = 5_000;
const CALL_WAIT_MS = 45_000;
const OVER: Record<EndReason, string> = {
  expired: 'This share has expired. Ask the owner for a new invite.',
  revoked: 'The owner ended this share. Ask for a new invite.',
  declined: 'The owner declined. Ask for a new invite.',
};
const isOver = (status: BotStatus): status is EndReason => status in OVER;
const UNKNOWN = "The owner's browser doesn't know this share. It may have ended, or its owner is signed out there.";
const failed = (reason: Failure, message: string) => ({ ok: false as const, reason, message });

const storageKey = (share: string) => `hotbox-bot:${share}`;

async function keysFor(invite: HotBoxInvite): Promise<BotKeys> {
  // Keys of invites that ran out are of no use to anybody.
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith(storageKey('')))) {
    try { if (JSON.parse(localStorage.getItem(key)!).until < Date.now() - 86_400_000) localStorage.removeItem(key); } catch { localStorage.removeItem(key); }
  }
  const held = localStorage.getItem(storageKey(invite.shareId));
  if (held) return (JSON.parse(held) as { keys: BotKeys }).keys;
  const keys = await makeBotKeys();
  localStorage.setItem(storageKey(invite.shareId), JSON.stringify({ keys, until: invite.expiresAt }));
  return keys;
}

export class HotBoxBot {
  status: BotStatus = 'connecting';
  /** This bot's public key, once made. The owner sees the same code for it. */
  publicKey = '';
  private keys: BotKeys | null = null;
  private nonce = '';
  private n = 0;
  /** The version last read or written, which a write has to build on. */
  private base = '';
  /** Tasks `nextTask` has handed out. */
  private readonly offered = new Set<string>();
  /** Counts the times the owner's tasks may have changed. */
  private tasksTold = 0;
  private readonly inbox = new Inbox();
  private readonly calls = new Map<string, (reply: CallReply | null) => void>();
  private readonly listeners = new Set<() => void>();
  private stops: Array<() => void> = [];
  /** Messages are taken in the order they came, though checking a grant takes a moment. */
  private turn: Promise<void> = Promise.resolve();

  constructor(readonly invite: HotBoxInvite, private readonly mesh: HotBoxMesh) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getStatus = (): BotStatus => this.status;
  getTasksTold = (): number => this.tasksTold;

  /** Connect as soon as the owner's browser is there, and again after every break. */
  async start(): Promise<void> {
    this.keys = await keysFor(this.invite);
    this.publicKey = this.keys.publicKey;
    const { hostPeerId } = this.invite;
    const timer = setInterval(() => this.greet(), HELLO_AGAIN_MS);
    this.stops = [
      this.mesh.onMessage(HOTBOX_CHANNEL, (peerId, raw) => {
        if (peerId !== hostPeerId) return;
        const msg = this.inbox.take(peerId, raw, MAX_MESSAGE_CHARS) as ToBot | null;
        if (msg) this.turn = this.turn.then(() => this.take(msg)).catch((error) => console.warn('[hotbox] a message could not be read', error));
      }),
      this.mesh.onPeersChange(() => {
        if (this.mesh.getPeerIds().includes(hostPeerId)) this.greet();
        else if (this.nonce) this.lose();
      }),
      () => clearInterval(timer),
    ];
    this.set(this.status);
    this.greet();
  }

  stop(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.lose();
  }

  /** Ask for the page and wait, however long it takes, for the owner's answer. */
  async request(name: string): Promise<BotResult> {
    const asked = await this.call({ op: 'request', name });
    if (!asked.ok) return asked;
    await this.until(() => this.status === 'approved' || this.status === 'taken' || this.status === 'unknown' || isOver(this.status));
    if (this.status === 'approved') return { ok: true };
    if (this.status === 'unknown') return failed('gone', UNKNOWN);
    return isOver(this.status) ? failed(this.status, OVER[this.status]) : failed('taken', 'Another bot already used this invite. Ask for a new one.');
  }

  async read(): Promise<BotResult<{ page: SiteContent; version: string }>> {
    const got = await this.call({ op: 'read' });
    if (!got.ok) return got;
    this.base = got.version ?? '';
    return { ok: true, page: got.content!, version: this.base };
  }

  /** Save the parts given over the version last read or written here. */
  async write(changes: Changes, note = ''): Promise<BotResult<{ version: string }>> {
    if (!this.base) return failed('changed', 'Read the page first.');
    const got = await this.call({ op: 'write', base: this.base, changes, note });
    if (!got.ok) return got;
    this.base = got.version ?? '';
    return { ok: true, version: this.base };
  }

  /** What the owner wants done on the page, oldest first. */
  async tasks(): Promise<BotResult<{ tasks: BotTask[] }>> {
    const got = await this.call({ op: 'tasks' });
    return got.ok ? { ok: true, tasks: got.tasks ?? [] } : got;
  }

  /** Resolves with the next task not done or handed out yet, however long the owner takes to write one. */
  async nextTask(): Promise<BotResult<{ task: BotTask }>> {
    for (;;) {
      const told = this.tasksTold;
      const got = await this.tasks();
      if (!got.ok) return got;
      const task = got.tasks.find((one) => !one.done && !this.offered.has(one.id));
      if (task) {
        this.offered.add(task.id);
        return { ok: true, task };
      }
      await this.until(() => this.tasksTold !== told || this.status !== 'approved');
    }
  }

  /** Tell the owner a task is done. */
  async done(task: string, note = ''): Promise<BotResult> {
    const got = await this.call({ op: 'done', task, note });
    if (got.ok) { this.tasksTold++; this.set(this.status); }
    return got.ok ? { ok: true } : got;
  }

  private async call(call: HotBoxCall): Promise<Extract<CallReply, { ok: true }> | Extract<BotResult, { ok: false }>> {
    if (!(await this.until(() => !!this.nonce || this.status === 'unknown' || isOver(this.status), CALL_WAIT_MS))) {
      return failed('offline', "The owner's browser can't be reached. It has to be open and online.");
    }
    if (isOver(this.status)) return failed(this.status, OVER[this.status]);
    if (!this.nonce) return failed('gone', UNKNOWN);
    const id = crypto.randomUUID();
    const unsigned = { id, n: ++this.n, body: JSON.stringify(call) };
    const sig = await signCall(this.keys!, this.invite.shareId, this.nonce, unsigned);
    const reply = await new Promise<CallReply | null | undefined>((resolve) => {
      const timer = setTimeout(() => settle(undefined), CALL_WAIT_MS);
      const settle = (got: CallReply | null | undefined) => { clearTimeout(timer); this.calls.delete(id); resolve(got); };
      this.calls.set(id, settle);
      void post(this.mesh, this.invite.hostPeerId, { t: 'call', ...unsigned, sig }).then((sent) => { if (!sent) settle(null); });
    });
    if (reply) return reply;
    if (isOver(this.status)) return failed(this.status, OVER[this.status]);
    return reply === null
      ? failed('offline', "The connection to the owner's browser was lost. Read the page to see whether this arrived.")
      : failed('timeout', "The owner's browser did not answer. Read the page to see whether this arrived.");
  }

  private greet(): void {
    const { hostPeerId, shareId, secret } = this.invite;
    if (!this.keys || this.nonce || isOver(this.status) || !this.mesh.getPeerIds().includes(hostPeerId)) return;
    const bot = this.keys.publicKey;
    void proveLink(secret, shareId, bot).then((proof) => post(this.mesh, hostPeerId, { t: 'hello', share: shareId, bot, proof }));
  }

  private async take(msg: ToBot): Promise<void> {
    switch (msg.t) {
      case 'session':
      case 'standing': {
        const standing = await this.checked(msg.standing, msg.grant);
        if (msg.t === 'session') {
          // A second hello was answered too: only the newest session counts.
          this.drop();
          this.nonce = msg.nonce;
          this.n = 0;
        }
        // Tasks may have been written while this bot was away, or before it was approved.
        this.tasksTold++;
        this.set(standing);
        return;
      }
      case 'unknown': this.drop(); this.set('unknown'); return;
      case 'again': this.lose(); this.greet(); return;
      case 'ended':
        if (!(msg.reason in OVER)) return;
        this.set(msg.reason);
        this.lose();
        localStorage.removeItem(storageKey(this.invite.shareId));
        return;
      case 'tasks': this.tasksTold++; this.set(this.status); return;
      case 'reply': this.calls.get(msg.id)?.(msg.reply); return;
      default:
    }
  }

  /** Approved only with a grant the owner named in the link really signed. */
  private async checked(standing: Standing, grant: HotBoxGrant | undefined): Promise<Standing> {
    const { ownerId, shareId: share, pageId: page, expiresAt } = this.invite;
    if (standing !== 'approved' || await grantCovers(grant, { ownerId, share, page, bot: this.publicKey, expiresAt })) return standing;
    console.warn('[hotbox] the grant was not signed by the owner of this page');
    return 'new';
  }

  /** The session is gone; the share may not be. */
  private lose(): void {
    this.drop();
    if (!isOver(this.status)) this.set('connecting');
  }

  private drop(): void {
    this.nonce = '';
    this.inbox.forget(this.invite.hostPeerId);
    for (const settle of [...this.calls.values()]) settle(null);
  }

  private set(status: BotStatus): void {
    this.status = status;
    for (const fn of [...this.listeners]) fn();
  }

  /** Resolves true once `ready`, or false after `waitMs`. */
  private until(ready: () => boolean, waitMs?: number): Promise<boolean> {
    if (ready()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = waitMs === undefined ? undefined : setTimeout(() => finish(false), waitMs);
      const finish = (value: boolean) => { clearTimeout(timer); stop(); resolve(value); };
      const stop = this.subscribe(() => { if (ready()) finish(true); });
    });
  }
}
