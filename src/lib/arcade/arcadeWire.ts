/**
 * What passes between somebody who wants a game and a device that has it.
 *
 * Only direct links carry it. Who is asking is whoever the mesh has seen prove
 * their account on that link; no message says it.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { isGameAddress } from './gameListing';

export const ARCADE_CHANNEL = networkScoped('arcade');

export interface ArcadeMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  /** Peers with a direct link. */
  getPeerIds: () => string[];
  onPeersChange: (handler: () => void) => () => void;
  /** The account a peer proved on its present link. */
  provenUserId: (peerId: string) => string | undefined;
}

export type ToHolder =
  /** Do you have this copy of a free game? */
  | { t: 'ask'; game: string; hash: string }
  /** To the author: is it still sold from there, and for how much? */
  | { t: 'offer'; game: string }
  | { t: 'get'; game: string; hash: string }
  | { t: 'code'; game: string; code: string };

export type ToPlayer =
  | { t: 'have'; game: string; hash: string }
  /** `yours`: this account has a copy coming already, of the version with this hash. */
  | { t: 'offer'; game: string; hash: string; priceSwarm: number | null; yours: boolean }
  | { t: 'copy'; game: string; html: string }
  | { t: 'no'; game: string; why: Refusal };

/**
 * `unpaid`: no payment on the author's ledger yet. `unproven`: the asker's
 * account isn't proven on this link yet. `gone`: not given out from there.
 */
export type Refusal = 'unpaid' | 'code' | 'busy' | 'unproven' | 'gone';
const REFUSALS: readonly string[] = ['unpaid', 'code', 'busy', 'unproven', 'gone'] satisfies Refusal[];

export const TO_HOLDER_MAX_CHARS = 1024;
/** A whole game: escaping can more than double it. */
export const TO_PLAYER_MAX_CHARS = 6_000_000;

const HASH = /^[0-9a-f]{64}$/;

/** A request rebuilt field by field, or null when it isn't one. */
export function readToHolder(raw: Record<string, unknown> | null): ToHolder | null {
  if (!raw || typeof raw.game !== 'string' || !isGameAddress(raw.game)) return null;
  const { t, game, hash, code } = raw;
  if (t === 'offer') return { t, game };
  if (t === 'code') return typeof code === 'string' && code.length <= 32 ? { t, game, code } : null;
  return (t === 'ask' || t === 'get') && typeof hash === 'string' && HASH.test(hash) ? { t, game, hash } : null;
}

/** An answer rebuilt field by field, or null when it isn't one. */
export function readToPlayer(raw: Record<string, unknown> | null): ToPlayer | null {
  if (!raw || typeof raw.game !== 'string') return null;
  const { t, game, hash, priceSwarm, yours, html, why } = raw;
  if (t === 'have') return typeof hash === 'string' ? { t, game, hash } : null;
  if (t === 'offer') {
    if (typeof hash !== 'string' || !HASH.test(hash)) return null;
    const price = typeof priceSwarm === 'number' && Number.isFinite(priceSwarm) && priceSwarm > 0 ? priceSwarm : null;
    return { t, game, hash, priceSwarm: price, yours: yours === true };
  }
  if (t === 'copy') return typeof html === 'string' ? { t, game, html } : null;
  return t === 'no' && typeof why === 'string' && REFUSALS.includes(why) ? { t, game, why: why as Refusal } : null;
}
