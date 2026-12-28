import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Brain, Dices, EyeOff, MessageSquare, Minimize2, PartyPopper, Radio, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LiveBrainScene } from './LiveBrainScene';
import { liveChatVariant } from '@/lib/brain/variants';
import { useAuth } from '@/hooks/useAuth';
import { linePreview } from '@/lib/chat/pictures/pictureLine';
import { roleplayPathOf } from '@/lib/roleplay/roleplayPath';
import { guestsWelcome } from '@/lib/streaming/liveRoom';
import { getRoomChatMessages, onRoomChatMessage } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { bindToStream, callRoomOf, isGameStream } from '@/lib/streaming/gameStream';
import { stopWatchingLiveRoom } from '@/lib/streaming/spectatedLiveRoomStore';
import type { StreamRoom } from '@/types/streaming';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { cn } from '@/lib/utils';
import { BrainPreviewBackdrop } from './BrainPreviewBackdrop';
import { Audience, LiveStage, ResyncButton } from './LiveStage';
import { useLiveStage } from './useLiveStage';

interface LivePostPreviewProps {
  room: StreamRoom;
  title?: string;
  description?: string;
  visibility?: string;
  onPopOut: () => void;
  /** When true the floating dock is currently showing this room. The
   *  preview swaps "Open chat" for a "Dock back" control so the user
   *  can collapse the floating window from the inline post. */
  isPoppedOut?: boolean;
  /** Takes a watcher on stage, through the pre-join screen. */
  onJoin?: () => void;
  canJoin?: boolean;
  isJoining?: boolean;
}

type PreviewChatLine = { id: string; author: string; text: string; ts: number };

/**
 * A live post somebody is watching, or on stage in. It is mounted only after
 * they asked for it (`StreamPostCardContent`), and holds the connection open
 * while it is on the page.
 */
export function LivePostPreview({
  room,
  title,
  description,
  visibility,
  onPopOut,
  isPoppedOut = false,
  onJoin,
  canJoin = true,
  isJoining = false,
}: LivePostPreviewProps): JSX.Element {
  const { user } = useAuth();
  const displayTitle = (room.title || title || 'Live room').trim();
  const [viewMode, setViewMode] = useState<'classic' | 'brain'>('classic');
  const [brainOpened, setBrainOpened] = useState(false);
  const [chatLines, setChatLines] = useState<PreviewChatLine[]>([]);
  const stage = useLiveStage(room);
  const { onStage } = stage;
  const isGame = isGameStream(room);

  const liveVariant = useMemo(() => liveChatVariant({
    room: { id: room.id, title: displayTitle, projectId: room.projectId ?? null },
    onLeave: () => setViewMode('classic'),
    watchOnly: !onStage,
    live: { mayShareScreen: stage.mayShareScreen, chatOpen: isPoppedOut, toggleChat: isPoppedOut ? () => setFloatingLiveDock(null) : onPopOut },
  }), [room.id, displayTitle, room.projectId, onStage, stage.mayShareScreen, isPoppedOut, onPopOut]);

  // People on stage keep their microphone when the window is docked back here.
  useEffect(() => {
    if (!user || isPoppedOut || room.state === 'ended') return;
    return bindToStream({ id: room.id, game: room.game, gameRoom: room.gameRoom }, onStage);
  }, [room.id, room.game, room.gameRoom, room.state, isPoppedOut, user, onStage]);

  useEffect(() => {
    try {
      const seeded = getRoomChatMessages(room.id).slice(-4).map((message) => ({
        id: message.id,
        author: message.senderUsername || message.senderPeerId.slice(0, 8),
        text: message.text.includes('\u0001') ? message.text.split('\u0001').slice(1).join('\u0001') : message.text,
        ts: message.ts,
      }));
      setChatLines(seeded);
    } catch {
      setChatLines([]);
    }
    return onRoomChatMessage((message) => {
      if (message.roomId !== room.id) return;
      const text = message.text.includes('\u0001') ? message.text.split('\u0001').slice(1).join('\u0001') : message.text;
      setChatLines((prev) => {
        if (prev.some((line) => line.id === message.id)) return prev;
        return [...prev, {
          id: message.id,
          author: message.senderUsername || message.senderPeerId.slice(0, 8),
          text,
          ts: message.ts,
        }].slice(-4);
      });
    });
  }, [room.id]);

  // Remote audio is rendered globally by <PersistentAudioLayer/> in App.tsx.

  const stopWatching = () => {
    stopWatchingLiveRoom(room.id);
    if (isPoppedOut) setFloatingLiveDock(null);
  };

  return (
    <div
      role="group"
      aria-label={`Live room ${displayTitle}`}
      className="relative w-full overflow-hidden rounded-2xl border border-border bg-card shadow-lg"
    >
      <BrainPreviewBackdrop />

      <div className="relative z-10 flex flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <Badge variant="destructive" className="gap-1">
            <Radio className="h-3 w-3 animate-pulse" /> Live
          </Badge>
          {visibility && (
            <Badge variant="outline" className="capitalize">
              {visibility.replace('-', ' ')}
            </Badge>
          )}
          <Audience stage={stage} className="ml-auto" />
          <ResyncButton onClick={stage.resync} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-[1_1_100%] break-words text-sm font-semibold text-foreground drop-shadow sm:flex-1 sm:truncate sm:text-base">
            {displayTitle}
          </h3>
          {/* The Brain view would leave the game's call for one of its own. */}
          {!isGame && <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'classic' ? 'secondary' : 'ghost'}
              onClick={() => setViewMode('classic')}
              className="h-7 gap-1 px-2 text-[11px]"
              aria-pressed={viewMode === 'classic'}
            >
              <Video className="h-3.5 w-3.5" /> Normal
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'brain' ? 'secondary' : 'ghost'}
              onClick={() => { setBrainOpened(true); setViewMode('brain'); }}
              className="h-7 gap-1 px-2 text-[11px]"
              aria-pressed={viewMode === 'brain'}
            >
              <Brain className="h-3.5 w-3.5" /> Brain
            </Button>
          </div>}
        </div>
        {description && <p className="line-clamp-2 whitespace-pre-wrap break-words text-xs text-foreground/70">{description}</p>}

        <div className={cn('relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-black', isGame && !onStage ? 'min-h-[300px]' : 'min-h-[180px]')}>
          {/* The Brain scene loads the first time it is chosen, then stays
              mounted across tab toggles to avoid expensive WebGL re-init. */}
          <div
            className={cn(
              // A transform keeps the full-page world inside this box.
              'absolute inset-0 overflow-hidden [transform:translateZ(0)]',
              viewMode === 'brain' ? 'opacity-100' : 'pointer-events-none invisible opacity-0',
            )}
            aria-hidden={viewMode !== 'brain'}
          >
            {brainOpened && <LiveBrainScene variant={liveVariant} />}
          </div>
          {/* The floating window plays the stage while it is open: once is enough. */}
          {viewMode === 'classic' && (isPoppedOut ? (
            <p className="flex h-full items-center justify-center p-4 text-center text-xs text-white/70">
              Playing in the floating window
            </p>
          ) : <LiveStage room={room} stage={stage} className="h-full w-full" />)}
        </div>

        <div className="space-y-1 rounded-lg border border-border bg-background/55 p-2 text-[11px]">
          {chatLines.length > 0 ? chatLines.map((line) => (
            <p key={line.id} className="line-clamp-2 leading-snug text-foreground/75">
              <span className="font-medium text-foreground">{line.author}: </span>{linePreview(line.text)}
            </p>
          )) : (
            <p className="text-foreground/50">No chat yet.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGame && !onStage && (
            <Button asChild size="sm" className="h-8 gap-1.5 px-3 text-xs">
              <Link to={roleplayPathOf(callRoomOf(room))}><Dices className="h-3.5 w-3.5" /> Play too</Link>
            </Button>
          )}
          {onJoin && !isGame && !onStage && stage.connected && guestsWelcome(room) && (
            <Button
              type="button"
              size="sm"
              onClick={onJoin}
              disabled={!canJoin || isJoining}
              className="h-8 gap-1.5 px-3 text-xs"
            >
              <PartyPopper className="h-3.5 w-3.5" /> {isJoining ? 'Joining…' : 'Join the Fun'}
            </Button>
          )}
          {isPoppedOut ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setFloatingLiveDock(null)}
              className="h-8 gap-1.5 px-3 text-xs"
              aria-label="Dock floating live window back into post"
            >
              <Minimize2 className="h-3.5 w-3.5" /> Dock back
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onPopOut}
              className="h-8 gap-1.5 px-3 text-xs"
              aria-label="Open live chat in floating window"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Open chat
            </Button>
          )}
          {!onStage && (
            <Button type="button" size="sm" variant="ghost" onClick={stopWatching} className="ml-auto h-8 gap-1.5 px-3 text-xs">
              <EyeOff className="h-3.5 w-3.5" /> Stop watching
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default LivePostPreview;
