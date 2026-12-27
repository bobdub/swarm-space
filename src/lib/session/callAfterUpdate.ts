/**
 * The call a member was in when they pressed Update Now, kept over that one
 * page load so they come back to it (`CallAfterUpdateHost`).
 *
 * The page still leaves the call for good as it goes, and joins afresh once
 * the new version runs: nobody sees a ghost. Any other reload keeps nothing.
 */
import type { MeetingAddress } from '@/lib/meeting/meetingRoom';

const KEY = 'swarm-call-after-update';
/** A note older than this is from an update that never finished: nobody is put back in a call by surprise. */
export const KEPT_CALL_MS = 2 * 60_000;

export type KeptCall =
  | { kind: 'brain'; roomId: string; muted: boolean }
  | { kind: 'meeting'; address: MeetingAddress; startWithMic: boolean };

export function keepCall(userId: string, call: KeptCall): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ userId, at: Date.now(), call })); } catch { /* the call ends with the page */ }
}

export function readKeptCall(userId: string): KeptCall | null {
  try {
    const held = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { userId?: unknown; at?: unknown; call?: KeptCall } | null;
    if (!held?.call || held.userId !== userId || typeof held.at !== 'number') return null;
    const age = Date.now() - held.at;
    return age >= 0 && age <= KEPT_CALL_MS ? held.call : null;
  } catch { return null; }
}

export function forgetKeptCall(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* it runs out by itself */ }
}

/** Someone muted in the Brain comes back muted, from the call's first moment. */
export function wasMutedBeforeUpdate(userId: string): boolean {
  const kept = readKeptCall(userId);
  return kept?.kind === 'brain' && kept.muted;
}
