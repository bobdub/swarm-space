import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Brain, ExternalLink, EyeOff, LayoutGrid, LogOut, Maximize2, Mic, MicOff, Minimize2, MonitorUp, MonitorX, Radio, Video, VideoOff, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { BrainChatPanel, type BrainChatLine } from '@/components/brain/BrainChatPanel';
import { clearBrainSync, isBrainSynced } from '@/lib/brain/brainSyncStore';
import { canShareScreen } from '@/lib/webrtc/shareScreen';
import { LiveBrainScene } from './LiveBrainScene';
import { Audience, LiveStage, ResyncButton } from './LiveStage';
import { useLiveStage } from './useLiveStage';
import { liveChatVariant } from '@/lib/brain/variants';
import { useStreaming } from '@/hooks/useStreaming';
import { useAuth } from '@/hooks/useAuth';
import type { BrainVoicePeer } from '@/hooks/useBrainVoice';
import {
  sendRoomChatMessage,
  onRoomChatMessage,
  getRoomChatMessages,
  type RoomChatMessage,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { chooseLiveMic, clearLeaveLatch, latchLeave, stopWatchingLiveRoom } from '@/lib/streaming/spectatedLiveRoomStore';
import { bindToStream, callRoomOf, isGameStream } from '@/lib/streaming/gameStream';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import type { VideoParticipant } from '@/lib/webrtc/types';
import type { StreamRoom } from '@/types/streaming';
import { claimAvPriority } from '@/lib/streaming/avPriority';
import { registerLivePostBox } from '@/lib/streaming/livePostBoxRegistry';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { cn } from '@/lib/utils';

interface LivePostBoxBodyProps {
  room: StreamRoom;
  title?: string;
  visibility?: string;
  /** When true, render a compact "Pop in" control instead of "Pop out". */
  floating?: boolean;
  /** Called when user requests to re-dock the floating window. */
  onDockBack?: () => void;
  /** Called when user requests to pop the body out into the floating dock. */
  onPopOut?: () => void;
  /** In the full-page Brain: whether this window is put away, and putting it away or calling it back. */
  tucked?: boolean;
  onTuck?: (tucked: boolean) => void;
}

/**
 * Shared live post box content: the stage, classic chat (no Infinity) and
 * the immersive Brain overlay. Only people on stage get microphone, camera
 * and leave controls, and only the host the screen share; a watcher watches
 * and chats. Used inside the app-level `FloatingLiveDock`.
 */
export function LivePostBoxBody({
  room,
  title,
  visibility,
  floating = false,
  onDockBack,
  onPopOut,
  tucked = false,
  onTuck,
}: LivePostBoxBodyProps): JSX.Element {
  const { user } = useAuth();
  const { leaveRoom, setRoomBroadcastState } = useStreaming();
  const roomId = room.id;
  const displayTitle = (room.title || title || 'Live room').trim();
  const roomEnded = Boolean(
    room?.state === 'ended' || room?.broadcast?.state === 'ended' || room?.endedAt,
  );

  const [chatLines, setChatLines] = useState<BrainChatLine[]>([]);
  const [immersiveOpen, setImmersiveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [viewMode, setViewMode] = useState<'classic' | 'brain'>('classic');
  const [brainOpened, setBrainOpened] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [rtcParticipants, setRtcParticipants] = useState<VideoParticipant[]>([]);
  const stage = useLiveStage(room);
  const { isHost, onStage } = stage;
  const isGame = isGameStream(room);
  // The streamer plays on the game's own page, with its microphone and its Stop: here they only chat.
  const chatOnly = isGame && onStage;

  // Clear any prior latch when the body genuinely mounts (user re-engaged).
  // Before registering, which a standing latch would refuse.
  const callRoom = callRoomOf(room);
  useEffect(() => { clearLeaveLatch(callRoom); }, [callRoom]);

  // Say how this surface takes part in `roomId`. The single app-level
  // <LiveRoomVoiceHost/> owns joinRoom/leaveRoom; here we just declare
  // intent so multiple surfaces (inline preview + dock) never both call
  // leaveRoom and kick each other out.
  useEffect(() => {
    if (roomEnded) return;
    return bindToStream({ id: roomId, game: room.game, gameRoom: room.gameRoom }, onStage);
  }, [roomId, room.game, room.gameRoom, roomEnded, onStage]);
  const isMuted = !micOn;
  const toggleMute = useCallback(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const next = !micOn;
    if (next && !manager.hasLiveAudioTrack()) {
      // Came on stage without a microphone: this is where it is asked for.
      void manager.startLocalStream(true, false).then(() => {
        chooseLiveMic(roomId, true);
        manager.toggleAudio(true);
        setMicOn(true);
      }).catch(() => toast.error("Couldn't turn on your mic. Check the browser's microphone permission."));
      return;
    }
    manager.toggleAudio(next);
    setMicOn(next);
  }, [micOn, roomId, user]);
  const sendChatLine = useCallback((text: string, lineId: string) => {
    if (!user) return;
    try {
      sendRoomChatMessage(roomId, `${lineId}\u0001${text}`, user.id, user.username);
    } catch (err) {
      console.warn('[LivePostBox] chat send failed', err);
    }
  }, [roomId, user]);
  const onChatLine = useCallback((handler: (line: { id: string; author: string; text: string; ts: number; peerId: string }) => void) => {
    return onRoomChatMessage((msg: RoomChatMessage) => {
      if (msg.roomId !== roomId) return;
      if (user && msg.senderUserId === user.id) return;
      const sep = msg.text.indexOf('\u0001');
      const id = sep > 0 ? msg.text.slice(0, sep) : msg.id;
      const text = sep > 0 ? msg.text.slice(sep + 1) : msg.text;
      handler({
        id,
        author: msg.senderUsername || msg.senderPeerId.slice(0, 8),
        text,
        ts: msg.ts,
        peerId: msg.senderPeerId,
      });
    });
  }, [roomId, user]);

  // Mirror manager state into local component state so the camera tile
  // re-renders when remote streams arrive or local tracks toggle.
  useEffect(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const sync = () => {
      setRtcParticipants(manager.getParticipants());
      const stream = manager.getLocalStream?.() ?? null;
      setCameraOn(Boolean(stream?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live')));
      const audioTrack = stream?.getAudioTracks().find((t) => t.readyState === 'live');
      setMicOn(Boolean(audioTrack?.enabled));
    };
    sync();
    const unsub = manager.onMessage(() => sync());
    const poll = window.setInterval(sync, 1500);
    return () => { unsub(); window.clearInterval(poll); };
  }, [user]);

  useEffect(() => claimAvPriority(), []);

  useEffect(() => registerLivePostBox(roomId), [roomId]);

  useEffect(() => {
    // Seed from any chat history the bridge already cached for this room.
    try {
      const seeded = getRoomChatMessages(roomId).map((msg) => {
        const sep = msg.text.indexOf('\u0001');
        const id = sep > 0 ? msg.text.slice(0, sep) : msg.id;
        const text = sep > 0 ? msg.text.slice(sep + 1) : msg.text;
        return {
          id,
          author: msg.senderUsername || msg.senderPeerId.slice(0, 8),
          text,
          ts: msg.ts,
          authorId: msg.senderPeerId,
        } satisfies BrainChatLine;
      });
      setChatLines(seeded);
    } catch { /* ignore */ }
  }, [roomId]);

  useEffect(() => {
    const unsub = onChatLine((line) => {
      setChatLines((prev) => {
        if (prev.some((p) => p.id === line.id)) return prev;
        return [...prev, {
          id: line.id,
          author: line.author,
          text: line.text,
          ts: line.ts,
          authorId: line.peerId,
        }];
      });
    });
    return unsub;
  }, [onChatLine]);

  // Chat history is seeded by the mesh bridge; new lines arrive via onChatLine.

  const handleSend = useCallback((text: string, replyTo?: BrainChatLine['replyTo']) => {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const author = user?.displayName || user?.username || 'You';
    setChatLines((prev) => [...prev, {
      id, author, text, ts: Date.now(), authorId: user?.id, replyTo,
    }]);
    try { sendChatLine(text, id); } catch { /* ignore */ }
  }, [sendChatLine, user]);

  // The room's Brain view may have asked to stay in the call; leaving it means leaving it.
  const letGo = useCallback(() => {
    stopWatchingLiveRoom(roomId);
    if (isBrainSynced(roomId)) clearBrainSync();
  }, [roomId]);

  const handleLeave = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      letGo();
      if (user) {
        const manager = getWebRTCManager(user.id, user.username);
        await manager.leaveRoom().catch(() => undefined);
        manager.stopLocalStream();
      }
      // Latch so a remounting passive preview can't silently re-join us.
      latchLeave(roomId);
      // Close first: with the window still open the post would take them for a watcher.
      setFloatingLiveDock(null);
      await leaveRoom(roomId);
    } catch (err) {
      console.warn('[LivePostBox] leaveRoom failed', err);
    } finally {
      setLeaving(false);
    }
  }, [leaveRoom, roomId, leaving, user, letGo]);

  const stopWatching = () => {
    letGo();
    setFloatingLiveDock(null);
  };

  const handleEndLive = useCallback(async () => {
    if (!isHost) return;
    try {
      await setRoomBroadcastState(roomId, 'ended');
      letGo();
      if (user) {
        const manager = getWebRTCManager(user.id, user.username);
        await manager.leaveRoom().catch(() => undefined);
        manager.stopLocalStream();
      }
      setFloatingLiveDock(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to end live');
    }
  }, [isHost, roomId, setRoomBroadcastState, user, letGo]);

  const toNormal = useCallback(() => {
    // The full-page world is gone with this; the small one loads again when asked for.
    if (immersiveOpen) setBrainOpened(false);
    setImmersiveOpen(false);
    setViewMode('classic');
    onTuck?.(false);
  }, [immersiveOpen, onTuck]);

  const { mayShareScreen } = stage;
  const liveVariant = useMemo(() => liveChatVariant({
    room: { id: roomId, title: displayTitle, projectId: room.projectId ?? null },
    onLeave: toNormal,
    watchOnly: !onStage,
    // The small world has this window's chat right below it.
    live: immersiveOpen
      ? { mayShareScreen, chatOpen: !tucked, toggleChat: () => onTuck?.(!tucked) }
      : { mayShareScreen },
  }), [roomId, displayTitle, room.projectId, toNormal, onStage, mayShareScreen, immersiveOpen, tucked, onTuck]);

  const voicePeers = useMemo<BrainVoicePeer[]>(() => rtcParticipants.map((p) => ({
    peerId: p.peerId,
    username: p.username || p.peerId.slice(0, 8),
  })), [rtcParticipants]);

  const toggleCamera = useCallback(async () => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    if (cameraOn) {
      manager.toggleVideo(false);
      setCameraOn(false);
      return;
    }
    // A camera alone must not bring in a microphone nobody turned on.
    const stream = await manager.startLocalStream(manager.hasLiveAudioTrack(), true).catch((err) => {
      console.warn('[LivePostBox] camera request denied', err);
      return null;
    });
    if (stream) {
      manager.toggleVideo(true);
      setCameraOn(true);
    }
  }, [cameraOn, user]);

  const smallBrain = viewMode === 'brain' && !immersiveOpen;
  const paneClass = cn(
    'relative w-full overflow-hidden bg-black',
    // The picture is what people came to see: it gets the larger part, and the chat the rest.
    floating ? 'min-h-[120px] flex-[1.5_1_0%]' : 'min-h-[180px] flex-1',
  );

  return (
    <div role="form" aria-label="Live stream room" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.2em] text-foreground/60">
        <Badge variant="destructive" className="gap-1">
          <Radio className="h-3 w-3 animate-pulse" /> Live
        </Badge>
        {!floating && (
          <span className="min-w-0 flex-1 truncate text-sm font-semibold normal-case tracking-normal text-foreground">
            {displayTitle}
          </span>
        )}
        {onStage && !chatOnly && (
          <Badge variant={isMuted ? 'outline' : 'default'} className="gap-1">
            {isMuted ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3 animate-pulse" />}
            {isMuted ? 'Mic muted' : 'Broadcasting'}
          </Badge>
        )}
        {visibility && (
          <Badge variant="outline" className="capitalize">{visibility.replace('-', ' ')}</Badge>
        )}
        <Audience stage={stage} className="ml-auto" />
        <ResyncButton onClick={stage.resync} />
        {floating && immersiveOpen ? (
          <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => onTuck?.(true)} aria-label="Put the live window away">
            <Minimize2 className="h-3.5 w-3.5" /> Hide
          </Button>
        ) : floating ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => onDockBack?.()}
            aria-label="Dock window back into post"
          >
            <Minimize2 className="h-3.5 w-3.5" /> Dock
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => onPopOut?.()}
            aria-label="Pop chat out to a floating window"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Pop out
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[hsla(180,80%,60%,0.18)] bg-[hsla(245,70%,12%,0.55)] shadow-xl backdrop-blur">
        {/* View switcher: the normal stage or the Brain world, for this viewer alone */}
        {!isGame && <div className="flex items-center gap-1 border-b border-[hsla(180,80%,60%,0.18)] bg-black/40 p-1.5">
          <Button
            type="button"
            size="sm"
            variant={viewMode === 'classic' ? 'secondary' : 'ghost'}
            onClick={toNormal}
            className="h-7 gap-1 px-2 text-[11px]"
            aria-pressed={viewMode === 'classic'}
          >
            <LayoutGrid className="h-3.5 w-3.5" /> Normal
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
          {smallBrain && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto h-7 gap-1 px-2 text-[11px]"
              onClick={() => { setImmersiveOpen(true); onTuck?.(true); }}
              aria-label="Enter Brain as a player"
            >
              <Maximize2 className="h-3.5 w-3.5" /> Enter
            </Button>
          )}
        </div>}

        {!chatOnly && <div className={paneClass}>
          {/* Loads the first time it is chosen, then stays mounted, as in the post. */}
          <div
            // A transform keeps the full-page world inside this box.
            className={cn('absolute inset-0 overflow-hidden [transform:translateZ(0)]', !smallBrain && 'pointer-events-none invisible opacity-0')}
            aria-hidden={!smallBrain}
          >
            {brainOpened && !immersiveOpen && <LiveBrainScene variant={liveVariant} />}
          </div>
          {/* Put away, it draws nothing, so nobody goes on sending pictures to it. */}
          {!smallBrain && !tucked && <LiveStage room={room} stage={stage} className="h-full w-full" />}
        </div>}

        {/* Remote audio is rendered globally by <PersistentAudioLayer/> in App.tsx. */}

        {/* Controls for people on stage; a watcher can only stop watching. */}
        {!chatOnly && <div className="flex flex-wrap items-center gap-2 border-t border-[hsla(180,80%,60%,0.18)] bg-black/30 p-2">
          {onStage && <>
          <Button
            type="button"
            size="sm"
            variant={isMuted ? 'outline' : 'secondary'}
            onClick={toggleMute}
            className="gap-1.5"
          >
            {isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {isMuted ? 'Mic off' : 'Mic on'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={cameraOn ? 'secondary' : 'outline'}
            onClick={toggleCamera}
            className="gap-1.5"
          >
            {cameraOn ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
            {cameraOn ? 'Cam on' : 'Cam off'}
          </Button>
          {(stage.isSharing || (mayShareScreen && canShareScreen())) && (
            <Button
              type="button"
              size="sm"
              variant={stage.isSharing ? 'secondary' : 'outline'}
              onClick={() => void stage.toggleScreen()}
              disabled={stage.choosingScreen}
              className="gap-1.5"
            >
              {stage.isSharing ? <MonitorX className="h-3.5 w-3.5" /> : <MonitorUp className="h-3.5 w-3.5" />}
              {stage.isSharing ? 'Stop sharing' : 'Share screen'}
            </Button>
          )}
          </>}
          <div className="ml-auto flex items-center gap-2">
            {!onStage && (
              <Button type="button" size="sm" variant="ghost" onClick={stopWatching} className="gap-1.5 text-foreground/70">
                <EyeOff className="h-3.5 w-3.5" /> Stop watching
              </Button>
            )}
            {onStage && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleLeave}
              disabled={leaving}
              className="gap-1.5 text-foreground/70"
              aria-label="Leave live room"
            >
              <LogOut className="h-3.5 w-3.5" /> {leaving ? 'Leaving…' : 'Leave'}
            </Button>
            )}
            {isHost && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={handleEndLive}
                className="gap-1.5"
                aria-label="End live room"
              >
                <X className="h-3.5 w-3.5" /> End live
              </Button>
            )}
          </div>
        </div>}

        {/* Classic chat (no Infinity) — fills remaining height */}
        <div className={cn('flex min-h-0 flex-1 flex-col border-t border-[hsla(180,80%,60%,0.18)] bg-black/20 p-2', floating ? 'min-h-[240px]' : 'min-h-[220px]')}>
          <BrainChatPanel
            lines={chatLines}
            onSend={handleSend}
            voicePeers={voicePeers}
            rtcParticipants={rtcParticipants}
            voiceOn={!isMuted}
            roomId={roomId}
            variant="embedded"
            chatMode="classic"
            variantCapabilities={{
              portals: false,
              promoteToFeed: false,
              infinityAlwaysReplies: false,
              membershipGated: false,
            }}
          />
        </div>
      </div>

      {immersiveOpen && typeof document !== 'undefined' && createPortal(
        // Under the live window, which floats over it when called on.
        <div className="fixed inset-0 z-[60] bg-background">
          <LiveBrainScene variant={liveVariant} />
        </div>,
        document.body,
      )}
    </div>
  );
}

export default LivePostBoxBody;