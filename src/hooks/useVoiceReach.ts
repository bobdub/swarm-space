import { useEffect, useState } from 'react';
import { getExistingWebRTCManager } from '@/lib/webrtc/manager';
import type { VoiceReach } from '@/lib/webrtc/voiceReach';

const REFRESH_MS = 2_000;

export interface CallReach {
  /** Your mic is on and not muted. */
  speaking: boolean;
  /** Everyone with a working voice connection to you. */
  reach: ReadonlyMap<string, VoiceReach>;
}

const same = (a: CallReach | null, b: CallReach | null): boolean =>
  a === b || (!!a && !!b && a.speaking === b.speaking && a.reach.size === b.reach.size
    && [...a.reach].every(([id, reach]) => b.reach.get(id) === reach));

/**
 * Whether your voice reaches each person in this room's call, or null when you
 * are not in it. Asks the call itself, because a Brain call goes on after its
 * page is left, and a chat opened elsewhere must still know about it.
 */
export function useVoiceReach(roomId: string | undefined): CallReach | null {
  const [call, setCall] = useState<CallReach | null>(null);
  useEffect(() => {
    const read = () => {
      const manager = getExistingWebRTCManager();
      const next = roomId && manager?.getCurrentRoom()?.id === roomId
        ? { speaking: !manager.isSelfMuted() && manager.hasLiveAudioTrack(), reach: manager.getVoiceReach() }
        : null;
      setCall((prev) => (same(prev, next) ? prev : next));
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, [roomId]);
  return call;
}
