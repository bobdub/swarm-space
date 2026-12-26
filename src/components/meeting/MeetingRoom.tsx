import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Users, Video, VideoOff } from 'lucide-react';
import { AvStage } from '@/components/av/AvStage';
import { CallControl } from '@/components/av/CallControl';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useMeetingCall } from '@/hooks/useMeetingCall';
import { armChatChirpAudio, chirpForRemoteLine } from '@/lib/brain/chatChirp';
import type { UserMeta } from '@/lib/auth';
import {
  hostLiftMute, hostMute, hostReadmit, hostRemove, hostSetAllowUnmute, type MeetingPerson,
} from '@/lib/meeting/meetingModeration';
import { meetingUrl, type MeetingAddress } from '@/lib/meeting/meetingRoom';
import { HostStatus } from './MeetingEntry';
import { MeetingChat, useMeetingMessages } from './MeetingChat';
import { MeetingPeople, type HostControls, type MeetingMember } from './MeetingPeople';
import { publicOrigin } from '@/lib/routing/publicOrigin';

interface Props {
  address: MeetingAddress;
  roomId: string;
  title: string;
  isHost: boolean;
  startWithMic: boolean;
  onLeave: () => void;
  /** After leaving, go back to the app. */
  onExit: () => void;
}

export function MeetingRoom(props: Props) {
  const { user } = useAuth();
  return user ? <Room {...props} user={user} /> : null;
}

type Panel = 'chat' | 'people';

function Room({ address, roomId, title, isHost, startWithMic, onLeave, onExit, user }: Props & { user: UserMeta }) {
  const call = useMeetingCall(roomId, user, isHost, startWithMic);
  const { manager, people, list, userIdOf, sendChatLine } = call;
  const messages = useMeetingMessages(roomId);
  const [panel, setPanel] = useState<Panel | null>('chat');

  // Lines that arrived while the chat was out of sight.
  const [seen, setSeen] = useState(messages.length);
  useEffect(() => { if (panel === 'chat') setSeen(messages.length); }, [panel, messages.length]);
  const unread = Math.max(0, messages.length - seen);

  const heard = useRef(messages.length);
  useEffect(() => { armChatChirpAudio(); }, []);
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (messages.length > heard.current && last && last.senderUserId !== user.id) {
      chirpForRemoteLine({ id: last.id, peerId: last.senderPeerId, authorId: last.senderUserId });
    }
    heard.current = messages.length;
  }, [messages, user.id]);

  const send = useCallback((text: string) => sendChatLine(text, crypto.randomUUID()), [sendChatLine]);

  // The grid prints names as given; the People list marks this person itself.
  const onStage = useMemo(() => people.map((p) => (p.isSelf ? { ...p, name: `${p.name} (you)` } : p)), [people]);

  const members = useMemo<MeetingMember[]>(() => people.map((p) => ({
    peerId: p.id,
    userId: userIdOf(p.id),
    name: p.name,
    isSelf: p.isSelf,
    isHost: p.id === address.hostPeerId,
    muted: p.muted,
    hostMuted: list.muted.some((m) => m.locked && m.peerId === p.id),
  })), [people, userIdOf, address.hostPeerId, list]);

  const host: HostControls | null = isHost ? {
    allowUnmute: list.allowUnmute,
    removed: list.removed,
    onMute: (who: MeetingPerson) => { manager.mutePeer(who.peerId); hostMute(roomId, who); },
    onLiftMute: (who) => { manager.unmutePeer(who.peerId); hostLiftMute(roomId, who); },
    onRemove: (who) => { manager.banPeer(who.peerId); hostRemove(roomId, who); },
    onReadmit: (who) => hostReadmit(roomId, who),
    onAllowUnmute: (allow) => hostSetAllowUnmute(roomId, allow),
  } : null;

  const hostHere = isHost || people.some((p) => p.id === address.hostPeerId);

  return (
    <div className="fixed inset-0 z-20 flex h-[100dvh] flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 px-2 py-2">
        <ExitButton onExit={() => { call.leave(); onExit(); }} />
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>
        <CopyLinkButton url={meetingUrl(publicOrigin(), address)} />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 md:flex-row">
        <section aria-label="Video" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {!hostHere && <div className="px-1 text-sm"><HostStatus /></div>}
          <div className="min-h-0 flex-1"><AvStage people={onStage} className="h-full" /></div>
        </section>
        {panel && (
          <aside className="flex h-[42%] min-h-0 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card md:h-auto md:w-80">
            <h2 className="shrink-0 border-b border-border px-3 py-2 text-sm font-medium">
              {panel === 'chat' ? 'Chat' : `People (${members.length})`}
            </h2>
            <div className="min-h-0 flex-1">
              {panel === 'chat'
                ? <MeetingChat messages={messages} selfUserId={user.id} onSend={send} />
                : <MeetingPeople members={members} host={host} />}
            </div>
          </aside>
        )}
      </div>

      <footer className="flex shrink-0 items-center justify-center gap-1.5 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 sm:gap-2">
        <CallControl
          icon={call.micOn ? Mic : MicOff}
          text="Mic"
          label={call.hostMuted ? 'Muted by the host' : call.micOn ? 'Mute mic' : 'Turn on mic'}
          on={call.micOn}
          busy={call.busy === 'mic'}
          disabled={call.hostMuted}
          onClick={call.toggleMic}
        />
        <CallControl
          icon={call.cameraOn ? Video : VideoOff}
          text="Video"
          label={call.cameraOn ? 'Turn off camera' : 'Turn on camera'}
          on={call.cameraOn}
          busy={call.busy === 'camera'}
          onClick={() => void call.toggleCamera()}
        />
        <CallControl
          icon={call.sharing ? MonitorX : MonitorUp}
          text="Share"
          label={call.sharing ? 'Stop sharing your screen' : 'Share your screen'}
          on={call.sharing}
          busy={call.busy === 'screen'}
          onClick={() => void call.toggleScreen()}
        />
        <CallControl
          icon={MessageSquare}
          text="Chat"
          label={unread ? `Chat, ${unread} new` : 'Chat'}
          on={panel === 'chat'}
          badge={unread}
          onClick={() => setPanel((p) => (p === 'chat' ? null : 'chat'))}
        />
        <CallControl
          icon={Users}
          text="People"
          label="People"
          on={panel === 'people'}
          onClick={() => setPanel((p) => (p === 'people' ? null : 'people'))}
        />
        <Button
          variant="destructive"
          aria-label="Leave meeting"
          className="h-14 w-14 flex-col gap-0.5 rounded-xl px-0 text-[11px] sm:w-16"
          onClick={() => { call.leave(); onLeave(); }}
        >
          <PhoneOff className="h-5 w-5" /> Leave
        </Button>
      </footer>
    </div>
  );
}

/** The app's menu is hidden in a room. Going back ends the call, so ask first. */
function ExitButton({ onExit }: { onExit: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Back to the app" title="Back to the app" className="shrink-0">
          <ArrowLeft className="h-5 w-5" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Go back to the app?</AlertDialogTitle>
          <AlertDialogDescription>You'll leave this meeting. You can join again with the same link.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay</AlertDialogCancel>
          <AlertDialogAction onClick={onExit}>Leave meeting</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
