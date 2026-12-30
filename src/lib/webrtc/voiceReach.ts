/**
 * Does your voice reach each person in the call?
 *
 * Every device in a call sends back a receiver report every few seconds,
 * counting the audio packets that arrived (`remote-inbound-rtp` in
 * `getStats()`). A fresh report that isn't a total loss proves the voice got
 * to that person's device. It proves nothing about their speaker, or about a
 * mute they set for you: no device tells the other side that, so no label
 * built on this may claim that somebody is listening.
 */

/** 'reaching': confirmed just now. 'checking': too early to say. 'unconfirmed': voice is sent, no word back. */
export type VoiceReach = 'reaching' | 'checking' | 'unconfirmed';

/** Reports come about every 5 s, irregularly, and are read every 5 s: one lost report must not flip the label. */
export const REACH_FRESH_MS = 20_000;

interface Seen {
  pc: RTCPeerConnection;
  reportAt: number;
  sent: number;
  confirmedAt: number | null;
  /** Since when voice has been leaving here without a confirmation. */
  waitingSince: number;
}

const seen = new Map<string, Seen>();

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Take one connection's `getStats()` sample. */
export function noteVoiceReach(
  peerId: string,
  pc: RTCPeerConnection,
  report: { forEach: (cb: (entry: Record<string, unknown>) => void) => void },
  now: number = Date.now(),
): void {
  let sent = 0;
  let reportAt = 0;
  let sampledAt = 0;
  let arrived = false;
  report.forEach((e) => {
    if (e.kind !== 'audio' && e.mediaType !== 'audio') return;
    if (e.type === 'outbound-rtp') {
      sent += num(e.packetsSent) ?? 0;
      sampledAt = Math.max(sampledAt, num(e.timestamp) ?? 0);
    }
    if (e.type === 'remote-inbound-rtp') {
      reportAt = Math.max(reportAt, num(e.timestamp) ?? 0);
      if ((num(e.fractionLost) ?? 0) < 1) arrived = true;
    }
  });
  const held = seen.get(peerId);
  const prev = held?.pc === pc ? held : undefined;
  const sending = sent > (prev?.sent ?? 0);
  // A report counts from when it came in, not from when it was read: a page in
  // the background reads late. Both stamps are the sample's own clock, which
  // can differ from `now` after the computer slept.
  const age = Math.max(0, sampledAt - reportAt);
  const confirmed = arrived && reportAt > (prev?.reportAt ?? 0) && age <= REACH_FRESH_MS;
  seen.set(peerId, {
    pc,
    reportAt: Math.max(reportAt, prev?.reportAt ?? 0),
    sent,
    confirmedAt: confirmed ? now - age : prev?.confirmedAt ?? null,
    waitingSince: !prev || !sending || confirmed ? now : prev.waitingSince,
  });
}

/** Where your voice stands with a person, on the connection you have with them now. */
export function voiceReachOf(peerId: string, pc: RTCPeerConnection, now: number = Date.now()): VoiceReach {
  const s = seen.get(peerId);
  if (!s || s.pc !== pc) return 'checking';
  if (s.confirmedAt !== null && now - s.confirmedAt <= REACH_FRESH_MS) return 'reaching';
  return now - s.waitingSince > REACH_FRESH_MS ? 'unconfirmed' : 'checking';
}

export function forgetVoiceReach(peerId?: string): void {
  if (peerId === undefined) seen.clear();
  else seen.delete(peerId);
}
