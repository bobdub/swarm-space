import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getDirectMessenger, onDirectMessengerChange, type DirectMessenger } from '@/lib/chat/directMessages';

/**
 * Accept / Decline for a Q Encryption request from one user, shown only
 * while that request is still waiting on this device.
 */
export function QRequestActions({ fromUserId }: { fromUserId: string }): JSX.Element | null {
  const [messenger, setMessenger] = useState<DirectMessenger | null>(() => getDirectMessenger());
  const [peerId, setPeerId] = useState<string | null>(null);

  useEffect(() => onDirectMessengerChange(setMessenger), []);
  useEffect(() => {
    if (!messenger) {
      setPeerId(null);
      return;
    }
    const read = () => {
      const p = messenger.findPeerForUser(fromUserId);
      setPeerId(p && messenger.getQStatus(p).phase === 'incoming' ? p : null);
    };
    read();
    return messenger.subscribe((e) => { if (e.type === 'q' || e.type === 'session') read(); });
  }, [messenger, fromUserId]);

  if (!messenger || !peerId) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" className="h-7 text-xs" onClick={() => void messenger.acceptEntanglement(peerId)}>
        Accept Q Encryption
      </Button>
      <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => void messenger.declineEntanglement(peerId)}>
        Decline
      </Button>
    </span>
  );
}
