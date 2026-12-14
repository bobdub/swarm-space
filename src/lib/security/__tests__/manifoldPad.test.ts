import { describe, it, expect } from 'vitest';
import {
  MAX_HORIZON_MS,
  SIGMA_FLOOR_MS,
  TensionBuffer,
  clocksSettled,
  deriveMetric,
  measureLoop,
  openOuterShell,
  unwrapOuterShell,
  wrapOuterShell,
} from '../manifoldPad.standalone';

const seed = new Uint8Array(32).fill(7);
const inner = new TextEncoder().encode('already-aes-gcm-sealed');

describe('Custom Secure Q outer shell', () => {
  it('round-trips within the light-cone bound', async () => {
    const env = await wrapOuterShell(inner, seed, 10_000);
    const r = await unwrapOuterShell(env, seed, 10_200);
    expect(r.ok && new TextDecoder().decode(r.inner)).toBe('already-aes-gcm-sealed');
  });
  it('decoheres late packets without buffering', async () => {
    const env = await wrapOuterShell(inner, seed, 10_000);
    const r = await unwrapOuterShell(env, seed, 15_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('decoherence-late');
  });
  it('rejects a wrong seed or tampered stamp', async () => {
    const env = await wrapOuterShell(inner, seed, 10_000);
    expect((await unwrapOuterShell(env, new Uint8Array(32), 10_100)).ok).toBe(false);
    expect((await unwrapOuterShell({ ...env, sentAt: 10_050 }, seed, 10_100)).ok).toBe(false);
  });
});

describe('3-loop calibration', () => {
  it('reads one-way transit straight off the shared network clock', () => {
    // 30 ms each way, 2 ms processing; both sides stamp with networkNow().
    const samples = [0, 100, 200].map((t0) => ({ t0, t1: t0 + 30, t2: t0 + 32, t3: t0 + 62 }));
    const m = measureLoop(samples)!;
    expect(m.rttMs).toBe(60);
    expect(m.forwardMs).toBe(30);
    // A few ms of residual disagreement never yields a negative transit.
    expect(measureLoop([{ t0: 100, t1: 97, t2: 98, t3: 104 }])!.forwardMs).toBe(0);
  });

  it('derives the same metric on both sides from the formula', () => {
    const a = { rttMs: 80, forwardMs: 40, spreadMs: 10 };
    const b = { rttMs: 100, forwardMs: 50, spreadMs: 70 };
    const m = deriveMetric(a, b)!;
    expect(m).toEqual(deriveMetric(b, a));
    expect(m.lMinMs).toBe(40); // min(Δt_A→B, Δt_B→A)
    expect(m.sigmaMs).toBe(70); // widest loop spread beats the floor and the RTT gap
    expect(m.lMaxMs).toBe(170); // max(RTT_A, RTT_B) + σ
    const quiet = deriveMetric({ ...a, spreadMs: 0 }, { ...a, spreadMs: 0 })!;
    expect(quiet.sigmaMs).toBe(SIGMA_FLOOR_MS);
  });

  it('refuses to lock while the shared clocks still disagree', () => {
    // 20 ms RTT, but the clocks are 200 ms apart: 210 ms one way, 0 the other.
    const a = { rttMs: 20, forwardMs: 210, spreadMs: 2 };
    const b = { rttMs: 20, forwardMs: 0, spreadMs: 2 };
    expect(clocksSettled(a, b)).toBe(false);
    expect(clocksSettled({ ...a, forwardMs: 12 }, { ...b, forwardMs: 8 })).toBe(true);
    // A slow, lopsided route is not mistaken for clock error.
    expect(clocksSettled({ rttMs: 400, forwardMs: 260, spreadMs: 0 }, { rttMs: 400, forwardMs: 140, spreadMs: 0 })).toBe(true);
  });

  it('refuses a link slower than the horizon cap', () => {
    const slow = { rttMs: MAX_HORIZON_MS, forwardMs: 5_000, spreadMs: 0 };
    expect(deriveMetric(slow, slow)).toBeNull();
    expect(measureLoop([])).toBeNull();
  });
});

describe('tri-state packet gate', () => {
  const metric = { lMinMs: 40, lMaxMs: 200, sigmaMs: 40 };

  it('accepts, waits and discards by transit', () => {
    const t = new TensionBuffer(metric);
    expect(t.classify(10).state).toBe('accept');
    expect(t.classify(40).state).toBe('accept');
    expect(t.classify(120).state).toBe('wait');
    expect(t.classify(201).state).toBe('discard');
    expect(t.classify(-500).state).toBe('discard');
  });

  it('never holds a packet past the horizon and drains as coherence returns', () => {
    const t = new TensionBuffer(metric);
    for (const x of [40, 190, 45, 180, 50, 170]) t.admit(x);
    const noisy = t.classify(150);
    expect(noisy.state).toBe('wait');
    expect(noisy.holdMs).toBeGreaterThan(0);
    expect(noisy.transitMs + noisy.holdMs).toBeLessThanOrEqual(noisy.horizonMs);
    for (let i = 0; i < 80; i++) t.admit(100);
    expect(t.classify(150).holdMs).toBeLessThan(noisy.holdMs);
    expect(t.tension).toBeLessThan(0.05);
  });

  it('stretches the horizon elastically but only so far', () => {
    const t = new TensionBuffer(metric);
    expect(t.horizonMs).toBe(200);
    for (let i = 0; i < 50; i++) t.admit(i % 2 ? 0 : 400);
    expect(t.horizonMs).toBeGreaterThan(200);
    expect(t.horizonMs).toBeLessThanOrEqual(250);
  });

  it('a discarded packet leaves the metric untouched', () => {
    const t = new TensionBuffer(metric);
    t.admit(100);
    const before = [t.jitterMs, t.horizonMs];
    expect(t.classify(9_000).state).toBe('discard');
    expect([t.jitterMs, t.horizonMs]).toEqual(before);
  });

  it('opens a pad without any timing gate', async () => {
    const env = await wrapOuterShell(inner, seed, 10_000);
    expect(new TextDecoder().decode((await openOuterShell(env, seed))!)).toBe('already-aes-gcm-sealed');
    expect(await openOuterShell(env, new Uint8Array(32))).toBeNull();
  });
});
