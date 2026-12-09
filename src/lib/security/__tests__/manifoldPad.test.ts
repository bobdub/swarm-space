import { describe, it, expect } from 'vitest';
import { wrapOuterShell, unwrapOuterShell } from '../manifoldPad.standalone';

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
