import { useEffect, useState } from 'react';
import { getExistingWebRTCManager } from '@/lib/webrtc/manager';
import type { VoiceReach } from '@/lib/webrtc/voiceReach';

const REFRESH_MS = 2_000;

export type VoiceReachMap = ReadonlyMap<string, VoiceReach>;

const same = (a: VoiceReachMap, b: VoiceReachMap): boolean =>
  a.size === b.size && [...a].every(([id, reach]) => b.get(id) === reach);

/** Whether your voice reaches each person connected to your call; null while your mic is off or muted. */
export function useVoiceReach(active: boolean): VoiceReachMap | null {
  const [reach, setReach] = useState<VoiceReachMap | null>(null);
  useEffect(() => {
    if (!active) { setReach(null); return; }
    const read = () => {
      const manager = getExistingWebRTCManager();
      const speaking = !!manager && !manager.isSelfMuted() && manager.hasLiveAudioTrack();
      const next = speaking ? manager.getVoiceReach() : null;
      setReach((prev) => (prev === next || (prev && next && same(prev, next)) ? prev : next));
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, [active]);
  return reach;
}
