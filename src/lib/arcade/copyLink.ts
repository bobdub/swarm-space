/**
 * Getting one game onto this device: asks whoever may have it, passes a copy
 * code on, and keeps what comes back once it is the game its author signed for.
 */
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { hashBytes } from '@/lib/sites/siteRecord';
import { saveCopy, saveReceipt } from './arcadeStore';
import { ARCADE_CHANNEL, readToPlayer, TO_PLAYER_MAX_CHARS, type ArcadeMesh, type ToHolder, type ToPlayer } from './arcadeWire';
import { isForSale, type ArcadeGame, type CopyInfo } from './gameListing';

/** A game that travels as a copy. */
export type CopiedGame = ArcadeGame & { copy: CopyInfo };

/** `offer`: is the author there to sell it? `copy`: send it. `code`: here is a copy code for it. */
export type Wanted = { want: 'offer' } | { want: 'copy' } | { want: 'code'; code: string };

export type LinkState =
  /** Looking for a device that has the game. */
  | { step: 'looking' }
  /** The author's device is there and sells it for this much. */
  | { step: 'offered'; priceSwarm: number | null; at: number }
  /** Asked, and the payment isn't on the author's ledger yet. */
  | { step: 'settling' }
  | { step: 'receiving'; progress: number }
  | { step: 'here' }
  /** `code`: that code isn't good. `different`: what came isn't what the listing names. `storage`: it could not be kept. */
  | { step: 'stopped'; why: 'code' | 'different' | 'storage' | 'gone' };

const ASK_EVERY_MS = 4_000;
/** The host may be a moment from seeing this account proven. */
const PROOF_WAIT_MS = 700;
/** With no part of a game arriving for this long, it is asked for again. */
const STALL_MS = 20_000;

export class CopyLink {
  private state: LinkState = { step: 'looking' };
  private readonly listeners = new Set<() => void>();
  private readonly inbox = new PartInbox();
  private stops: Array<() => void> = [];
  private soon: ReturnType<typeof setTimeout> | undefined;
  /** When a part of the game last came in. */
  private movedAt = -Infinity;
  /** Who was asked for the game itself. Nobody else's answer counts. */
  private from: string | null = null;
  private done = false;
  /** The version that is wanted: what the listing names, or what the author's own device says it gives now. */
  private hash: string;

  constructor(
    private readonly game: CopiedGame,
    private wanted: Wanted,
    private readonly me: string | undefined,
    private readonly mesh: ArcadeMesh,
  ) { this.hash = game.copy.hash; }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getState = (): LinkState => this.state;

  start(): void {
    const timer = setInterval(() => this.ask(), ASK_EVERY_MS);
    this.stops = [
      this.mesh.onMessage(ARCADE_CHANNEL, (peerId, raw) => this.take(peerId, raw)),
      this.mesh.onPeersChange(() => {
        if (this.from && !this.mesh.getPeerIds().includes(this.from)) {
          this.inbox.forget(this.from);
          this.from = null;
          this.movedAt = -Infinity;
          if (this.state.step !== 'here') this.set({ step: 'looking' });
        }
        this.ask();
      }),
      () => clearInterval(timer),
    ];
    this.ask();
  }

  stop(): void {
    this.done = true;
    clearTimeout(this.soon);
    for (const stop of this.stops) stop();
    this.stops = [];
  }

  /** The member paid, so now the copy is due. */
  fetch(): void {
    this.wanted = { want: 'copy' };
    this.set({ step: 'settling' });
    this.ask();
  }

  private set(state: LinkState): void {
    this.state = state;
    for (const fn of [...this.listeners]) fn();
  }

  private finish(state: LinkState): void {
    this.stop();
    this.set(state);
  }

  private send(peerId: string, message: ToHolder): void {
    void sendInParts(this.mesh, ARCADE_CHANNEL, peerId, message);
  }

  private ask(): void {
    if (this.done || performance.now() - this.movedAt < STALL_MS) return;
    const { address, copy: { hash, host } } = this.game;
    const here = this.mesh.getPeerIds();
    if (this.from) this.inbox.forget(this.from);
    this.from = null;
    if (!isForSale(this.game)) {
      // Anybody may have a free game; the first to say so is asked for it.
      for (const peerId of here) this.send(peerId, { t: 'ask', game: address, hash });
      return;
    }
    if (!here.includes(host)) return;
    this.from = host;
    if (this.wanted.want === 'code') {
      this.movedAt = performance.now();
      this.send(host, { t: 'code', game: address, code: this.wanted.code });
    } else {
      // Also asked before the game itself: the answer says whether a copy is due.
      this.send(host, { t: 'offer', game: address });
    }
  }

  private get(peerId: string): void {
    this.from = peerId;
    this.movedAt = performance.now();
    this.send(peerId, { t: 'get', game: this.game.address, hash: this.hash });
  }

  private take(peerId: string, raw: unknown): void {
    if (this.done || !this.mesh.getPeerIds().includes(peerId)) return;
    if (peerId === this.from) {
      const { i, of } = (raw ?? {}) as { i?: unknown; of?: unknown };
      if (typeof i === 'number' && typeof of === 'number' && of > 1) {
        this.movedAt = performance.now();
        this.set({ step: 'receiving', progress: Math.min(1, (i + 1) / of) });
      }
    }
    const msg = readToPlayer(this.inbox.take(peerId, raw, TO_PLAYER_MAX_CHARS));
    if (msg?.game === this.game.address) void this.hear(peerId, msg);
  }

  private async hear(peerId: string, msg: ToPlayer): Promise<void> {
    if (msg.t === 'have') {
      if (!this.from && msg.hash === this.game.copy.hash && !isForSale(this.game)) this.get(peerId);
      return;
    }
    if (peerId !== this.from) return;
    if (msg.t === 'copy') { await this.keep(msg.html); return; }
    if (msg.t === 'offer') {
      if (msg.yours) {
        if (this.mesh.provenUserId(peerId) === this.game.authorId) this.hash = msg.hash;
        this.get(peerId);
      }
      // Asked again as long as the offer stands open, so the price shown is the present one.
      else this.set(this.wanted.want === 'offer' ? { step: 'offered', priceSwarm: msg.priceSwarm, at: Date.now() } : { step: 'settling' });
      return;
    }
    this.movedAt = -Infinity;
    if (msg.why === 'code') this.finish({ step: 'stopped', why: 'code' });
    else if (msg.why === 'gone' && isForSale(this.game)) this.finish({ step: 'stopped', why: 'gone' });
    else if (msg.why === 'unproven') this.soon = setTimeout(() => this.ask(), PROOF_WAIT_MS);
  }

  private async keep(html: string): Promise<void> {
    if ((await hashBytes(new TextEncoder().encode(html))) !== this.hash) { this.finish({ step: 'stopped', why: 'different' }); return; }
    const { hash } = this;
    const { address, title, authorName } = this.game;
    const buyer = isForSale(this.game) ? this.me ?? null : null;
    try {
      await saveCopy({ address, owner: buyer, title, authorName, html, hash, at: Date.now() });
    } catch (error) {
      console.warn('[arcade] a game could not be kept', error);
      this.finish({ step: 'stopped', why: 'storage' });
      return;
    }
    if (buyer) await saveReceipt(buyer, this.game, true).catch((error) => console.warn('[arcade] a receipt could not be kept', error));
    this.finish({ step: 'here' });
  }
}
