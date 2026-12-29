/**
 * Deterministic map between a Swarm user id (the primary address inside the
 * mesh) and a 20-byte EVM-shaped address other wallets can display.
 *
 * We use SHA-256 (available in every browser via SubtleCrypto) and take the
 * last 20 bytes. This is not keccak — we don't need Ethereum address
 * compatibility, we need a stable one-to-one mapping so the same identity
 * shows up on both sides of the doorway.
 */

const cache = new Map<string, string>();

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return new Uint8Array(buf);
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/** Swarm user id → 0x-prefixed 20-byte address. */
export async function swarmIdToEvmAddress(swarmId: string): Promise<string> {
  const cached = cache.get(swarmId);
  if (cached) return cached;
  const digest = await sha256Bytes(`swarm-evm:${swarmId}`);
  const last20 = digest.slice(digest.length - 20);
  const addr = "0x" + toHex(last20);
  cache.set(swarmId, addr);
  return addr;
}
