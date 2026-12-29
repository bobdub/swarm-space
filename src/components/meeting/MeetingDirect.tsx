import { useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { DirectMessageThread } from '@/components/chat/DirectMessageThread';
import { DirectMessageUnlockGate } from '@/components/chat/DirectMessageUnlockGate';
import { Button } from '@/components/ui/button';
import {
  useConnectedChatPeers, useDirectMessenger, useDirectUnread, useWalletManuallyLocked, type ConnectedChatPeer,
} from '@/hooks/useGlobalChat';
import { conversationIdFor, type DirectMessenger } from '@/lib/chat/directMessages';
import { cn } from '@/lib/utils';

interface DirectPeer extends ConnectedChatPeer { unread: number; here: boolean }

export interface MeetingDirectState {
  messenger: DirectMessenger | null;
  /** Everyone who can be written to: new messages first, then the people in this meeting. */
  peers: DirectPeer[];
  unread: number;
  /** The direct messages are on show instead of the room's chat. */
  shown: boolean;
  setShown: (shown: boolean) => void;
  picked: string | null;
  setPicked: (peerId: string | null) => void;
}

/**
 * Direct messages during a meeting. They are the app's own (`NetworkChatHost` receives them and
 * chirps on every page): nothing of them goes through the room.
 */
export function useMeetingDirect(selfUserId: string, inMeeting: readonly string[]): MeetingDirectState {
  const messenger = useDirectMessenger();
  const connected = useConnectedChatPeers(messenger);
  const counts = useDirectUnread(messenger);
  const [shown, setShown] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const peers = useMemo(() => {
    const here = new Set(inMeeting);
    return connected
      .map((p) => ({
        ...p,
        here: here.has(p.peerId),
        unread: (p.userId && counts.get(conversationIdFor(selfUserId, p.userId))) || 0,
      }))
      .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || Number(b.here) - Number(a.here)
        || a.displayName.localeCompare(b.displayName));
  }, [connected, counts, inMeeting, selfUserId]);
  // By conversation, since one person can be linked from two devices.
  const unread = useMemo(() => {
    const byUser = new Map(peers.map((p) => [p.userId, p.unread]));
    return [...byUser.values()].reduce((sum, n) => sum + n, 0);
  }, [peers]);
  return { messenger, peers, unread, shown, setShown, picked, setPicked };
}

const Count = ({ n }: { n: number }) => n === 0 ? null : (
  <span aria-label={`${n} unread`} className="min-w-4 shrink-0 rounded-full bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground">
    {n > 99 ? '99+' : n}
  </span>
);

/** The chat side of a meeting: the room's own chat, and beside it the member's direct messages. */
export function MeetingChatPane({ direct, roomUnread, children }: {
  direct: MeetingDirectState;
  roomUnread: number;
  /** The room's chat. */
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Who the chat is with" className="grid shrink-0 grid-cols-2 gap-1 border-b border-border p-1">
        {([[false, 'Everyone', roomUnread], [true, 'Direct', direct.unread]] as const).map(([value, name, count]) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={direct.shown === value}
            onClick={() => direct.setShown(value)}
            className={cn(
              'flex min-h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs',
              direct.shown === value ? 'bg-muted font-medium text-foreground' : 'text-foreground/60 hover:text-foreground',
            )}
          >
            {name} <Count n={count} />
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">{direct.shown ? <Direct direct={direct} /> : children}</div>
    </div>
  );
}

/** The list of people to write to, or the thread with the one picked. */
export function Direct({ direct }: { direct: MeetingDirectState }) {
  const { messenger, peers, picked, setPicked } = direct;
  const locked = useWalletManuallyLocked();
  if (locked) return <div className="h-full p-2"><DirectMessageUnlockGate /></div>;

  if (picked) {
    const peer = peers.find((p) => p.peerId === picked);
    return (
      <div className="flex h-full min-h-0 flex-col gap-1 p-2">
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1 self-start px-2 text-xs" onClick={() => setPicked(null)}>
          <ArrowLeft className="h-3.5 w-3.5" /> All direct messages
        </Button>
        <div className="min-h-0 flex-1">
          {peer
            ? <DirectMessageThread key={peer.peerId} peer={peer} messenger={messenger} />
            : <p className="p-2 text-sm text-foreground/60">They are not connected right now. You can write to them again when they are back.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-2">
      <p className="px-2 pb-2 text-xs text-foreground/60">Only you and the person you write to see these, not the meeting.</p>
      {peers.length === 0 && <p className="px-2 text-sm text-foreground/60">Nobody is connected right now.</p>}
      <ul aria-label="Direct messages" className="space-y-1">
        {peers.map((p) => (
          <li key={p.peerId}>
            <button
              type="button"
              onClick={() => setPicked(p.peerId)}
              className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-muted"
            >
              <Avatar avatarRef={p.avatarRef} username={p.displayName} displayName={p.displayName} size="sm" className="h-7 w-7" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{p.displayName}</span>
                <span className="block truncate text-xs text-foreground/60">{p.here ? 'In this meeting' : p.namespace}</span>
              </span>
              <Count n={p.unread} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
