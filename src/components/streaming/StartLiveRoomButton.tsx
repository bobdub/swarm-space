import { useMemo, useState } from "react";
import type { ComponentProps } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { MAX_STREAM_DESCRIPTION } from "@/lib/streaming/liveRoom";
import { chooseLiveMic } from "@/lib/streaming/spectatedLiveRoomStore";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { useStreaming } from "@/hooks/useStreaming";
import type { StreamRoom, StreamVisibility } from "@/types/streaming";
import { PreJoinModal } from "./PreJoinModal";

interface ProjectOption {
  id: string;
  name: string;
}

interface StartLiveRoomButtonProps {
  label?: string;
  className?: string;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
  projectId?: string | null;
  projectName?: string;
  projectOptions?: ProjectOption[];
  initialProjectId?: string | null;
  defaultVisibility?: StreamVisibility;
  defaultTitle?: string;
  disabled?: boolean;
  onRoomCreated?: (room: StreamRoom) => void;
}

type TargetSelection = "profile" | `project:${string}`;

const VISIBILITY_OPTIONS: { value: StreamVisibility; label: string }[] = [
  { value: "public", label: "Public" },
  { value: "followers", label: "Followers" },
  { value: "invite-only", label: "Invite Only" },
];

export function StartLiveRoomButton({
  label = "Start live room",
  className,
  variant = "secondary",
  size = "sm",
  projectId,
  projectName,
  projectOptions,
  initialProjectId,
  defaultVisibility = "public",
  defaultTitle = "",
  disabled,
  onRoomCreated,
}: StartLiveRoomButtonProps) {
  const {
    isStreamingEnabled,
    status,
    startRoom,
    connect,
    promoteRoomToPost,
    setRoomBroadcastState,
  } = useStreaming();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState("");
  const [allowGuests, setAllowGuests] = useState(true);
  const [guestScreens, setGuestScreens] = useState(false);
  const [visibility, setVisibility] = useState<StreamVisibility>(defaultVisibility);
  const [showPreJoin, setShowPreJoin] = useState(false);
  const [pendingRoomConfig, setPendingRoomConfig] = useState<{
    context: "profile" | "project";
    projectId?: string;
    title: string;
    description?: string;
    allowGuests: boolean;
    guestScreens: boolean;
    visibility: StreamVisibility;
  } | null>(null);

  const mergedProjectOptions = useMemo(() => {
    const options = [...(projectOptions ?? [])];
    if (projectId && !options.some((option) => option.id === projectId)) {
      options.push({ id: projectId, name: projectName ?? "Project" });
    }
    return options;
  }, [projectId, projectName, projectOptions]);

  const initialTarget = useMemo<TargetSelection>(() => {
    if (projectId) return `project:${projectId}`;
    if (initialProjectId) return `project:${initialProjectId}`;
    return "profile";
  }, [projectId, initialProjectId]);

  const [target, setTarget] = useState<TargetSelection>(initialTarget);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = () => {
    if (!isStreamingEnabled) {
      toast.error("Streaming is disabled in this environment");
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toast.error("Please enter a stream name");
      return;
    }

    const contextValue = target.startsWith("project:")
      ? ((): { context: "project"; projectId: string } | null => {
          const targetProjectId = target.slice("project:".length);
          if (!targetProjectId) return null;
          return { context: "project", projectId: targetProjectId };
        })()
      : { context: "profile" as const };

    if (!contextValue) {
      toast.error("Please choose a project for this room");
      return;
    }

    // Show PreJoinModal instead of immediately creating room
    setPendingRoomConfig({
      ...contextValue,
      title: trimmedTitle,
      description: description.trim() || undefined,
      allowGuests,
      guestScreens: allowGuests && guestScreens,
      visibility,
    });
    setOpen(false);
    setShowPreJoin(true);
  };

  const handlePreJoinComplete = async (selection: { audio: boolean }) => {
    if (!pendingRoomConfig) return;
    setIsSubmitting(true);
    let createdRoom: StreamRoom | null = null;
    try {
      await connect();
      const room = await startRoom({
        context: pendingRoomConfig.context,
        ...(pendingRoomConfig.projectId ? { projectId: pendingRoomConfig.projectId } : {}),
        title: pendingRoomConfig.title,
        description: pendingRoomConfig.description,
        allowGuests: pendingRoomConfig.allowGuests,
        guestScreens: pendingRoomConfig.guestScreens,
        visibility: pendingRoomConfig.visibility,
      });
      createdRoom = room;
      chooseLiveMic(room.id, selection.audio);

      // Auto-publish public rooms to the feed so others can discover and
      // join from Explore. Private/invite-only rooms stay unlisted.
      if (room.visibility === "public") {
        try {
          await promoteRoomToPost(room.id);
          toast.success(`"${room.title}" posted to feed — open Explore to see it`);
        } catch (promoteError) {
          console.error("[StartLiveRoomButton] Failed to promote room", promoteError);
          // Half-live state: room exists but is unreachable from the
          // feed. Park it backstage and offer a clear recovery action so
          // the host is never silently "live with nobody able to join".
          try { await setRoomBroadcastState(room.id, 'backstage'); } catch { /* ignore */ }
          toast.error(
            promoteError instanceof Error
              ? `Couldn't publish to feed: ${promoteError.message}. Room parked backstage.`
              : "Couldn't publish to feed. Room parked backstage.",
            {
              action: {
                label: "Retry post",
                onClick: () => {
                  void promoteRoomToPost(room.id)
                    .then(() => toast.success(`"${room.title}" posted to feed`))
                    .catch((err) =>
                      toast.error(err instanceof Error ? err.message : "Retry failed"),
                    );
                },
              },
              duration: 12_000,
            },
          );
        }
      } else {
        toast.success(`Live room "${room.title}" created (unlisted — share the invite to bring people in)`);
      }

      onRoomCreated?.(room);
      setShowPreJoin(false);
      setPendingRoomConfig(null);
    } catch (error) {
      console.error("[StartLiveRoomButton] Failed to start room", error);
      toast.error(error instanceof Error ? error.message : "Failed to start live room");
      void createdRoom; // satisfy linter even if start succeeded then onRoomCreated threw
    } finally {
      setIsSubmitting(false);
    }
  };

  const streamingUnavailable = !isStreamingEnabled || disabled;
  const showProjectSelector = mergedProjectOptions.length > 0;
  const currentStatusLabel =
    status === "connecting" ? "Connecting…"
      : status === "error" ? "Connection error"
        : status === "connected" ? "Connected" : "Idle";

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!streamingUnavailable) {
            setOpen(nextOpen);
            if (nextOpen) {
              setTitle(defaultTitle);
              setDescription("");
              setAllowGuests(true);
              setGuestScreens(false);
              setVisibility(defaultVisibility);
              setTarget(initialTarget);
            }
          }
        }}
      >
        <DialogTrigger asChild>
          <Button type="button" variant={variant} size={size} className={className} disabled={streamingUnavailable || status === "connecting"}>
            {status === "connecting" ? "Starting…" : label}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-md">
          <div role="form" aria-label="Start a live room" className="space-y-6">
            <DialogHeader>
              <DialogTitle>Start a live room</DialogTitle>
              <DialogDescription>Launch a live audio/video room and invite peers in real time.</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label htmlFor="streaming-title">Stream name</Label>
              <Input
                id="streaming-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Team sync"
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="streaming-description">Description (optional)</Label>
              <Textarea
                id="streaming-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={MAX_STREAM_DESCRIPTION}
                rows={2}
                placeholder="What are you streaming?"
              />
            </div>

            {showProjectSelector ? (
              <div className="space-y-2">
                <Label htmlFor="streaming-context">Where should this room appear?</Label>
                <Select value={target} onValueChange={(next) => setTarget(next as TargetSelection)}>
                  <SelectTrigger id="streaming-context"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="profile">My profile</SelectItem>
                    {mergedProjectOptions.map((option) => (
                      <SelectItem key={option.id} value={`project:${option.id}`}>{option.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="streaming-visibility">Visibility</Label>
              <Select value={visibility} onValueChange={(next) => setVisibility(next as StreamVisibility)}>
                <SelectTrigger id="streaming-visibility"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {VISIBILITY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="streaming-guests">Allow guests</Label>
                <p className="text-xs text-foreground/60">
                  Viewers can press Join the Fun to come on stage with their mic and camera.
                </p>
              </div>
              <Switch id="streaming-guests" checked={allowGuests} onCheckedChange={setAllowGuests} />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="streaming-guest-screens">Guests may share their screen</Label>
                <p className="text-xs text-foreground/60">
                  Off, only you can share a screen in this room.
                </p>
              </div>
              <Switch id="streaming-guest-screens" checked={allowGuests && guestScreens} disabled={!allowGuests} onCheckedChange={setGuestScreens} />
            </div>

            <p className="text-xs text-foreground/60">Status: {currentStatusLabel}</p>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
              <Button type="button" onClick={handleSubmit} disabled={isSubmitting}>{isSubmitting ? "Creating…" : "Create room"}</Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <PreJoinModal
        open={showPreJoin}
        roomTitle={pendingRoomConfig?.title ?? "Live Room"}
        onJoin={(selection) => void handlePreJoinComplete(selection)}
        onCancel={() => { setShowPreJoin(false); setPendingRoomConfig(null); }}
      />
    </>
  );
}
