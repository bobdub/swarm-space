/**
 * Room links: the data link to each member of the room this device is in, so
 * a full direct web can be checked on real devices. Reads local state only.
 */
import { Share2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { RoomLinkBadge } from '@/components/p2p/RoomLinkBadge';
import { useRoomLinks } from '@/hooks/useRoomLinks';

export function RoomLinksPanel() {
  const links = [...useRoomLinks().values()];
  const direct = links.filter((l) => l.state === 'direct').length;
  return (
    <Card id="room-links" className="scroll-mt-24 border-foreground/10" data-testid="room-links-panel">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Share2 className="h-4 w-4 text-primary" />
          Room Links
          <Badge variant="outline" className="ml-auto text-xs">{direct} of {links.length} direct</Badge>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          The data link to everyone in the room you are in. When every device shows all of its links as Direct, the room is a full web. Audio and video have their own connections.
        </p>
      </CardHeader>
      <CardContent>
        {links.length === 0 ? (
          <p className="text-xs text-muted-foreground">No one else is in a room with you right now.</p>
        ) : (
          <ul className="space-y-1.5">
            {links.map((l) => (
              <li key={l.peerId} className="flex items-center justify-between gap-3 text-xs">
                <code className="min-w-0 truncate font-mono text-muted-foreground" title={l.peerId}>{l.peerId}</code>
                <RoomLinkBadge link={l} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
