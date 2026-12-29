import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Users, Video, VideoOff } from 'lucide-react';
import { AvStage } from '@/components/av/AvStage';
import { CallControl } from '@/components/av/CallControl';
import { ChannelMenu } from '@/components/channels/ChannelMenu';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useMeetingCall } from '@/hooks/useMeetingCall';
import type { UserMeta } from '@/lib/auth';
import { cn } from '@/lib/utils';
import {
  hostLiftMute, hostMute, hostReadmit, hostRemove, hostSetAllowUnmute, type MeetingPerson,
} from '@/lib/meeting/meetingModeration';
import { MEETING_EXIT_PATH, meetingPath, meetingUrl, type MeetingAddress } from '@/lib/meeting/meetingRoom';
import { HostStatus } from './MeetingEntry';
import { MeetingChat, useMeetingMessages, useUnreadChat } from './MeetingChat';
import { MeetingChatPane, useMeetingDirect } from './MeetingDirect';
import { MeetingInvite } from './MeetingInvite';
import { MeetingPanel, useMeetingPanel, type MeetingTab } from './MeetingPanel';
import { MeetingPeople, type HostControls, type MeetingMember } from './MeetingPeople';
import { publicOrigin } from '@/lib/routing/publicOrigin';

interface Props {
  address: MeetingAddress;
  roomId: string;
  title: string;
  isHost: boolean;
  startWithMic: boolean;
  /** Another page is open: the call goes on in a small bar. */
  away: boolean;
  onLeave: () => void;
}

export function MeetingRoom(props: Props) {
  const { user } = useAuth();
  return user ? <Room {...props} user={user} /> : null;
}

function Room({ address, roomId, title, isHost, startWithMic, away, onLeave, user }: Props & { user: UserMeta }) {
  const call = useMeetingCall(roomId, user, isHost, startWithMic);
  const { manager, people, list, userIdOf, sendChatLine } = call;
  const messages = useMeetingMessages(roomId);
  const navigate = useNavigate();
  const [panel, setPanel] = useState<MeetingTab | null>('chat');
  const small = useMeetingPanel();

  const chatShown = away ? small.open && small.tab === 'chat' : panel === 'chat';
  const direct = useMeetingDirect(user.id, useMemo(() => people.map((p) => p.id), [people]));
  const roomUnread = useUnreadChat(messages, user.id, chatShown && !direct.shown);
  const unread = roomUnread + direct.unread;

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

  const chat = (
    <MeetingChatPane direct={direct} roomUnread={roomUnread}>
      <MeetingChat roomId={roomId} messages={messages} selfUserId={user.id} onSend={send} />
    </MeetingChatPane>
  );
  const peopleList = <MeetingPeople members={members} host={host} />;

  const invite = <MeetingInvite title={title} url={meetingUrl(publicOrigin(), address)} direct={direct} />;
  if (away) {
    return (
      <MeetingPanel
        view={small}
        title={title}
        roomId={roomId}
        path={meetingPath(address)}
        inviteUrl={meetingUrl(publicOrigin(), address)}
        invite={invite}
        call={call}
        members={members}
        unread={unread}
        hostHere={hostHere}
        chat={chat}
        people={peopleList}
        onLeave={onLeave}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-20 flex h-[100dvh] flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 px-2 py-2">
        <Button asChild variant="ghost" size="icon" className="shrink-0">
          <Link to={MEETING_EXIT_PATH} aria-label="Back to the app" title="Back to the app"><ArrowLeft className="h-5 w-5" /></Link>
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <h1 className="truncate text-base font-semibold">{title}</h1>
          <ChannelMenu current={roomId} label="Channels" />
        </div>
        {invite}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 md:flex-row">
        <section aria-label="Video" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {!hostHere && <div className="px-1 text-sm"><HostStatus /></div>}
          <div className="min-h-0 flex-1"><AvStage people={onStage} closable className="h-full" /></div>
        </section>
        {panel && (
          <aside
            className={cn(
              'flex min-h-0 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card md:h-auto md:w-80',
              // On a phone a private conversation has more above its first line.
              panel === 'chat' && direct.shown && direct.picked ? 'h-[60%]' : 'h-[42%]',
            )}
          >
            <h2 className={cn('shrink-0 border-b border-border px-3 py-2 text-sm font-medium', panel === 'chat' && 'max-md:sr-only')}>
              {panel === 'chat' ? 'Chat' : `People (${members.length})`}
            </h2>
            <div className="min-h-0 flex-1">
              {panel === 'chat' ? chat : peopleList}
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
          onClick={() => { call.leave(); onLeave(); navigate(MEETING_EXIT_PATH); }}
        >
          <PhoneOff className="h-5 w-5" /> Leave
        </Button>
      </footer>
    </div>
  );
}
