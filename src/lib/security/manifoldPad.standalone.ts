/**
 * Q Encryption (Custom Secure Q): experimental UQRC manifold outer shell.
 *
 * Base Encryption always runs underneath: every direct message is first
 * sealed with the session's P-256 ECDH + AES-256-GCM key, its metadata bound
 * as associated data. Q Encryption only wraps that ALREADY-SEALED payload in a
 * second envelope whose pad K(t) = HKDF(sharedSeed, tick) changes every epoch
 * tick. Integrity, identity signatures and verification never depend on this
 * shell: the inner payload is opened and checked exactly as without it.
 *
 * The shared seed is derived from the same ECDH session secret as the Base
 * key (plus nonces from both peers), so the shell adds no independent
 * secrecy. What it adds is a timing discipline: a 3-loop calibration measures
 * the link and fixes a metric window [ℓ_min, ℓ_max], and every arriving
 * envelope is gated by its transit time:
 *
 *   transit ≤ ℓ_min            accept  (laminar flow, delivered at once)
 *   ℓ_min < transit ≤ horizon  wait    (held briefly in the tension buffer)
 *   transit > horizon          discard (dropped; the metric is not touched)
 *
 * Every stamp, tick and transit is read on the shared network epoch clock
 * (`networkNow()`, the Cadence Clock both peers already agree on), so device
 * clock skew never enters the window. Transit is measured raw against the
 * sender's stamp BEFORE any holding, and reported with every decision, so
 * buffering never hides delay. Untested by third-party cryptanalysis.
 */

export const TICK_MS = 1000;
export const DEFAULT_MAX_TRANSIT_MS = 4000;
export const DEFAULT_MAX_SKEW_MS = 500;
/** A link slower than this cannot entangle; it stays on Base Encryption. */
export const MAX_HORIZON_MS = 10_000;
/** Floor on the variance ceiling σ, so one quiet calibration is not brittle. */
export const SIGMA_FLOOR_MS = 40;
/** Probes per calibration loop; the median resists one unlucky sample. */
export const PROBES_PER_LOOP = 3;
/** How far the elastic horizon may stretch past ℓ_max, as a share of ℓ_max. */
export const MAX_STRETCH_SHARE = 0.25;
const enc = new TextEncoder();

export interface ManifoldEnvelope {
  v: 1;
  tick: number;
  sentAt: number;
  iv: string;
  ct: string;
}

export type UnwrapResult =
  | { ok: true; inner: Uint8Array; transitMs: number }
  | { ok: false; reason: 'decoherence-late' | 'decoherence-future' | 'tick-mismatch' | 'pad-mismatch'; transitMs: number; message: string };

const b64 = (u: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const tickAt = (ms: number) => Math.floor(ms / TICK_MS);

export type ShellSeed = Uint8Array | CryptoKey;

/** K(t): HKDF over the shared seed, bound to the epoch tick. */
export async function derivePad(seed: ShellSeed, tick: number): Promise<CryptoKey> {
  const base = seed instanceof Uint8Array
    ? await crypto.subtle.importKey('raw', seed as BufferSource, 'HKDF', false, ['deriveKey'])
    : seed;
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('custom-secure-q/v1') as BufferSource, info: enc.encode(`tick:${tick}`) as BufferSource },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const aad = (tick: number, sentAt: number) => enc.encode(`csq|1|${tick}|${sentAt}`) as BufferSource;

export async function wrapOuterShell(inner: Uint8Array, seed: ShellSeed, nowMs: number = Date.now()): Promise<ManifoldEnvelope> {
  const tick = tickAt(nowMs);
  const key = await derivePad(seed, tick);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(tick, nowMs) }, key, inner as BufferSource));
  return { v: 1, tick, sentAt: nowMs, iv: b64(iv), ct: b64(ct) };
}

/**
 * Open an envelope's pad without any timing gate. Null when the tick does not
 * match the (authenticated) sender stamp, or the pad does not resolve.
 */
export async function openOuterShell(env: ManifoldEnvelope, seed: ShellSeed): Promise<Uint8Array | null> {
  if (env.tick !== tickAt(env.sentAt)) return null;
  try {
    const key = await derivePad(seed, env.tick);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) as BufferSource, additionalData: aad(env.tick, env.sentAt) }, key, unb64(env.ct) as BufferSource));
  } catch {
    return null;
  }
}

/** Fixed-bound unwrap (pre-calibration shell): raw transit, immediate refusal. */
export async function unwrapOuterShell(
  env: ManifoldEnvelope,
  seed: ShellSeed,
  nowMs: number = Date.now(),
  opts: { maxTransitMs?: number; maxSkewMs?: number } = {},
): Promise<UnwrapResult> {
  const maxTransit = opts.maxTransitMs ?? DEFAULT_MAX_TRANSIT_MS;
  const maxSkew = opts.maxSkewMs ?? DEFAULT_MAX_SKEW_MS;
  const transitMs = nowMs - env.sentAt;
  if (transitMs < -maxSkew) {
    return { ok: false, reason: 'decoherence-future', transitMs, message: `Decoherence event: packet stamped ${-transitMs} ms in the future.` };
  }
  if (transitMs > maxTransit) {
    return { ok: false, reason: 'decoherence-late', transitMs, message: `Decoherence event: Transit delta Δt exceeded geodesic bound by +${transitMs - maxTransit} ms.` };
  }
  if (env.tick !== tickAt(env.sentAt)) {
    return { ok: false, reason: 'tick-mismatch', transitMs, message: 'Decoherence event: epoch tick does not match the sender stamp.' };
  }
  const inner = await openOuterShell(env, seed);
  if (!inner) {
    return { ok: false, reason: 'pad-mismatch', transitMs, message: 'Decoherence event: outer pad K(t) did not resolve (tampered or wrong seed).' };
  }
  return { ok: true, inner, transitMs };
}

// ── 3-loop calibration ───────────────────────────────────────────────

/**
 * Probe weight, in priority order. Probes carry random padding of the size
 * of that record so timing reflects real payload weight; no coin, ledger or
 * wallet data is ever sent.
 */
export type ProbeWeight = 'hollow-coin' | 'credit-record' | 'ping';
export const PROBE_PAD_BYTES: Record<ProbeWeight, number> = {
  'hollow-coin': 2048,
  'credit-record': 512,
  ping: 32,
};

/** One echoed probe, every time on the shared network clock: t0 sent, t1 received, t2 echoed, t3 back. */
export interface ProbeSample {
  t0: number;
  t1: number;
  t2: number;
  t3: number;
}

/** What one loop measured, from the prober's side. */
export interface LoopMeasure {
  /** Round trip minus the echoer's own processing time. */
  rttMs: number;
  /** One-way transit prober → echoer, read on the shared network clock. */
  forwardMs: number;
  /** Spread of the loop's round trips (max − min). */
  spreadMs: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Reduce one loop's echoed probes to its timing figures. */
export function measureLoop(samples: ProbeSample[]): LoopMeasure | null {
  const ok = samples.filter((s) => [s.t0, s.t1, s.t2, s.t3].every(Number.isFinite) && s.t3 >= s.t0 && s.t2 >= s.t1);
  if (ok.length === 0) return null;
  const rtts = ok.map((s) => Math.max(0, s.t3 - s.t0 - (s.t2 - s.t1)));
  // Both clocks are the network epoch clock, so one-way transit is read
  // directly; the few ms the two may still disagree by is clamped at zero.
  const forwards = ok.map((s) => Math.max(0, s.t1 - s.t0));
  return {
    rttMs: median(rtts),
    forwardMs: median(forwards),
    spreadMs: Math.max(...rtts) - Math.min(...rtts),
  };
}

/** The locked UQRC anchor points both peers agree on. */
export interface QMetric {
  lMinMs: number;
  lMaxMs: number;
  sigmaMs: number;
}

/**
 * How far apart the two network clocks still read. On one shared clock both
 * one-way transits of a link are about equal; a gap between them is clock
 * disagreement (e.g. right after a connection opens, while the Cadence
 * Clock is still easing in), not latency.
 */
export function clockGapMs(a: LoopMeasure, b: LoopMeasure): number {
  return Math.abs(a.forwardMs - b.forwardMs);
}

/**
 * True once the shared clocks agree well enough to time a window on: the
 * gap stays within σ's floor or half the slower round trip, whichever is
 * larger. Otherwise entangling would discard genuine lines.
 */
export function clocksSettled(a: LoopMeasure, b: LoopMeasure): boolean {
  return clockGapMs(a, b) <= Math.max(SIGMA_FLOOR_MS, Math.max(a.rttMs, b.rttMs) / 2);
}

/**
 * Loop 3: ℓ_min = min(Δt_A→B, Δt_B→A), ℓ_max = max(RTT_A, RTT_B) + σ.
 * Symmetric in its arguments, so both peers derive the same metric. Null
 * when the link is too slow to entangle.
 */
export function deriveMetric(a: LoopMeasure, b: LoopMeasure): QMetric | null {
  const rttGap = Math.abs(a.rttMs - b.rttMs);
  const sigmaMs = Math.max(SIGMA_FLOOR_MS, a.spreadMs, b.spreadMs, rttGap);
  const lMinMs = Math.min(a.forwardMs, b.forwardMs);
  const lMaxMs = Math.max(a.rttMs, b.rttMs) + sigmaMs;
  if (!Number.isFinite(lMinMs) || !Number.isFinite(lMaxMs) || lMaxMs > MAX_HORIZON_MS) return null;
  return { lMinMs: Math.round(lMinMs), lMaxMs: Math.round(lMaxMs), sigmaMs: Math.round(sigmaMs) };
}

// ── Tri-state runtime and the elastic tension buffer ─────────────────

export type ArrivalState = 'accept' | 'wait' | 'discard';

export interface ArrivalDecision {
  state: ArrivalState;
  /** Offset-corrected transit, measured before any holding. */
  transitMs: number;
  /** How long a 'wait' packet is held before delivery. */
  holdMs: number;
  /** The horizon this packet was judged against. */
  horizonMs: number;
}

/**
 * The stress-energy term ∇_μ∇_ν S(u) as an elastic buffer: it tracks the
 * variance of arrivals it has ADMITTED (never discarded or forged ones), lets
 * the horizon stretch a bounded amount when the link gets noisy, and holds
 * wait-band packets in proportion to that tension. As coherence returns the
 * tension falls, holds shrink to zero and the horizon relaxes to ℓ_max.
 */
export class TensionBuffer {
  private mean: number;
  private variance = 0;

  constructor(readonly metric: QMetric, private readonly alpha = 0.2) {
    this.mean = (metric.lMinMs + metric.lMaxMs) / 2;
  }

  /** Observed jitter (standard deviation of admitted transits). */
  get jitterMs(): number {
    return Math.sqrt(this.variance);
  }

  /** 0 when arrivals are steady, approaching 1 as jitter dominates σ. */
  get tension(): number {
    const j = this.jitterMs;
    return j / (j + this.metric.sigmaMs);
  }

  /** ℓ_max stretched by observed jitter, never more than MAX_STRETCH_SHARE. */
  get horizonMs(): number {
    const stretch = Math.min(this.metric.lMaxMs * MAX_STRETCH_SHARE, this.jitterMs);
    return Math.min(MAX_HORIZON_MS, this.metric.lMaxMs + stretch);
  }

  /** Judge a packet's raw transit. Call `admit` only once its pad has resolved. */
  classify(transitMs: number): ArrivalDecision {
    const horizonMs = this.horizonMs;
    // A stamp further in the future than the whole window is not a clock wobble.
    if (transitMs < -this.metric.lMaxMs || transitMs > horizonMs) {
      return { state: 'discard', transitMs, holdMs: 0, horizonMs };
    }
    if (transitMs <= this.metric.lMinMs) return { state: 'accept', transitMs, holdMs: 0, horizonMs };
    const holdMs = Math.max(0, Math.min(horizonMs - transitMs, (transitMs - this.metric.lMinMs) * this.tension));
    return { state: 'wait', transitMs, holdMs: Math.round(holdMs), horizonMs };
  }

  /** Fold an authenticated, non-discarded arrival into the running statistics. */
  admit(transitMs: number): void {
    const d = transitMs - this.mean;
    this.mean += this.alpha * d;
    this.variance = (1 - this.alpha) * (this.variance + this.alpha * d * d);
  }
}

// ── Preference: auto-accept entanglement requests ───────────────────

const PREF_KEY = 'custom-secure-q-enabled';
/** When on, entanglement requests from connected peers calibrate without a prompt. */
export const isCustomSecureQEnabled = () => {
  try { return localStorage.getItem(PREF_KEY) === '1'; } catch { return false; }
};
export const setCustomSecureQEnabled = (on: boolean) => {
  try { localStorage.setItem(PREF_KEY, on ? '1' : '0'); } catch { /* ignore */ }
};
