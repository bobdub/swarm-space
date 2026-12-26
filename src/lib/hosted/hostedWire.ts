/**
 * What passes between a player and the device that hosts a page.
 *
 * Only direct links carry it, and a sender is whoever the mesh has seen prove
 * their account on that link. No message says who it is from.
 */
import { networkScoped } from '@/lib/blockchain/network';
import type { SiteContent } from '@/lib/sites/siteDocument';
import { INPUT_MAX_CHARS } from './hostedPage';
import type { Award, VaultNotice } from './pageVault';

export const HOSTED_CHANNEL = networkScoped('hosted-pages');

export interface HostedMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  /** Peers with a direct link. */
  getPeerIds: () => string[];
  onPeersChange: (handler: () => void) => () => void;
  /** The account a peer proved on its present link. */
  provenUserId: (peerId: string) => string | undefined;
}

export interface GameResult {
  show: unknown;
  over: boolean;
  /** What became of a win, or null when this wasn't one or the page has no vault. */
  award: Award | null;
  won: boolean;
}

/** A result as the page itself gets it. What it says about a reward is for show: the app reports the real one. */
export const resultForPage = ({ show, over, won, award }: GameResult): string => JSON.stringify({
  show, info: { over, won, reward: award && 'micros' in award ? { amount: award.micros / 1e6, ticker: award.ticker } : null },
});

export type ToHost =
  /** `stamp` is the version of the view already here, if any. */
  | { t: 'open'; page: string; stamp?: string }
  | { t: 'input'; page: string; n: number; data: string }
  | { t: 'restart'; page: string; n: number }
  /** Is the host still there? A lost link can look open for minutes. */
  | { t: 'ping'; page: string; n: number };

export type ToPlayer =
  | { t: 'view'; page: string; stamp: string; view?: SiteContent; vault: VaultNotice | null }
  /** `n` is the message this answers; 0 answers an open. */
  | { t: 'result'; page: string; n: number; result: GameResult; vault: VaultNotice | null }
  | { t: 'pong'; page: string; n: number }
  /** Nothing was done: too fast, or there is no round to play. */
  | { t: 'skipped'; page: string; n: number; why: 'busy' | 'over' | 'invalid' }
  /** The page changed or the round is gone: open it again. */
  | { t: 'again'; page: string }
  /** This device doesn't host the page, or its author is signed out. */
  | { t: 'closed'; page: string }
  /** The sender's account isn't proven on this link yet. */
  | { t: 'unproven'; page: string }
  | { t: 'failed'; page: string; n: number };

/** Room for one input, escaped, and its address. */
export const TO_HOST_MAX_CHARS = INPUT_MAX_CHARS * 2 + 512;
/** A whole view: escaping can double it. */
export const TO_PLAYER_MAX_CHARS = 1024 * 1024;

const ADDRESS = /^[a-z0-9-]{3,32}~[0-9a-f]{16}$/;

/** A player's message rebuilt field by field, or null when it isn't one. */
export function readToHost(raw: Record<string, unknown> | null): ToHost | null {
  if (!raw || typeof raw.page !== 'string' || !ADDRESS.test(raw.page)) return null;
  const { t, page, n, stamp, data } = raw;
  if (t === 'open') return { t, page, ...(typeof stamp === 'string' && stamp.length <= 64 ? { stamp } : {}) };
  if (!Number.isSafeInteger(n) || (n as number) < 1) return null;
  if (t === 'restart' || t === 'ping') return { t, page, n: n as number };
  return t === 'input' && typeof data === 'string' && data.length <= INPUT_MAX_CHARS ? { t, page, n: n as number, data } : null;
}
