/**
 * What passes between a bot's tab and its caretaker's browser.
 *
 * It is built from the HotBox pieces: the bot's tab makes a key for this one
 * session, proves it holds the link with an HMAC over that key, and signs
 * every call with it. The key the bot's posts are signed with never crosses.
 */
import { networkScoped } from '@/lib/blockchain/network';
import type { HotBoxMesh } from '@/lib/hotbox/hotboxWire';
import { sendInParts } from '@/lib/p2p/messageParts';
import type { AgentStanding } from './agentStore';

export const AGENT_CHANNEL = networkScoped('agents');

/** Names the link in the HotBox proofs, so one made for a bot never passes for a share's. */
export const linkName = (bot: string): string => `agent:${bot}`;

export type AgentEnd = 'expired' | 'declined' | 'locked' | 'revoked';
export type AgentFailure = 'not-paired' | 'wrong-code' | 'invalid' | 'not-found' | 'blocked' | 'too-fast' | 'changed' | 'gone' | 'failed';
export type AgentReply = { ok: true; [field: string]: unknown } | { ok: false; reason: AgentFailure; message: string };

export type AgentCall = { op: string; [field: string]: unknown };

export type ToCaretaker =
  | { t: 'hello'; bot: string; key: string; proof: string }
  | { t: 'call'; id: string; n: number; body: string; sig: string };
export type ToAgent =
  | { t: 'session'; nonce: string; standing: AgentStanding; name: string }
  | { t: 'standing'; standing: AgentStanding }
  /** Not a bot this browser can answer for. */
  | { t: 'unknown' }
  /** This browser has lost the session: say hello again. */
  | { t: 'again' }
  | { t: 'ended'; reason: AgentEnd }
  /** The caretaker lent the bot a page, or changed what they want done on one. */
  | { t: 'pages' }
  | { t: 'reply'; id: string; reply: AgentReply };

export const post = (mesh: HotBoxMesh, peerId: string, message: ToCaretaker | ToAgent): Promise<boolean> =>
  sendInParts(mesh, AGENT_CHANNEL, peerId, message);
