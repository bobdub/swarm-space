/**
 * Room direct web: keeps one link per room member and decides, for each pair,
 * whether traffic goes straight across or through somebody else.
 *
 *   direct    the data channel is open and an echoed probe proved it carries
 *             both ways. Nothing is relayed for this pair.
 *   wait      the channel is opening, is being calibrated, or has gone
 *             unsteady. Call setup is held for a moment instead of being
 *             handed to a relay too early.
 *   fallback  the channel did not open in time, dropped, or stopped
 *             answering. This pair's messages go through another member while
 *             direct knocks carry on in the background.
 *
 * The timing comes from Custom Secure Q (`manifoldPad.standalone.ts`): the
 * same echoed probes, ℓ_min / ℓ_max / σ and elastic horizon. Nothing is
 * encrypted, padded or refused here; a late echo only means "look again".
 *
 * Pure state with injected effects, so it is testable without WebRTC. It never
 * closes a channel, never evicts a member and never carries media.
 */

import {
  PROBES_PER_LOOP,
  TensionBuffer,
  deriveMetric,
  measureLoop,
  type ProbeSample,
  type QMetric,
} from '@/lib/security/manifoldPad.standalone';

export type RoomLinkState = 'direct' | 'wait' | 'fallback';

/** How long a new or dropped channel may take to open before the pair falls back. */
export const OPEN_HORIZON_MS = 1_500;
/** A calibration loop with no echo for this long is given up and started again. */
export const PROBE_TIMEOUT_MS = 4_000;
/** Unanswered probes in a row before an open channel counts as lost. */
export const MAX_MISSED_PROBES = 3;
/** A calibrated link is checked with one small probe this often. */
export const HEALTH_PROBE_MS = 7_000;
/**
 * An echo this quick is never late, however tight the baseline: a busy 3D
 * frame on either side delays an echo without anything being wrong.
 */
export const LATE_FLOOR_MS = 250;
/** Late echoes in a row before the link is measured afresh. */
export const MAX_LATE_ECHOES = 2;
/** Waits between direct knocks while a pair has no channel; the last repeats. */
export const KNOCK_BACKOFF_MS = [3_000, 6_000, 12_000, 24_000, 48_000, 60_000];
/** How long to wait for the other members' answers to a witness check. */
export const WITNESS_WAIT_MS = 3_000;

export interface RoomDirectWebDeps {
  /** Local time, for timeouts. */
  now(): number;
  /** The shared network clock, for probe stamps. */
  clock(): number;
  /** An open data channel to this peer exists. */
  isOpen(peerId: string): boolean;
  /** Send one probe on the direct channel only. False when it could not be sent. */
  sendProbe(peerId: string, probe: { id: string; t0: number }): boolean | Promise<boolean>;
  /** Knock through the members who can reach this peer, and dial it. */
  knock(peerId: string): void;
  /** Ask the members we reach whether they still see this peer. Returns how many were asked. */
  askWitnesses(peerId: string, id: string): number;
  /** Another member still sees this peer. */
  onWitnessed(peerId: string, witnessId: string): void;
  /** Send the mesh's own ping on this channel; every app version answers it. */
  meshPing(peerId: string): void;
  /** Round trip of a mesh ping answered at or after `since` (local time), or null. */
  meshRttMs(peerId: string, since: number): number | null;
  /** The pair's state changed. */
  onState(peerId: string, state: RoomLinkState): void;
  /** The pair's proven direct link was gained or lost. */
  onProven(peerId: string, proven: boolean): void;
}

interface Link {
  state: RoomLinkState;
  open: boolean;
  /** Start of the current opening attempt; null once it fell back. */
  openingSince: number | null;
  /** This channel answered a probe loop, and has not been lost since. */
  proven: boolean;
  /** Fell back since the last proven link, so the fallback must not be retired yet. */
  recovering: boolean;
  metric: QMetric | null;
  buffer: TensionBuffer | null;
  rttMs: number | null;
  /** Samples of the calibration loop under way, or null when none is. */
  loop: ProbeSample[] | null;
  /** The probe we are waiting on. */
  waiting: { id: string; t0: number; at: number } | null;
  nextProbeAt: number;
  everEchoed: boolean;
  missed: number;
  late: number;
  knocks: number;
  nextKnockAt: number;
  /** Witness id -> whether they have a proven direct link to this peer themselves. */
  witness: { id: string; askedAt: number; seenBy: Map<string, boolean> } | null;
}

export interface RoomLinkInfo {
  peerId: string;
  state: RoomLinkState;
  rttMs: number | null;
  metric: QMetric | null;
  /** Members who said they still see this peer, newest check only. */
  seenBy: string[];
}

export class RoomDirectWeb {
  private readonly links = new Map<string, Link>();
  private seq = 0;

  constructor(private readonly deps: RoomDirectWebDeps) {}

  /** Start following a room member. Knocks at once when there is no channel. */
  track(peerId: string): void {
    if (this.links.has(peerId)) return;
    const now = this.deps.now();
    const link: Link = {
      state: 'wait', open: false, openingSince: now, proven: false, recovering: false,
      metric: null, buffer: null, rttMs: null, loop: null, waiting: null, nextProbeAt: 0,
      everEchoed: false, missed: 0, late: 0, knocks: 0, nextKnockAt: 0, witness: null,
    };
    this.links.set(peerId, link);
    this.deps.onState(peerId, 'wait');
    this.step(peerId, link);
  }

  /** Follow exactly these members; anyone else is forgotten. */
  sync(peerIds: Iterable<string>): void {
    const wanted = new Set(peerIds);
    for (const peerId of [...this.links.keys()]) if (!wanted.has(peerId)) this.forget(peerId);
    for (const peerId of wanted) this.track(peerId);
  }

  /** The member left the room: nothing is resent, asked or announced for them. */
  forget(peerId: string): void {
    this.links.delete(peerId);
  }

  reset(): void {
    this.links.clear();
  }

  /** Move every link forward. Call a few times a second. */
  tick(): void {
    for (const [peerId, link] of [...this.links]) {
      if (this.links.get(peerId) === link) this.step(peerId, link);
    }
  }

  // ── Questions the signaling bridge asks ─────────────────────────────

  has(peerId: string): boolean {
    return this.links.has(peerId);
  }

  stateOf(peerId: string): RoomLinkState | null {
    return this.links.get(peerId)?.state ?? null;
  }

  /** The channel is still opening: hold call setup instead of relaying it. */
  shouldHold(peerId: string): boolean {
    const link = this.links.get(peerId);
    return !!link && link.state === 'wait' && !link.open && !this.deps.isOpen(peerId);
  }

  /** Messages for this peer must (also) go through another member. */
  needsFallback(peerId: string): boolean {
    const link = this.links.get(peerId);
    return !!link && (link.state === 'fallback' || (link.recovering && !link.proven));
  }

  /** Peers whose direct link is proven, so nobody has to relay for the pair. */
  provenPeerIds(): string[] {
    return [...this.links].filter(([, l]) => l.proven).map(([peerId]) => peerId);
  }

  /** Members who said they hold a direct link to this peer: the ones to route through. */
  witnessesOf(peerId: string): string[] {
    return [...(this.links.get(peerId)?.witness?.seenBy ?? [])].filter(([, direct]) => direct).map(([id]) => id);
  }

  list(): RoomLinkInfo[] {
    return [...this.links].map(([peerId, l]) => ({
      peerId, state: l.state, rttMs: l.rttMs, metric: l.metric, seenBy: [...(l.witness?.seenBy.keys() ?? [])],
    }));
  }

  // ── What arrives from other members ─────────────────────────────────

  /** Their call setup came through somebody else: they already fell back, so do not hold our reply. */
  noteRelayedSetup(peerId: string): void {
    const link = this.links.get(peerId);
    if (!link || link.openingSince === null || this.deps.isOpen(peerId)) return;
    link.openingSince = null;
    this.fallBack(peerId, link);
  }

  /** Our own probe came back. `t1`/`t2` are the far side's stamps. */
  handleEcho(peerId: string, echo: { id: string; t1: number; t2: number }): void {
    const link = this.links.get(peerId);
    const sent = link?.waiting;
    if (!link || !link.open || !sent || sent.id !== echo.id) return;
    const now = this.deps.now();
    link.waiting = null;
    link.everEchoed = true;
    link.missed = 0;
    const sample: ProbeSample = { t0: sent.t0, t1: echo.t1, t2: echo.t2, t3: this.deps.clock() };

    if (link.loop) {
      link.loop.push(sample);
      if (link.loop.length < PROBES_PER_LOOP) { this.probe(peerId, link); return; }
      const measured = measureLoop(link.loop);
      const metric = measured && deriveMetric(measured, measured);
      link.loop = null;
      // Too slow or unreadable (the clock stepped mid-loop): measure again soon.
      if (!measured || !metric) { link.nextProbeAt = now + PROBE_TIMEOUT_MS; return; }
      link.metric = metric;
      link.buffer = new TensionBuffer(metric);
      link.rttMs = Math.round(measured.rttMs);
      this.prove(peerId, link);
      return;
    }

    const rtt = measureLoop([sample])?.rttMs;
    link.nextProbeAt = now + HEALTH_PROBE_MS;
    if (rtt === undefined || !link.buffer) return;
    link.rttMs = Math.round(rtt);
    if (rtt <= Math.max(LATE_FLOOR_MS, link.buffer.horizonMs)) {
      link.buffer.admit(rtt);
      this.prove(peerId, link);
      return;
    }
    link.late += 1;
    link.nextProbeAt = now;
    // Slow twice running: the path itself changed, so take a new baseline.
    // The channel still works, so the link stays proven and nothing relays.
    if (link.late >= MAX_LATE_ECHOES) {
      this.setState(peerId, link, 'wait');
      this.startLoop(peerId, link);
    }
  }

  /** A member answered our witness check. Ignored unless it matches the open one. */
  handleWitness(peerId: string, witnessId: string, id: string, answer: { seen: boolean; direct: boolean }): void {
    const link = this.links.get(peerId);
    const w = link?.witness;
    if (!link || !w || w.id !== id || !answer.seen || w.seenBy.has(witnessId)) return;
    if (this.deps.now() - w.askedAt > WITNESS_WAIT_MS) return;
    w.seenBy.set(witnessId, answer.direct);
    this.deps.onWitnessed(peerId, witnessId);
    // They are there, so knock again now rather than at the next backoff step.
    if (w.seenBy.size === 1 && !link.open) this.knock(peerId, link);
  }

  // ── Internals ───────────────────────────────────────────────────────

  private step(peerId: string, link: Link): void {
    const now = this.deps.now();
    const open = this.deps.isOpen(peerId);

    if (open && !link.open) {
      link.open = true;
      link.openingSince = null;
      link.knocks = 0;
      link.everEchoed = false;
      link.missed = 0;
      this.setState(peerId, link, 'wait');
      this.startLoop(peerId, link);
      return;
    }
    if (!open && link.open) {
      link.open = false;
      link.openingSince = now;
      link.nextKnockAt = 0;
      link.knocks = 0;
      link.waiting = null;
      link.loop = null;
      this.lose(peerId, link);
      this.setState(peerId, link, 'wait');
      this.ask(peerId, link);
    }

    if (!open) {
      if (link.openingSince !== null && now - link.openingSince >= OPEN_HORIZON_MS) {
        link.openingSince = null;
        this.fallBack(peerId, link);
      }
      if (now >= link.nextKnockAt) this.knock(peerId, link);
      return;
    }

    if (link.waiting) {
      const sentAt = link.waiting.at;
      if (now - sentAt < PROBE_TIMEOUT_MS) return;
      link.waiting = null;
      this.noteMissed(peerId, link, sentAt);
      return;
    }
    if (now < link.nextProbeAt) return;
    if (link.metric && link.state === 'direct') this.probe(peerId, link);
    else this.startLoop(peerId, link);
  }

  private noteMissed(peerId: string, link: Link, sentAt: number): void {
    if (!link.everEchoed) {
      // Never echoed on this channel: most likely an older app version. The
      // mesh ping sent beside this probe, answered by every version, is the
      // same proof. An earlier pong is not: the channel may have died since.
      const rtt = this.deps.meshRttMs(peerId, sentAt);
      if (rtt !== null) {
        link.loop = null;
        link.rttMs = Math.round(rtt);
        this.prove(peerId, link);
        return;
      }
    }
    link.missed += 1;
    if (link.missed >= MAX_MISSED_PROBES) {
      // State first: what `onProven` resends must already take the fallback.
      this.fallBack(peerId, link);
      this.lose(peerId, link);
    } else {
      this.setState(peerId, link, link.state === 'fallback' ? 'fallback' : 'wait');
    }
    this.startLoop(peerId, link);
  }

  private startLoop(peerId: string, link: Link): void {
    link.loop = [];
    link.late = 0;
    this.probe(peerId, link);
  }

  private probe(peerId: string, link: Link): void {
    this.seq += 1;
    const waiting = { id: `p${this.seq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, t0: this.deps.clock(), at: this.deps.now() };
    link.waiting = waiting;
    if (!link.everEchoed) this.deps.meshPing(peerId);
    void Promise.resolve(this.deps.sendProbe(peerId, { id: waiting.id, t0: waiting.t0 })).catch(() => false);
  }

  private prove(peerId: string, link: Link): void {
    link.late = 0;
    link.missed = 0;
    link.witness = null;
    link.nextProbeAt = this.deps.now() + HEALTH_PROBE_MS;
    const gained = !link.proven;
    link.proven = true;
    link.recovering = false;
    this.setState(peerId, link, 'direct');
    if (gained) this.deps.onProven(peerId, true);
  }

  private lose(peerId: string, link: Link): void {
    link.metric = null;
    link.buffer = null;
    link.rttMs = null;
    if (!link.proven) return;
    link.proven = false;
    this.deps.onProven(peerId, false);
  }

  private fallBack(peerId: string, link: Link): void {
    if (link.state === 'fallback') return;
    link.recovering = true;
    this.setState(peerId, link, 'fallback');
    // A drop already asked a moment ago; do not ask twice for one loss.
    if (!link.witness || this.deps.now() - link.witness.askedAt > WITNESS_WAIT_MS) this.ask(peerId, link);
  }

  private ask(peerId: string, link: Link): void {
    this.seq += 1;
    const id = `w${this.seq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    link.witness = { id, askedAt: this.deps.now(), seenBy: new Map() };
    if (this.deps.askWitnesses(peerId, id) === 0) link.witness = null;
  }

  private knock(peerId: string, link: Link): void {
    const wait = KNOCK_BACKOFF_MS[Math.min(link.knocks, KNOCK_BACKOFF_MS.length - 1)]!;
    link.knocks += 1;
    link.nextKnockAt = this.deps.now() + wait;
    this.deps.knock(peerId);
  }

  private setState(peerId: string, link: Link, state: RoomLinkState): void {
    if (link.state === state) return;
    link.state = state;
    this.deps.onState(peerId, state);
  }
}
