import { useEffect, useState } from 'react';
import { getRoomLinks, onRoomLinksChange, type RoomLinkStatus } from '@/lib/streaming/webrtcSignalingBridge.standalone';

const REFRESH_MS = 5_000;

/** The data link to each member of the room this device is in, by peer id. */
export function useRoomLinks(): Map<string, RoomLinkStatus> {
  const read = () => new Map(getRoomLinks().map((l) => [l.peerId, l]));
  const [links, setLinks] = useState(read);
  useEffect(() => {
    const refresh = () => setLinks((prev) => {
      const next = read();
      // Nothing to show changed: keep the same map so lists do not re-render.
      const same = next.size === prev.size && [...next].every(([id, l]) => {
        const p = prev.get(id);
        return p?.state === l.state && p.hasCarrier === l.hasCarrier && p.rttMs === l.rttMs;
      });
      return same ? prev : next;
    });
    refresh();
    const off = onRoomLinksChange(refresh);
    // Round trips move without a state change.
    const timer = setInterval(refresh, REFRESH_MS);
    return () => { off(); clearInterval(timer); };
  }, []);
  return links;
}
