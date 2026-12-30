import type { CallReach } from '@/hooks/useVoiceReach';
import type { VoiceReach } from '@/lib/webrtc/voiceReach';

/** Whether somebody in the chat can hear you: a short label, and the sentence behind it. */
export interface HearingNote {
  label: string;
  detail: string;
  tone: 'good' | 'quiet' | 'warn';
}

const CHAT_ONLY = 'They have the chat open but are not inside the Brain.';

/** Somebody known only from the chat: this device has no voice connection with them. */
export function chatOnlyNote(inBrain: boolean, inCall: boolean): HearingNote {
  if (inBrain) {
    return inCall
      ? { label: "Can't hear you", detail: 'They are in the Brain, but there is no voice connection between you.', tone: 'warn' }
      : { label: 'In the Brain', detail: 'They are inside the Brain. You are only in the chat, so you two have no voice.', tone: 'quiet' };
  }
  return inCall
    ? { label: "Chat only, can't hear you", detail: `${CHAT_ONLY} They can read what you write, not hear you.`, tone: 'warn' }
    : { label: 'Chat only', detail: CHAT_ONLY, tone: 'quiet' };
}

const REACH: Record<VoiceReach, HearingNote> = {
  reaching: { label: 'Getting your voice', detail: "Your voice is reaching their device. SWARM can't tell whether their sound is on.", tone: 'good' },
  checking: { label: 'Checking voice…', detail: 'Connected. Waiting for their device to confirm that your voice arrives.', tone: 'quiet' },
  unconfirmed: { label: 'Voice not confirmed', detail: "You are connected, but their device hasn't confirmed that your voice arrives.", tone: 'warn' },
};
const NO_LINK: HearingNote = { label: "Can't hear you yet", detail: 'There is no voice connection between you yet.', tone: 'warn' };

/** Somebody in the call. Nothing is said while your own mic is off: there is nothing for them to hear. */
export function reachNote(call: CallReach | null, peerId: string): HearingNote | null {
  if (!call?.speaking) return null;
  const state = call.reach.get(peerId);
  return state ? REACH[state] : NO_LINK;
}
