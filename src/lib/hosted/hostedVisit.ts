/**
 * A player's side of a hosted page: asks the host for the view, passes inputs
 * on and shows what comes back. It decides nothing. While the host can't be
 * reached, or doesn't answer, play is paused.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';
import { siteContentProblem } from '@/lib/sites/siteDocument';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { INPUT_MAX_CHARS } from './hostedPage';
import { HOSTED_CHANNEL, TO_PLAYER_MAX_CHARS, type GameResult, type HostedMesh, type ToHost, type ToPlayer } from './hostedWire';
import type { VaultNotice } from './pageVault';

export type VisitStatus =
  /** Not asked yet, or waiting for the host's device. */
  | 'connecting'
  | 'live'
  /** Was live. Nothing counts until the host answers again. */
  | 'paused'
  /** The host's device answered, and doesn't host this page now. */
  | 'closed';

export interface VisitState {
  status: VisitStatus;
  view: SiteContent | null;
  /** Counts up with each view, so a new one gets a new frame. */
  views: number;
  result: GameResult | null;
  vault: VaultNotice | null;
  /** The rules failed on the last message. */
  failed: boolean;
}

const ASK_AGAIN_MS = 3_000;
/** The host may be a moment from seeing this account proven. */
const PROOF_WAIT_MS = 600;
const ANSWER_WAIT_MS = 10_000;
/** While nothing else is asked, the host is asked this often whether it is still there. */
const PING_EVERY_MS = 6_000;

function readView(raw: unknown): SiteContent | null {
  const { title, html, css, js } = (raw ?? {}) as Record<string, unknown>;
  if (typeof title !== 'string' || typeof html !== 'string' || typeof css !== 'string' || typeof js !== 'string') return null;
  const view = { title, html, css, js };
  return siteContentProblem(view) ? null : view;
}

export class HostedVisit {
  private state: VisitState = { status: 'connecting', view: null, views: 0, result: null, vault: null, failed: false };
  private readonly listeners = new Set<() => void>();
  private readonly inbox = new PartInbox();
  private stops: Array<() => void> = [];
  private stamp = '';
  private n = 0;
  /** When the host was last asked for the page, until it answers. */
  private asked = -Infinity;
  /** The message an answer is due for, and since when. */
  private due: { n: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(private readonly site: { address: string; authorId: string; hostPeerId: string }, private readonly mesh: HostedMesh) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getState = (): VisitState => this.state;

  start(): void {
    const again = setInterval(() => { if (this.state.status !== 'live') this.open(); }, ASK_AGAIN_MS);
    const ping = setInterval(() => {
      if (this.state.status === 'live' && !this.due) this.ask({ t: 'ping', page: this.site.address, n: ++this.n });
    }, PING_EVERY_MS);
    this.stops = [
      this.mesh.onMessage(HOSTED_CHANNEL, (peerId, raw) => {
        if (peerId !== this.site.hostPeerId || !this.reachable()) return;
        const msg = this.inbox.take(peerId, raw, TO_PLAYER_MAX_CHARS) as ToPlayer | null;
        if (msg?.page === this.site.address) this.take(msg);
      }),
      this.mesh.onPeersChange(() => { if (!this.reachable()) this.pause(); else if (this.state.status !== 'live') this.open(); }),
      () => clearInterval(again),
      () => clearInterval(ping),
    ];
    this.open();
  }

  stop(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.settled();
  }

  /** Pass an input from the page on. It is refused here only when it could never be read there. */
  input(data: string): void {
    if (this.state.status === 'live' && data.length <= INPUT_MAX_CHARS) this.ask({ t: 'input', page: this.site.address, n: ++this.n, data });
  }

  restart(): void {
    if (this.state.status === 'live') this.ask({ t: 'restart', page: this.site.address, n: ++this.n });
  }

  /** The device named in the signed page, on a direct link where it proved to be its author's. */
  private reachable(): boolean {
    const { hostPeerId, authorId } = this.site;
    return this.mesh.getPeerIds().includes(hostPeerId) && this.mesh.provenUserId(hostPeerId) === authorId;
  }

  private open(): void {
    if (!this.reachable()) { this.asked = -Infinity; this.pause(); return; }
    if (performance.now() - this.asked < ASK_AGAIN_MS - 100) return;
    this.asked = performance.now();
    this.post({ t: 'open', page: this.site.address, ...(this.stamp ? { stamp: this.stamp } : {}) });
  }

  private ask(msg: Exclude<ToHost, { t: 'open' }>): void {
    if (!this.reachable()) { this.pause(); return; }
    // The oldest unanswered message sets the time: a page that keeps sending can't put the pause off.
    if (!this.due) this.due = { n: msg.n, timer: setTimeout(() => this.pause(), ANSWER_WAIT_MS) };
    this.post(msg);
  }

  private post(msg: ToHost): void {
    void sendInParts(this.mesh, HOSTED_CHANNEL, this.site.hostPeerId, msg).then((sent) => { if (!sent) this.pause(); });
  }

  private take(msg: ToPlayer): void {
    if (msg.t !== 'view') this.asked = -Infinity;
    switch (msg.t) {
      case 'view': {
        const view = msg.view === undefined ? this.state.view : readView(msg.view);
        if (!view || typeof msg.stamp !== 'string') return;
        // The same version again leaves the page as it stands.
        const fresh = msg.stamp !== this.stamp || !this.state.view;
        this.stamp = msg.stamp;
        this.set({ ...(fresh ? { view, views: this.state.views + 1 } : {}), vault: msg.vault ?? null });
        return;
      }
      case 'result':
        if (!this.state.view || !msg.result || typeof msg.result !== 'object') return;
        this.answered(msg.n);
        this.set({ status: 'live', result: msg.result, vault: msg.vault ?? null, failed: false });
        return;
      case 'pong':
      case 'skipped': this.answered(msg.n); return;
      case 'failed': this.answered(msg.n); this.pause(true); return;
      case 'again': this.settled(); this.set({ status: 'paused' }); this.open(); return;
      case 'closed': this.settled(); this.set({ status: 'closed' }); return;
      case 'unproven': {
        const timer = setTimeout(() => { if (this.state.status !== 'live') this.open(); }, PROOF_WAIT_MS);
        this.stops.push(() => clearTimeout(timer));
        return;
      }
      default:
    }
  }

  private answered(n: number): void {
    if (!this.due || n < this.due.n) return;
    this.settled();
    // Later messages are still on their way.
    if (n < this.n) this.due = { n: n + 1, timer: setTimeout(() => this.pause(), ANSWER_WAIT_MS) };
  }

  private settled(): void {
    clearTimeout(this.due?.timer);
    this.due = null;
  }

  private pause(failed = this.state.failed): void {
    this.settled();
    this.set({ status: this.state.view ? 'paused' : 'connecting', failed });
  }

  private set(change: Partial<VisitState>): void {
    const next = { ...this.state, ...change };
    if ((Object.keys(next) as Array<keyof VisitState>).every((key) => next[key] === this.state[key])) return;
    this.state = next;
    for (const fn of [...this.listeners]) fn();
  }
}
