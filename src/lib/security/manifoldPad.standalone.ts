/**
 * Custom Secure Q — experimental UQRC manifold outer shell (standalone).
 *
 * The outer shell wraps an ALREADY-SEALED inner payload (standard AES-256-GCM +
 * P-256 signature). If the shell is broken, the inner standard encryption still
 * stands behind it. The pad K(t) is derived per shared-epoch tick from a seed
 * both peers already hold; nothing about K(t) is transmitted.
 *
 * No jitter buffering: transit is measured raw against the sender's stamp, and
 * any packet outside the light-cone bound decoheres immediately with a reason.
 * Experimental and untested by third-party cryptanalysis.
 */

export const TICK_MS = 1000;
export const DEFAULT_MAX_TRANSIT_MS = 4000;
export const DEFAULT_MAX_SKEW_MS = 500;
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

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const tickAt = (ms: number) => Math.floor(ms / TICK_MS);

/** K(t): HKDF over the shared seed, bound to the epoch tick. */
export async function derivePad(seed: Uint8Array, tick: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', seed as BufferSource, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('custom-secure-q/v1') as BufferSource, info: enc.encode(`tick:${tick}`) as BufferSource },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const aad = (tick: number, sentAt: number) => enc.encode(`csq|1|${tick}|${sentAt}`) as BufferSource;

export async function wrapOuterShell(inner: Uint8Array, seed: Uint8Array, nowMs: number = Date.now()): Promise<ManifoldEnvelope> {
  const tick = tickAt(nowMs);
  const key = await derivePad(seed, tick);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(tick, nowMs) }, key, inner as BufferSource));
  return { v: 1, tick, sentAt: nowMs, iv: b64(iv), ct: b64(ct) };
}

export async function unwrapOuterShell(
  env: ManifoldEnvelope,
  seed: Uint8Array,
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
  try {
    const key = await derivePad(seed, env.tick);
    const inner = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) as BufferSource, additionalData: aad(env.tick, env.sentAt) }, key, unb64(env.ct) as BufferSource));
    return { ok: true, inner, transitMs };
  } catch {
    return { ok: false, reason: 'pad-mismatch', transitMs, message: 'Decoherence event: outer pad K(t) did not resolve (tampered or wrong seed).' };
  }
}

const PREF_KEY = 'custom-secure-q-enabled';
export const isCustomSecureQEnabled = () => {
  try { return localStorage.getItem(PREF_KEY) === '1'; } catch { return false; }
};
export const setCustomSecureQEnabled = (on: boolean) => {
  try { localStorage.setItem(PREF_KEY, on ? '1' : '0'); } catch { /* ignore */ }
};
