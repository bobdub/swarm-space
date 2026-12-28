import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStreaming } from "@/hooks/useStreaming";
import { useAuth } from "@/hooks/useAuth";
import type { Post } from "@/types";
import { getAll } from "@/lib/store";
import { toast } from "sonner";
import { Loader2, Lock, PlayCircle, Radio, Clock } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { getKnownRoom, requestRoom as requestRoomFromPeers } from "@/lib/streaming/streamSync.standalone";
import { getRecordingBlob } from "@/lib/streaming/recordingStore";
import { PreJoinModal } from "./PreJoinModal";
import { LivePostBox } from "./LivePostBox";
import { ViewerCount } from "./LiveStage";
import { getMeetingCall } from "@/lib/meeting/meetingCall";
import { getFloatingLiveDock, setFloatingLiveDock, subscribeFloatingLiveDock } from "@/lib/streaming/floatingLiveDockStore";
import { callRoomOf, isGameStream } from "@/lib/streaming/gameStream";
import { MAX_STREAM_DESCRIPTION } from "@/lib/streaming/liveRoom";
import {
  chooseLiveMic,
  clearLeaveLatch,
  getLiveRoomBinding,
  stopWatchingLiveRoom,
  useWatchedLiveRoom,
  watchLiveRoom,
} from "@/lib/streaming/spectatedLiveRoomStore";
import type { StreamRoom } from "@/types/streaming";

interface StreamPostCardContentProps {
  post: Post;
}

const RECORDING_PROCESSING_WINDOW_MS = 180_000;

export function StreamPostCardContent({ post }: StreamPostCardContentProps): JSX.Element {
  const stream = post.stream ?? null;
  const { roomsById, activeRoom, connect, joinRoom, refreshRoom } = useStreaming();
  const { user } = useAuth();
  const [isJoining, setIsJoining] = useState(false);
  const [hydrateAttempted, setHydrateAttempted] = useState(false);
  const [showPreJoin, setShowPreJoin] = useState(false);
  const [pendingJoinRoomId, setPendingJoinRoomId] = useState<string | null>(null);
  const [resolvedRecordingId, setResolvedRecordingId] = useState<string | null>(
    stream?.recordingId ?? null,
  );
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingProcessing, setRecordingProcessing] = useState(false);
  const [transferProgress, setTransferProgress] = useState<{
    fileName: string;
    percent: number;
    receivedChunks: number;
    totalChunks: number;
    complete: boolean;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const room = stream ? roomsById[stream.roomId] : undefined;
  const knownRoomSnapshot = stream ? getKnownRoom(stream.roomId) : undefined;
  const previewRoom = (room ?? knownRoomSnapshot) as typeof room;
  const localPostEnded = Boolean(stream?.broadcastState === "ended" || stream?.endedAt);
  const remoteRoomEnded = Boolean(
    room?.state === "ended" ||
      room?.broadcast?.state === "ended" ||
      room?.endedAt ||
      knownRoomSnapshot?.state === "ended" ||
      knownRoomSnapshot?.broadcast?.state === "ended" ||
      knownRoomSnapshot?.endedAt,
  );
  const [endedLocked, setEndedLocked] = useState(localPostEnded || remoteRoomEnded);

  useEffect(() => {
    if (localPostEnded || remoteRoomEnded) {
      setEndedLocked(true);
    }
  }, [localPostEnded, remoteRoomEnded]);

  useEffect(() => {
    if (!stream) return;
    if (stream.broadcastState === "ended") return;
    if (room) return;
    if (hydrateAttempted) return;
    setHydrateAttempted(true);
    const knownRoom = getKnownRoom(stream.roomId);
    if (knownRoom) {
      refreshRoom(stream.roomId).catch(() => {});
      return;
    }
    requestRoomFromPeers(stream.roomId);
    refreshRoom(stream.roomId).catch(() => {});
  }, [stream, room, refreshRoom, hydrateAttempted]);

  const applyRecordingBlob = useCallback((blob: Blob) => {
    if (!blob.size) return;
    const url = URL.createObjectURL(blob);
    setRecordingUrl((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev);
      }
      return url;
    });
    setRecordingProcessing(false);
  }, []);

  useEffect(() => {
    return () => {
      setRecordingUrl((prev) => {
        if (prev) {
          URL.revokeObjectURL(prev);
        }
        return null;
      });
    };
  }, []);

  useEffect(() => {
    const incomingRecordingId =
      stream?.recordingId ??
      room?.recording?.recordingId ??
      knownRoomSnapshot?.recording?.recordingId ??
      null;
    if (incomingRecordingId) {
      setResolvedRecordingId(incomingRecordingId);
    }
  }, [stream?.recordingId, room?.recording?.recordingId, knownRoomSnapshot?.recording?.recordingId]);

  // Load recording blob from IndexedDB when ended
  useEffect(() => {
    const recordingId = resolvedRecordingId ?? stream?.recordingId ?? room?.recording?.recordingId ?? null;
    if (!recordingId) return;
    const isEnded = endedLocked;
    if (!isEnded) return;

    let cancelled = false;
    getRecordingBlob(recordingId).then((blob) => {
      if (cancelled || !blob) return;
      applyRecordingBlob(blob);
    });

    return () => {
      cancelled = true;
    };
  }, [resolvedRecordingId, stream?.recordingId, room?.recording?.recordingId, knownRoomSnapshot?.recording?.recordingId, endedLocked, applyRecordingBlob]);

  const promotedLabel = useMemo(() => {
    if (!stream?.promotedAt) return null;
    try {
      return formatDistanceToNow(new Date(stream.promotedAt), { addSuffix: true });
    } catch {
      return null;
    }
  }, [stream?.promotedAt]);

  const endedLabel = useMemo(() => {
    if (!stream) return null;
    const endedAt = stream.endedAt ?? room?.endedAt;
    if (!endedAt) return null;
    try {
      return formatDistanceToNow(new Date(endedAt), { addSuffix: true });
    } catch {
      return null;
    }
  }, [stream, room?.endedAt]);

  const visibility = stream ? (previewRoom?.visibility ?? stream.visibility) : "public";
  const requiresInvite = visibility === "invite-only";
  const effectiveBroadcastState = endedLocked ? "ended" : stream?.broadcastState ?? "backstage";
  const isEnded = endedLocked;
  // Treat any non-ended hydrated room as live, and for unhydrated
  // viewers fall back to the promoted post metadata: both "broadcast"
  // and "backstage" should surface the Join CTA — the only terminal
  // state is "ended".
  const isLive =
    !isEnded &&
    (room
      ? room.state !== "ended"
      : effectiveBroadcastState === "broadcast" || effectiveBroadcastState === "backstage");
  const normalizedUsername = user?.username?.toLowerCase();
  const isParticipant = Boolean(previewRoom?.participants.some((participant) => participant.userId === user?.id));
  const isInvited = Boolean(
    requiresInvite &&
      normalizedUsername &&
      previewRoom?.invites.some(
        (invite) =>
          invite.handle?.toLowerCase() === normalizedUsername &&
          !invite.revokedAt,
      ),
  );
  const canJoin = !requiresInvite || isParticipant || isInvited;
  const summaryId = stream?.summaryId ?? room?.summary?.summaryId ?? null;
  const hasRecording = Boolean(
    resolvedRecordingId ??
      stream?.recordingId ??
      room?.recording?.recordingId ??
      knownRoomSnapshot?.recording?.recordingId,
  );
  const title = stream?.title || post.content || "Live room";
  const description = (previewRoom?.description ?? stream?.description ?? "").slice(0, MAX_STREAM_DESCRIPTION);

  // Drawing the post connects nothing. The live box, which does, takes the
  // card's place once this person presses Watch, or while they are on stage
  // or have the room in the floating window. `activeRoom` is this device's own
  // joining: room.participants can drop a peer while the mesh reconciles.
  const roomId = stream?.roomId;
  const watching = useWatchedLiveRoom() === roomId && Boolean(roomId);
  const docked = useSyncExternalStore(subscribeFloatingLiveDock, getFloatingLiveDock, () => null)?.roomId === roomId;
  const onStage = Boolean(roomId) && activeRoom?.id === roomId;
  const showLivePostBox = Boolean(isLive && previewRoom && canJoin && (watching || onStage || docked));

  // A watcher's floating window is docked back into this post and keeps playing.
  useEffect(() => {
    if (roomId && docked && !onStage && !isEnded) watchLiveRoom(roomId);
  }, [roomId, docked, onStage, isEnded]);

  // Scrolled away, page changed or stream over: let the connection go.
  useEffect(() => {
    if (!roomId) return;
    if (isEnded) stopWatchingLiveRoom(roomId);
    return () => stopWatchingLiveRoom(roomId);
  }, [roomId, isEnded]);

  // Listen for background recording finalized event to re-check for recording
  const retryLoadRecording = useCallback(async () => {
    if (!stream?.roomId) return;

    let recordingId =
      resolvedRecordingId ?? stream?.recordingId ?? room?.recording?.recordingId ?? null;

    if (!recordingId) {
      const localPosts = await getAll<Post>("posts");
      const matched = localPosts.find(
        (entry) =>
          entry.stream?.roomId === stream.roomId &&
          entry.stream?.recordingId &&
          entry.stream.broadcastState === "ended",
      );
      recordingId = matched?.stream?.recordingId ?? null;
    }

    if (!recordingId) return;

    setResolvedRecordingId(recordingId);
    const blob = await getRecordingBlob(recordingId);
    if (!blob) return;
    applyRecordingBlob(blob);
  }, [applyRecordingBlob, resolvedRecordingId, room?.recording?.recordingId, stream?.recordingId, stream?.roomId]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleFinalized = (e: Event) => {
      const detail = (
        e as CustomEvent<{ roomId?: string; recording?: { blob?: Blob } }>
      ).detail;
      if (detail?.roomId && stream?.roomId && detail.roomId === stream.roomId) {
        setRecordingProcessing(true);
        if (detail.recording?.blob?.size) {
          applyRecordingBlob(detail.recording.blob);
        }
        void retryLoadRecording();
      }
    };

    const handlePostsUpdated = () => {
      // Small delay to let IndexedDB writes settle
      setTimeout(() => {
        void retryLoadRecording();
      }, 500);
    };

    window.addEventListener("stream-recording-finalized", handleFinalized);
    window.addEventListener("p2p-posts-updated", handlePostsUpdated);
    return () => {
      window.removeEventListener("stream-recording-finalized", handleFinalized);
      window.removeEventListener("p2p-posts-updated", handlePostsUpdated);
    };
  }, [applyRecordingBlob, retryLoadRecording, stream?.roomId]);

  // Detect when stream just ended without recording — may be processing in background
  useEffect(() => {
    if (!isEnded || hasRecording || recordingUrl) {
      setRecordingProcessing(false);
      return;
    }

    // Only show "Processing recording" when the ROOM itself is observed
    // to be ended AND a recording was actually started. Without the
    // room-ended gate, stale local post metadata could mislead viewers
    // into seeing the processing pulse while the host is still live.
    const roomActuallyEnded = Boolean(
      room?.state === "ended" ||
        room?.broadcast?.state === "ended" ||
        knownRoomSnapshot?.state === "ended" ||
        knownRoomSnapshot?.broadcast?.state === "ended" ||
        knownRoomSnapshot?.endedAt,
    );
    const recordingWasStarted = Boolean(
      room?.recording?.recordingId ||
        knownRoomSnapshot?.recording?.recordingId ||
        (room?.recording?.status && room.recording.status !== "off") ||
        (knownRoomSnapshot?.recording?.status &&
          knownRoomSnapshot.recording.status !== "off"),
    );
    if (!roomActuallyEnded || !recordingWasStarted) {
      setRecordingProcessing(false);
      return;
    }

    const endedAtTs = stream?.endedAt ? new Date(stream.endedAt).getTime() : Date.now();
    const endedAgo = Date.now() - endedAtTs;
    if (endedAgo >= RECORDING_PROCESSING_WINDOW_MS) {
      setRecordingProcessing(false);
      return;
    }

    setRecordingProcessing(true);
    void retryLoadRecording();

    const poll = window.setInterval(() => {
      void retryLoadRecording();
    }, 2_000);

    const timeout = window.setTimeout(
      () => setRecordingProcessing(false),
      RECORDING_PROCESSING_WINDOW_MS - endedAgo,
    );

    return () => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    };
  }, [
    hasRecording,
    isEnded,
    recordingUrl,
    retryLoadRecording,
    stream?.endedAt,
    room?.state,
    room?.broadcast?.state,
    room?.recording?.recordingId,
    room?.recording?.status,
    knownRoomSnapshot?.state,
    knownRoomSnapshot?.broadcast?.state,
    knownRoomSnapshot?.endedAt,
    knownRoomSnapshot?.recording?.recordingId,
    knownRoomSnapshot?.recording?.status,
  ]);

  // Listen for content-transfer-progress events to show download progress
  useEffect(() => {
    if (typeof window === "undefined" || !isEnded || !recordingProcessing) return;

    const handleProgress = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      // Accept progress for any manifest related to this post's recordings
      // or for the recording blob itself
      setTransferProgress({
        fileName: detail.fileName ?? "Recording",
        percent: detail.percent ?? 0,
        receivedChunks: detail.receivedChunks ?? 0,
        totalChunks: detail.totalChunks ?? 0,
        complete: detail.complete ?? false,
      });
      if (detail.complete) {
        void retryLoadRecording();
      }
    };

    window.addEventListener("content-transfer-progress", handleProgress);
    return () => {
      window.removeEventListener("content-transfer-progress", handleProgress);
    };
  }, [isEnded, recordingProcessing, retryLoadRecording]);

  if (!stream) {
    return (
      <div className="space-y-3">
        <div className="whitespace-pre-wrap text-base leading-relaxed text-foreground/75">
          {post.content}
        </div>
      </div>
    );
  }

  const handleWatch = () => {
    if (!user) {
      toast.error("Sign in to watch live streams");
      return;
    }
    // A person is only ever in one call, and neither of these is left by accident.
    if (getMeetingCall()) {
      toast.error("You're in a meeting or game. Leave it first to watch this stream.");
      return;
    }
    const live = getLiveRoomBinding();
    if (live.audio && live.roomId !== stream.roomId) {
      toast.error("You're on stage in another stream. Leave it first to watch this one.");
      return;
    }
    const dock = getFloatingLiveDock();
    if (dock && dock.roomId !== stream.roomId) setFloatingLiveDock(null);
    if (!previewRoom) requestRoomFromPeers(stream.roomId);
    // Whoever just left the game may look on at once.
    if (previewRoom) clearLeaveLatch(callRoomOf(previewRoom));
    watchLiveRoom(stream.roomId);
  };

  const handleJoin = async () => {
    if (!user) {
      toast.error("Sign in to join live rooms");
      return;
    }
    if (isEnded) {
      toast.error("This stream has ended");
      return;
    }
    if (requiresInvite && !canJoin) {
      toast.error("This stream is invite-only");
      return;
    }

    try {
      // Ensure the room is in the mock service before opening pre-join.
      const knownRoom = getKnownRoom(stream.roomId);
      if (knownRoom) {
        const { injectRoom } = await import("@/lib/streaming/mockService");
        injectRoom(knownRoom as StreamRoom);
      }
    } catch (error) {
      console.error("[StreamPostCardContent] Failed to inject known room", error);
    }

    setPendingJoinRoomId(stream.roomId);
    setShowPreJoin(true);
  };

  const handlePreJoinComplete = async (selection: {
    audio: boolean;
    video: boolean;
    audioDeviceId?: string;
    videoDeviceId?: string;
  }) => {
    const roomId = pendingJoinRoomId;
    if (!roomId) {
      setShowPreJoin(false);
      return;
    }
    setShowPreJoin(false);
    setIsJoining(true);
    try {
      if (typeof window !== "undefined") {
        (window as Window & { __swarmPreJoin?: typeof selection & { roomId: string } }).__swarmPreJoin = {
          roomId,
          ...selection,
        };
        window.dispatchEvent(
          new CustomEvent("stream-prejoin-selection", {
            detail: { roomId, ...selection },
          }),
        );
      }
      await connect();
      chooseLiveMic(roomId, selection.audio);
      await joinRoom(roomId);
    } catch (error) {
      console.error("[StreamPostCardContent] Failed to join live room", error);
      toast.error(error instanceof Error ? error.message : "Failed to join live room");
    } finally {
      setIsJoining(false);
      setPendingJoinRoomId(null);
    }
  };

  const handlePreJoinCancel = () => {
    setShowPreJoin(false);
    setPendingJoinRoomId(null);
  };

  return (
    <div className="space-y-3">
      {!(showLivePostBox && previewRoom) && (
        <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.2em] text-foreground/60">
          <Badge variant={isLive ? "destructive" : "outline"}>{isLive ? "Live" : "Ended"}</Badge>
          <Badge variant="outline" className="capitalize">
            {visibility.replace("-", " ")}
          </Badge>
          {promotedLabel && <span>Promoted {promotedLabel}</span>}
          {endedLabel && <span>Ended {endedLabel}</span>}
        </div>
      )}

      {showLivePostBox && previewRoom ? (
        <LivePostBox
          room={previewRoom}
          title={title}
          description={description}
          visibility={visibility}
          onJoin={handleJoin}
          canJoin={canJoin}
          isJoining={isJoining}
          autoPop={onStage && !isGameStream(previewRoom)}
        />
      ) : (
      <div className="space-y-4 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] p-5 backdrop-blur">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-foreground/60">
              {isEnded && hasRecording ? "Recorded session" : isGameStream(previewRoom) ? "Roleplay game" : "Live room"}
            </p>
            <h3 className="break-words text-lg font-semibold text-foreground">{title}</h3>
            {description && (
              <p className="whitespace-pre-wrap break-words text-sm text-foreground/75">{description}</p>
            )}
            <div className="flex flex-wrap items-center gap-3 text-xs text-foreground/60">
              {!isEnded && previewRoom?.viewerCount !== undefined && <ViewerCount count={previewRoom.viewerCount} />}
              <span className="flex items-center gap-1">
                <Radio className="h-3.5 w-3.5" />
                {isLive ? "Broadcasting" : isEnded && hasRecording ? "Recording available" : "Off-air"}
              </span>
            </div>
          </div>
          {summaryId && (
            <div className="flex items-center gap-2 rounded-full border border-[hsla(326,71%,62%,0.3)] bg-[hsla(326,71%,62%,0.12)] px-3 py-1 text-xs font-medium text-foreground/70">
              <Clock className="h-3.5 w-3.5" /> Summary ready
            </div>
          )}
        </div>

        {requiresInvite && !canJoin && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            <Lock className="h-3.5 w-3.5" /> Invite required — request access from the host.
          </div>
        )}

        {isEnded ? (
          <div className="space-y-3">
            {recordingUrl ? (
              /* Show actual video player when we have the recording blob */
              <div className="overflow-hidden rounded-lg bg-black">
                <video
                  ref={videoRef}
                  src={recordingUrl}
                  controls
                  playsInline
                  className="aspect-video w-full"
                  preload="metadata"
                />
              </div>
            ) : hasRecording ? (
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <p className="text-sm text-foreground/70">
                  Recording is loading…
                </p>
                <Button type="button" variant="secondary" disabled className="gap-2">
                  <PlayCircle className="h-4 w-4" />
                  Loading replay…
                </Button>
              </div>
            ) : recordingProcessing ? (
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <Badge
                    variant="secondary"
                    className="animate-pulse border-primary/30 bg-primary/10 text-primary"
                  >
                    Processing recording…
                  </Badge>
                </div>
                {transferProgress ? (
                  <div className="w-full max-w-xs space-y-1.5">
                    <div className="flex items-center justify-between text-[0.6rem] text-foreground/50">
                      <span className="truncate font-mono">{transferProgress.fileName}</span>
                      <span>{transferProgress.percent}%</span>
                    </div>
                    <Progress value={transferProgress.percent} className="h-1.5" />
                    <p className="text-[0.55rem] text-foreground/40">
                      {transferProgress.receivedChunks}/{transferProgress.totalChunks} chunks
                      {transferProgress.complete ? " — ready" : " — downloading"}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-foreground/50">
                    Recording is being saved in the background. Replay will appear here automatically.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-4 text-center">
                <p className="text-sm font-medium text-foreground/70">
                  {isGameStream(previewRoom) ? "The stream has ended" : "Meeting has ended"}
                </p>
                <p className="text-xs text-foreground/50">
                  No recording was saved for this session.
                </p>
              </div>
            )}
            {summaryId && (
              <p className="text-xs text-foreground/60">Auto-summary ID: {summaryId}</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-foreground/70">
              {!canJoin
                ? "Waiting for an invitation before you can watch."
                : watching
                  ? "Looking for the streamer. The stream opens here once they are found."
                  : "Nothing connects until you press Watch."}
            </p>
            <Button
              type="button"
              onClick={watching ? () => stopWatchingLiveRoom(stream.roomId) : handleWatch}
              disabled={!canJoin}
              variant={watching ? "outline" : "default"}
              className="shrink-0 gap-2"
            >
              {watching ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
              {watching ? "Cancel" : "Watch the stream"}
            </Button>
          </div>
        )}
      </div>
      )}

      <PreJoinModal
        open={showPreJoin}
        roomTitle={title}
        onJoin={handlePreJoinComplete}
        onCancel={handlePreJoinCancel}
      />
    </div>
  );
}
