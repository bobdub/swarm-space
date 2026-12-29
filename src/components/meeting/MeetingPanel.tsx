import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Maximize2, MessageSquare, Mic, MicOff, Minus, PanelTopOpen, PhoneOff, Users, Video, VideoOff,
} from 'lucide-react';
import { AvWindow } from '@/components/av/AvWindow';
import { useCallBarTop } from '@/components/av/CallBar';
import { CallDockBar } from '@/components/av/CallDock';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { ScreenShareButton } from '@/components/av/ScreenShareButton';
import { WatchAgainButton } from '@/components/av/WatchAgainButton';
import { ChannelMenu } from '@/components/channels/ChannelMenu';
import { Button } from '@/components/ui/button';
import type { useMeetingCall } from '@/hooks/useMeetingCall';
import { cn } from '@/lib/utils';
import type { MeetingMember } from './MeetingPeople';

export type MeetingTab = 'chat' | 'people';

const OPEN_KEY = 'swarm:meeting-panel-open';

/** As this device last left it. At first open where there is room beside the page, a small bar on phones. */
function openAtFirst(): boolean {
  try {
    const kept = localStorage.getItem(OPEN_KEY);
    if (kept !== null) return kept === '1';
  } catch { /* storage blocked */ }
  return window.innerWidth >= 768;
}

export interface MeetingPanelView {
  open: boolean;
  setOpen: (open: boolean) => void;
  tab: MeetingTab | null;
  setTab: (tab: MeetingTab | null) => void;
}

/** Held by the room, so the panel is as it was after a visit to the room, and unread lines are counted right. */
export function useMeetingPanel(): MeetingPanelView {
  const [open, setOpenState] = useState(openAtFirst);
  const [tab, setTab] = useState<MeetingTab | null>(null);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    try { localStorage.setItem(OPEN_KEY, next ? '1' : '0'); } catch { /* storage blocked */ }
  };
  return { open, setOpen, tab, setTab };
}

const Unread = ({ count }: { count: number }) => count === 0 ? null : (
  <span aria-hidden className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground">
    {count > 99 ? '99+' : count}
  </span>
);

interface MeetingPanelProps {
  view: MeetingPanelView;
  title: string;
  roomId: string;
  path: string;
  inviteUrl: string;
  /** The invite button, when the call has more than a link to copy. */
  invite?: ReactNode;
  call: ReturnType<typeof useMeetingCall>;
  members: MeetingMember[];
  unread: number;
  hostHere: boolean;
  /** The room's own chat and people list, drawn here while their tab is open. */
  chat: ReactNode;
  people: ReactNode;
  onLeave: () => void;
}

/** The meeting while another page is open: a panel with the room's essentials, or a small bar, and the call's window. */
export function MeetingPanel(props: MeetingPanelProps) {
  const { view, title, roomId, path, call, unread, onLeave } = props;
  const chatLabel = unread ? `Chat, ${unread} new` : 'Chat';
  return (
    <>
      {view.open ? <Card {...props} chatLabel={chatLabel} /> : (
        <CallDockBar kind="meeting" icon={Users} title={title} roomId={roomId} path={path} call={call} onLeave={onLeave}>
          <Button
            type="button" size="icon" variant="ghost" className="relative h-8 w-8 shrink-0"
            aria-label={chatLabel} title={chatLabel}
            onClick={() => { view.setTab('chat'); view.setOpen(true); }}
          >
            <MessageSquare className="h-4 w-4" />
            <Unread count={unread} />
          </Button>
          {/* A phone's bar has no room for it; there the chat button opens the panel. */}
          <Button
            type="button" size="icon" variant="ghost" className="hidden h-8 w-8 shrink-0 sm:inline-flex"
            aria-label="Open the meeting panel" title="Open the meeting panel"
            onClick={() => view.setOpen(true)}
          >
            <PanelTopOpen className="h-4 w-4" />
          </Button>
        </CallDockBar>
      )}
      <AvWindow people={call.people} />
    </>
  );
}

const FACES = 6;

function Card({ view, title, roomId, path, inviteUrl, invite, call, members, unread, chatLabel, hostHere, chat, people, onLeave }: MeetingPanelProps & { chatLabel: string }) {
  const navigate = useNavigate();
  const top = useCallBarTop();
  const { tab, setTab } = view;
  const pick = (next: MeetingTab) => setTab(tab === next ? null : next);
  const extra = members.length - FACES;
  // The call's window opens in the corner below: end above it while it is there. Otherwise clear of a
  // phone's bottom menu and the chat button above it.
  const below = call.people.some((p) => p.screen) ? '24rem' : call.people.some((p) => p.camera) ? '14rem' : '8rem';
  return (
    <section
      aria-label={`Meeting: ${title}`}
      style={{ top, maxHeight: `clamp(20rem, calc(100dvh - ${top} - ${below} - env(safe-area-inset-bottom)), 34rem)` }}
      className={cn(
        'fixed right-3 z-40 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-xl',
        tab && 'h-[34rem]',
      )}
    >
      <header className="flex shrink-0 items-center gap-1 px-3 pt-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="truncate text-sm font-semibold">{title}</h2>
            <ChannelMenu current={roomId} className="h-6" />
          </div>
          <p className="text-xs text-foreground/60">{hostHere ? `${members.length} in the meeting` : 'The host is away'}</p>
        </div>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => navigate(path)} aria-label={`Return to ${title}`} title="Return to the room">
          <Maximize2 className="h-4 w-4" />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => view.setOpen(false)} aria-label="Shrink the meeting panel" title="Shrink to a small bar">
          <Minus className="h-4 w-4" />
        </Button>
      </header>

      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <ul aria-label="In the meeting" className="flex min-w-0 flex-1 gap-1.5">
          {members.slice(0, FACES).map((m) => (
            <li key={m.peerId} className="relative" title={`${m.name}${m.isSelf ? ' (you)' : ''}${m.isHost ? ', host' : ''}`}>
              <span
                aria-hidden
                className={cn('flex h-7 w-7 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase', !m.muted && 'ring-2 ring-primary')}
              >
                {[...m.name][0] ?? '?'}
              </span>
              <span className="sr-only">{m.name}{m.isSelf && ' (you)'}, {m.muted ? 'muted' : 'mic on'}</span>
            </li>
          ))}
          {extra > 0 && <li className="flex h-7 items-center text-xs text-foreground/60">+{extra}</li>}
        </ul>
        {invite ?? <CopyLinkButton url={inviteUrl} label="Invite" />}
      </div>

      {tab && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-border">
          <h3 className="sr-only">{tab === 'chat' ? 'Chat' : 'People'}</h3>
          <div className="min-h-0 flex-1">{tab === 'chat' ? chat : people}</div>
        </div>
      )}

      <footer className="flex shrink-0 items-center gap-1 border-t border-border px-2 py-1.5">
        <Button
          type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0"
          disabled={call.hostMuted || call.busy === 'mic'}
          onClick={call.toggleMic}
          aria-label={call.hostMuted ? 'Muted by the host' : call.micOn ? 'Mute mic' : 'Turn on mic'}
        >
          {call.micOn ? <Mic className="h-4 w-4 text-primary" /> : <MicOff className="h-4 w-4" />}
        </Button>
        <Button
          type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0"
          disabled={call.busy === 'camera'}
          onClick={() => void call.toggleCamera()}
          aria-label={call.cameraOn ? 'Turn off camera' : 'Turn on camera'}
        >
          {call.cameraOn ? <Video className="h-4 w-4 text-primary" /> : <VideoOff className="h-4 w-4" />}
        </Button>
        <WatchAgainButton people={call.people} size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-gold" />
        <ScreenShareButton sharing={call.sharing} busy={call.busy === 'screen'} onClick={() => void call.toggleScreen()} />
        <Button type="button" size="icon" variant={tab === 'chat' ? 'secondary' : 'ghost'} className="relative h-8 w-8 shrink-0" aria-pressed={tab === 'chat'} aria-label={chatLabel} title={chatLabel} onClick={() => pick('chat')}>
          <MessageSquare className="h-4 w-4" />
          <Unread count={unread} />
        </Button>
        <Button type="button" size="icon" variant={tab === 'people' ? 'secondary' : 'ghost'} className="h-8 w-8 shrink-0" aria-pressed={tab === 'people'} aria-label="People" title="People" onClick={() => pick('people')}>
          <Users className="h-4 w-4" />
        </Button>
        <Button
          type="button" size="sm" variant="destructive" className="ml-auto h-8 shrink-0 gap-1.5 rounded-full px-3"
          onClick={() => { call.leave(); onLeave(); }} aria-label="Leave meeting"
        >
          <PhoneOff className="h-4 w-4" /> Leave
        </Button>
      </footer>
    </section>
  );
}
