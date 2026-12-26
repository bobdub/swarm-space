import { useNavigate } from 'react-router-dom';
import { Mic, MicOff, MonitorX, PhoneOff, Users, Video, VideoOff } from 'lucide-react';
import { CallBar } from '@/components/av/CallBar';
import { AvWindow } from '@/components/av/AvWindow';
import { Button } from '@/components/ui/button';
import type { useMeetingCall } from '@/hooks/useMeetingCall';

/** A running meeting while another page is open: the way back, the devices, and Leave. */
export function MeetingDock({ title, path, call, onLeave }: {
  title: string;
  path: string;
  call: ReturnType<typeof useMeetingCall>;
  onLeave: () => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      <CallBar label="Meeting in progress">
        <button
          type="button"
          onClick={() => navigate(path)}
          className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
          aria-label={`Return to ${title}`}
        >
          <Users className="h-4 w-4 shrink-0 text-primary" />
          <span className="truncate">{title}</span>
          <span className="shrink-0 text-muted-foreground">· {call.people.length}</span>
        </button>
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
        {call.sharing && (
          <Button
            type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-primary"
            onClick={() => void call.toggleScreen()} aria-label="Stop sharing your screen"
          >
            <MonitorX className="h-4 w-4" />
          </Button>
        )}
        <Button
          type="button" size="icon" variant="destructive" className="h-8 w-8 shrink-0 rounded-full"
          onClick={() => { call.leave(); onLeave(); }} aria-label="Leave meeting"
        >
          <PhoneOff className="h-4 w-4" />
        </Button>
      </CallBar>
      <AvWindow people={call.people} />
    </>
  );
}
