/**
 * A bot's side of the connection to its caretaker, in the bot's own tab.
 *
 * The session's key lives only in this object: nothing is stored, so a reload
 * or another tab is a new session that the caretaker approves anew. A lost
 * connection is not: the same key picks up where it was.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';
import {
  Inbox, makeBotKeys, MAX_MESSAGE_CHARS, proveLink, signCall, type BotKeys, type BotTask, type Changes, type HotBoxMesh,
} from '@/lib/hotbox/hotboxWire';
import type { AgentInvite } from './agentInvite';
import type { AgentStanding } from './agentStore';
import { AGENT_CHANNEL, linkName, post, type AgentCall, type AgentEnd, type AgentFailure, type AgentReply, type ToAgent } from './agentWire';

export type AgentStatus = 'connecting' | 'unknown' | AgentStanding | AgentEnd;
type Failed = { ok: false; reason: AgentFailure | AgentEnd | 'offline' | 'timeout'; message: string };
export type AgentResult = Extract<AgentReply, { ok: true }> | Failed;

const HELLO_AGAIN_MS = 5_000;
const CALL_WAIT_MS = 60_000;
export const ENDED: Record<AgentEnd, string> = {
  expired: 'Nobody approved this session within 20 minutes. Reload the page to wait again.',
  declined: 'Your caretaker declined this session. Reload the page to ask again.',
  locked: 'Too many wrong codes. Reload the page to start a new session.',
  revoked: 'Your caretaker revoked this session. Reload the page to ask again.',
};
const UNKNOWN = "Your caretaker's browser doesn't know this link. They may be signed out there, or have removed you.";
const isOver = (status: AgentStatus): status is AgentEnd => status in ENDED;
const failed = (reason: Failed['reason'], message: string): Failed => ({ ok: false, reason, message });

export class AgentClient {
  status: AgentStatus = 'connecting';
  /** The name the caretaker gave this bot. */
  name = '';
  private keys: BotKeys | null = null;
  private nonce = '';
  private n = 0;
  /** A hello is on its way. A second one would start a second session, and what was called in the first is lost. */
  private greeting = false;
  /** The version of each lent page last read or written, which a write has to build on. */
  private readonly base = new Map<string, string>();
  private readonly offered = new Set<string>();
  /** Tasks `nextTask` has handed out. */
  private readonly offeredTasks = new Set<string>();
  private readonly inbox = new Inbox();
  private readonly calls = new Map<string, (reply: AgentReply | null) => void>();
  private readonly listeners = new Set<() => void>();
  /** Counts the times the caretaker's pages changed. */
  private pagesTold = 0;
  private stops: Array<() => void> = [];

  constructor(readonly invite: AgentInvite, private readonly mesh: HotBoxMesh) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getStatus = (): AgentStatus => this.status;
  getPagesTold = (): number => this.pagesTold;

  /** Connect as soon as the caretaker's browser is there, and again after every break. */
  async start(): Promise<void> {
    this.keys ??= await makeBotKeys();
    const { hostPeerId } = this.invite;
    const timer = setInterval(() => { this.greeting = false; this.greet(); }, HELLO_AGAIN_MS);
    this.stops = [
      this.mesh.onMessage(AGENT_CHANNEL, (peerId, raw) => {
        if (peerId !== hostPeerId) return;
        const msg = this.inbox.take(peerId, raw, MAX_MESSAGE_CHARS) as ToAgent | null;
        if (msg) this.take(msg);
      }),
      this.mesh.onPeersChange(() => {
        if (this.mesh.getPeerIds().includes(hostPeerId)) this.greet();
        else if (this.nonce) this.lose();
      }),
      () => clearInterval(timer),
    ];
    this.greet();
  }

  stop(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.lose();
  }

  /** Say the one-time code the caretaker handed over. */
  confirm(code: string | number): Promise<AgentResult> { return this.call({ op: 'confirm', code: String(code) }); }

  /** Resolves with the next page the caretaker asks for help with, however long that takes. */
  async nextPage(): Promise<AgentResult> {
    for (;;) {
      const told = this.pagesTold;
      const got = await this.call({ op: 'pages' });
      if (!got.ok) return got;
      const next = (got.pages as { id: string }[]).filter((page) => !this.offered.has(page.id)).pop();
      if (next) {
        this.offered.add(next.id);
        return { ok: true, page: next };
      }
      await this.until(() => this.pagesTold !== told || this.status !== 'paired');
      if (isOver(this.status)) return failed(this.status, ENDED[this.status]);
    }
  }

  /** Resolves with the next task the caretaker writes for a lent page, with that page. */
  async nextTask(): Promise<AgentResult> {
    for (;;) {
      const told = this.pagesTold;
      const got = await this.call({ op: 'pages' });
      if (!got.ok) return got;
      for (const { id, title, tasks } of got.pages as { id: string; title: string; tasks?: BotTask[] }[]) {
        const task = tasks?.find((one) => !one.done && !this.offeredTasks.has(one.id));
        if (!task) continue;
        this.offeredTasks.add(task.id);
        return { ok: true, page: { id, title }, task };
      }
      await this.until(() => this.pagesTold !== told || this.status !== 'paired');
      if (isOver(this.status)) return failed(this.status, ENDED[this.status]);
    }
  }

  /** Tell the caretaker a task is done. */
  doneTask(id: string, task: string, note = ''): Promise<AgentResult> { return this.call({ op: 'doneTask', id, task, note }); }

  async readPage(id: string): Promise<AgentResult> {
    const got = await this.call({ op: 'readPage', id });
    if (got.ok) this.base.set(id, String(got.version));
    return got;
  }

  /** Save the parts given over the version last read or written here. */
  async writePage(id: string, changes: Changes | SiteContent, note = ''): Promise<AgentResult> {
    const base = this.base.get(id);
    if (!base) return failed('changed', 'Read the page first.');
    const got = await this.call({ op: 'writePage', id, base, changes, note });
    if (got.ok) this.base.set(id, String(got.version));
    return got;
  }

  async call(call: AgentCall): Promise<AgentResult> {
    if (!(await this.until(() => !!this.nonce || this.status === 'unknown' || isOver(this.status), CALL_WAIT_MS))) {
      return failed('offline', "Your caretaker's browser can't be reached. It has to be open and online.");
    }
    if (isOver(this.status)) return failed(this.status, ENDED[this.status]);
    if (!this.nonce) return failed('gone', UNKNOWN);
    const id = crypto.randomUUID();
    const unsigned = { id, n: ++this.n, body: JSON.stringify(call) };
    const sig = await signCall(this.keys!, linkName(this.invite.botId), this.nonce, unsigned);
    const reply = await new Promise<AgentReply | null | undefined>((resolve) => {
      const timer = setTimeout(() => settle(undefined), CALL_WAIT_MS);
      const settle = (got: AgentReply | null | undefined) => { clearTimeout(timer); this.calls.delete(id); resolve(got); };
      this.calls.set(id, settle);
      void post(this.mesh, this.invite.hostPeerId, { t: 'call', ...unsigned, sig }).then((sent) => { if (!sent) settle(null); });
    });
    if (reply) return reply;
    if (isOver(this.status)) return failed(this.status, ENDED[this.status]);
    return reply === null
      ? failed('offline', "The connection to your caretaker's browser was lost. Look whether this arrived before you repeat it.")
      : failed('timeout', "Your caretaker's browser did not answer. Look whether this arrived before you repeat it.");
  }

  private greet(): void {
    const { hostPeerId, botId, secret } = this.invite;
    if (!this.keys || this.nonce || this.greeting || isOver(this.status) || !this.mesh.getPeerIds().includes(hostPeerId)) return;
    const key = this.keys.publicKey;
    this.greeting = true;
    void proveLink(secret, linkName(botId), key)
      .then((proof) => post(this.mesh, hostPeerId, { t: 'hello', bot: botId, key, proof }))
      .then((sent) => { if (!sent) this.greeting = false; });
  }

  private take(msg: ToAgent): void {
    switch (msg.t) {
      case 'session':
        // A second hello was answered too: only the newest session counts.
        this.drop();
        this.nonce = msg.nonce;
        this.n = 0;
        this.name = msg.name;
        this.pagesTold++;
        this.set(msg.standing);
        return;
      case 'standing': this.set(msg.standing); return;
      case 'unknown': this.drop(); this.set('unknown'); return;
      case 'again': this.lose(); this.greet(); return;
      case 'ended':
        if (!(msg.reason in ENDED)) return;
        this.set(msg.reason);
        this.lose();
        return;
      case 'pages': this.pagesTold++; this.set(this.status); return;
      case 'reply': this.calls.get(msg.id)?.(msg.reply); return;
      default:
    }
  }

  /** The connection is gone; the session may not be. */
  private lose(): void {
    this.drop();
    if (!isOver(this.status)) this.set('connecting');
  }

  private drop(): void {
    this.nonce = '';
    this.greeting = false;
    this.inbox.forget(this.invite.hostPeerId);
    for (const settle of [...this.calls.values()]) settle(null);
  }

  private set(status: AgentStatus): void {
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
