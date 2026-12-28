import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, MicOff, PhoneOff, Video, VideoOff, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ChannelMenu } from '@/components/channels/ChannelMenu';
import type { useMeetingCall } from '@/hooks/useMeetingCall';
import { AvWindow } from './AvWindow';
import { CallBar } from './CallBar';
import { ScreenShareButton } from './ScreenShareButton';
import { WatchAgainButton } from './WatchAgainButton';

interface CallDockProps {
  kind: 'meeting' | 'game';
  icon: LucideIcon;
  title: string;
  roomId: string;
  /** Shown beside the title when something needs the member. */
  note?: string;
  path: string;
  call: ReturnType<typeof useMeetingCall>;
  onLeave: () => void;
  /** More buttons, ahead of Leave. */
  children?: ReactNode;
}

/** A running meeting or game while another page is open: the way back, the devices, and Leave. */
export function CallDock(props: CallDockProps) {
  return (
    <>
      <CallDockBar {...props} />
      <AvWindow people={props.call.people} />
    </>
  );
}

/** The bar alone, without the call's window. */
export function CallDockBar({ kind, icon: Icon, title, roomId, note, path, call, onLeave, children }: CallDockProps) {
  const navigate = useNavigate();
  return (
    <CallBar label={kind === 'meeting' ? 'Meeting in progress' : 'Game in progress'}>
      <button
        type="button"
        onClick={() => navigate(path)}
        className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
        aria-label={`Return to ${title}${note ? `, ${note}` : ''}`}
      >
        <Icon className="h-4 w-4 shrink-0 text-primary" />
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-muted-foreground">· {call.people.length}</span>
        {note && <span className="shrink-0 text-gold">· {note}</span>}
      </button>
      <ChannelMenu current={roomId} />
      <Button
        type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0"
        disabled={call.hostMuted || call.busy === 'mic'}
        onClick={call.toggleMic}
        aria-label={call.hostMuted ? 'Muted by the host' : call.micOn ? 'Mute mic' : 'Turn on mic'}
      >
        {call.micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
      </Button>
      <Button
        type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0"
        disabled={call.busy === 'camera'}
        onClick={() => void call.toggleCamera()}
        aria-label={call.cameraOn ? 'Turn off camera' : 'Turn on camera'}
      >
        {call.cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
      </Button>
      <WatchAgainButton people={call.people} size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-gold" />
      <ScreenShareButton sharing={call.sharing} busy={call.busy === 'screen'} onClick={() => void call.toggleScreen()} />
      {children}
      <Button
        type="button" size="icon" variant="destructive" className="h-8 w-8 shrink-0 rounded-full"
        onClick={() => { call.leave(); onLeave(); }} aria-label={`Leave ${kind}`}
      >
        <PhoneOff className="h-4 w-4" />
      </Button>
    </CallBar>
  );
}
