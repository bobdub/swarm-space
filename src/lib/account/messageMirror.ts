/**
 * messageMirror — a member's direct messages, the same on their own devices.
 *
 * Each device keeps its own sessions with other people and its own key for the
 * messages it stores; neither is ever shared. What two devices of one account
 * hand each other is the messages themselves (`chat/handedLines.ts`), straight
 * over their own link and only once each has proved it holds the account's
 * key. They are not put in the sealed parcels other peers carry
 * (`accountParcels.ts`): a conversation never goes to anyone outside it. What
 * does go there is a hint that something is waiting (`waitingMessages.ts`).
 *
 * A history can be long, so only ids and states are compared, and words are
 * opened just before they are sent, one page at a time. While direct messages
 * are locked no words are sent or stored, and it goes on after the unlock. A
 * message missing here was lost, never deleted (nothing in the app deletes
 * one), so the other device brings it back.
 *
 *   hi     tell me what you hold (repeated until answered)
 *   have   [id, state] of every message, in pages
 *   lines  messages the other lacks, or knows less of
 *   got    [id, state] of those, now stored: the next page may come
 */
import { networkScoped } from '@/lib/blockchain/network';
import { stateOf, type HandedLine } from '@/lib/chat/handedLines';
import type { DirectMessageEvent, DirectMessenger } from '@/lib/chat/directMessages';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import type { AccountMesh } from './accountMirror';
import { readReaction } from '@/lib/chat/reactions';
import { IDS_KEPT, waitingMessages, type WaitingMessages } from './waitingMessages';

export const MESSAGE_CHANNEL = networkScoped('account:messages');
const TICK_MS = 5_000;
const HI_AGAIN_MS = 30_000;
/** An answer this late isn't coming: greet the device afresh. */
const ANSWER_MS = 60_000;
/** Messages and their receipts in a burst go out together. */
const BURST_MS = 250;
/** Going through the whole store takes a while; what happens in this tab is known without it. */
const LOOK_MS = 60_000;
const IDS_PER_PAGE = 2_000;
const LINES_PER_PAGE = 200;
/** A page closes once it holds this many characters. */
const PAGE_CHARS = 200_000;
const MAX_CHARS = 1_000_000;

export type MessageSource = Pick<DirectMessenger, 'identity' | 'held' | 'handOver' | 'takeOver' | 'subscribe'>;
type States = Map<string, number>;

interface OwnDevice {
  saidHiAt: number;
  /** What it holds; null until it has told us all of it. */
  holds: States | null;
  coming: States;
  /** When the page it hasn't answered yet was sent. */
  sentAt: number | null;
}

/** Pairs of id and state from another device. */
const pairs = (raw: unknown): [string, number][] => (Array.isArray(raw) ? raw.slice(0, IDS_PER_PAGE) : [])
  .filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && Number.isFinite(p[1]));
const raise = (states: States, id: string, state: number) => { states.set(id, Math.max(states.get(id) ?? 0, state)); };

export class MessageMirror {
  private devices = new Map<string, OwnDevice>();
  private readonly inbox = new PartInbox();
  private source: MessageSource | null = null;
  private offSource: (() => void) | null = null;
  /** State of every message here, newest first. */
  private index: States = new Map();
  private lookedAt = -Infinity;
  /** What happened in this tab since. */
  private news: States = new Map();
  /** When each record here was sent. */
  private dates = new Map<string, number>();
  /** Whether a record is a message to tell of: not a reaction, nor one whose words can't be opened. */
  private isLine = new Map<string, boolean>();
  private noted = false;
  private queue: Promise<unknown> = Promise.resolve();
  private burst: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly mesh: AccountMesh,
    /** The signed-in member; null for guests and signed-out visitors. */
    private readonly member: () => string | null,
    private readonly messenger: () => MessageSource | null,
    private readonly now: () => number = Date.now,
    private readonly waiting: WaitingMessages = waitingMessages,
  ) {}

  start(): () => void {
    const off = this.mesh.onMessage(MESSAGE_CHANNEL, (peerId, raw) => { void this.receive(peerId, raw); });
    const timer = setInterval(() => { void this.tick(); }, TICK_MS);
    void this.tick();
    return () => { off(); this.offSource?.(); clearInterval(timer); if (this.burst) clearTimeout(this.burst); };
  }

  tick(): Promise<void> {
    return this.inTurn(async () => {
      const me = this.follow();
      const own = me ? this.mesh.getConnectedPeerIds().filter((id) => this.mesh.provenUserId(id) === me) : [];
      // Alone, the store is only gone through for what is new.
      const isNew = this.lookedAt === -Infinity || this.news.size > 0;
      if ((own.length > 0 || isNew) && !await this.look()) { this.waiting.clear(); return; }
      if (me) await this.hint(me);
      for (const peerId of own) {
        const device = this.deviceFor(peerId);
        if (device.sentAt !== null && this.now() - device.sentAt > ANSWER_MS) this.devices.delete(peerId);
        else if (device.holds) await this.sendNext(peerId);
        else if (this.now() - device.saidHiAt >= HI_AGAIN_MS) {
          device.saidHiAt = this.now();
          await this.tell(peerId, { kind: 'hi' });
        }
      }
    });
  }

  receive(peerId: string, raw: unknown): Promise<void> {
    // Before anything is kept: only this member's own devices are listened to.
    if (!this.isOwn(peerId)) return Promise.resolve();
    const msg = this.inbox.take(peerId, raw, MAX_CHARS);
    if (!msg) return Promise.resolve();
    return this.inTurn(async () => {
      if (!this.follow() || !this.isOwn(peerId) || !await this.look()) return;
      const device = this.deviceFor(peerId);
      if (msg.kind === 'hi') {
        const all = [...this.index];
        for (let i = 0; i === 0 || i < all.length; i += IDS_PER_PAGE) {
          const last = i + IDS_PER_PAGE >= all.length;
          if (!await this.tell(peerId, { kind: 'have', first: i === 0, last, of: all.slice(i, i + IDS_PER_PAGE) })) return;
        }
      } else if (msg.kind === 'have') {
        if (msg.first) device.coming = new Map();
        for (const [id, state] of pairs(msg.of)) device.coming.set(id, state);
        if (!msg.last) return;
        device.holds = device.coming;
        device.coming = new Map();
        await this.sendNext(peerId);
      } else if (msg.kind === 'lines' && Array.isArray(msg.lines)) {
        const lines = msg.lines.slice(0, LINES_PER_PAGE) as (Partial<HandedLine> | null)[];
        const taken = await this.source!.takeOver(lines);
        // Locked just now: unanswered, so it is sent again.
        if (!taken) return;
        for (const line of taken) {
          raise(this.index, line.id, line.state);
          this.dates.set(line.id, line.ts);
          this.isLine.delete(line.id);
          this.noted = false;
          if (device.holds) raise(device.holds, line.id, line.state);
        }
        // Answered for all of them: one that was refused would only be refused again.
        await this.tell(peerId, { kind: 'got', of: lines.map((l) => [l?.id, l?.state]) });
        // Another device here may lack them too.
        if (taken.length > 0) this.soon();
      } else if (msg.kind === 'got') {
        for (const [id, state] of pairs(msg.of)) if (device.holds) raise(device.holds, id, state);
        device.sentAt = null;
        await this.sendNext(peerId);
      }
    });
  }

  private soon(): void {
    this.burst ??= setTimeout(() => { this.burst = null; void this.tick(); }, BURST_MS);
  }

  /** One page of what this device lacks; the next waits for its answer. */
  private async sendNext(peerId: string): Promise<void> {
    const device = this.devices.get(peerId);
    if (!device?.holds || device.sentAt !== null) return;
    const ids: string[] = [];
    for (const [id, state] of this.index) {
      if ((device.holds.get(id) ?? -1) < state && ids.push(id) === LINES_PER_PAGE) break;
    }
    if (ids.length === 0) return;
    const lines = await this.source!.handOver(ids);
    if (!lines) return;
    // Words that can't be opened here can't be handed over: don't try them every time.
    const opened = new Set(lines.map((l) => l.id));
    for (const id of ids) if (!opened.has(id)) device.holds.set(id, Infinity);
    if (lines.length === 0) { this.soon(); return; }
    let size = 0;
    const end = lines.findIndex((l) => (size += JSON.stringify(l).length) > PAGE_CHARS);
    device.sentAt = this.now();
    await this.tell(peerId, { kind: 'lines', lines: end < 0 ? lines : lines.slice(0, end + 1) });
  }

  /** Bring the index up to date. False while direct messages are locked or not running. */
  private async look(): Promise<boolean> {
    const { source } = this;
    if (!source) return false;
    if (this.now() - this.lookedAt >= LOOK_MS) {
      const at = this.now();
      const held = await source.held();
      if (!held) return false;
      held.sort((a, b) => b.timestamp - a.timestamp);
      this.index = new Map(held.map((r) => [r.id, stateOf(source.identity.userId, r)]));
      this.dates = new Map(held.map((r) => [r.id, r.timestamp]));
      this.lookedAt = at;
      this.noted = false;
    }
    for (const [id, state] of this.news) raise(this.index, id, state);
    this.news.clear();
    return true;
  }

  /** Tell the member's other devices what is here, and the member what is only there. */
  private async hint(me: string): Promise<void> {
    if (!this.noted) {
      const last = await this.lastLines();
      if (last) { this.waiting.note(me, last, this.now()); this.noted = true; }
    }
    this.waiting.look(me, (id) => this.index.has(id), this.now());
  }

  /** The newest messages here. Only their words tell them from reactions, so just as many are opened as it takes; null while locked. */
  private async lastLines(): Promise<[string, number][] | null> {
    const byAge = [...this.dates].sort((a, b) => b[1] - a[1]);
    const found: [string, number][] = [];
    for (let i = 0; i < byAge.length && found.length < IDS_KEPT; i += IDS_KEPT) {
      const page = byAge.slice(i, i + IDS_KEPT);
      const unread = page.map(([id]) => id).filter((id) => !this.isLine.has(id));
      if (unread.length > 0) {
        const lines = await this.source!.handOver(unread);
        if (!lines) return null;
        for (const id of unread) this.isLine.set(id, false);
        for (const line of lines) this.isLine.set(line.id, !readReaction(line.text));
      }
      found.push(...page.filter(([id]) => this.isLine.get(id)));
    }
    return found;
  }

  /** Forget devices that left, and everything when someone else signs in. */
  private follow(): string | null {
    const me = this.member();
    const messenger = this.messenger();
    const source = me && messenger?.identity.userId === me ? messenger : null;
    if (source !== this.source) {
      this.offSource?.();
      this.source = source;
      this.offSource = source?.subscribe((e) => this.heard(source, e)) ?? null;
      this.devices.clear();
      this.index = new Map();
      this.news.clear();
      this.dates.clear();
      this.isLine.clear();
      this.waiting.clear();
      this.lookedAt = -Infinity;
    }
    for (const peerId of [...this.devices.keys()]) if (!this.isOwn(peerId)) this.forget(peerId);
    return source ? me : null;
  }

  private heard(source: MessageSource, e: DirectMessageEvent): void {
    if ((e.type !== 'message' && e.type !== 'status') || source !== this.source) return;
    raise(this.news, e.record.id, stateOf(source.identity.userId, e.record));
    this.dates.set(e.record.id, e.record.timestamp);
    this.noted = false;
    if (this.devices.size > 0) this.soon();
  }

  private isOwn(peerId: string): boolean {
    const me = this.member();
    return me !== null && this.mesh.provenUserId(peerId) === me;
  }

  private deviceFor(peerId: string): OwnDevice {
    let device = this.devices.get(peerId);
    if (!device) this.devices.set(peerId, device = { saidHiAt: -Infinity, holds: null, coming: new Map(), sentAt: null });
    return device;
  }

  private forget(peerId: string): void {
    this.devices.delete(peerId);
    this.inbox.forget(peerId);
  }

  /** Send, or forget the device so it is greeted again. */
  private async tell(peerId: string, message: object): Promise<boolean> {
    const ok = this.isOwn(peerId) && await sendInParts(this.mesh, MESSAGE_CHANNEL, peerId, message);
    if (!ok) this.forget(peerId);
    return ok;
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work).catch((err) => { console.warn('[MessageMirror]', err); });
    this.queue = run;
    return run;
  }
}
