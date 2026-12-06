import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FileUpload, type MediaCoinEncryptor, type RoutedAttachment } from "@/components/FileUpload";
import { AccountSetupModal } from "@/components/AccountSetupModal";
import { PostCard } from "@/components/PostCard";
import { FolderOpen, X, Lock, Coins } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useP2PContext } from "@/contexts/P2PContext";
import { getAll, put } from "@/lib/store";
import { getUserProjects, addPostToProject, getProject } from "@/lib/projects";
import { awardPostCredits } from "@/lib/credits";
import { evaluateAchievementEvent } from "@/lib/achievements";
import { listUserAchievementProgress } from "@/lib/achievementsStore";
import type { PostBadgeSnapshot } from "@/types";
import type { Post, Project } from "@/types";
import { toast } from "sonner";
import { selfLearnStamp } from "@/lib/brain/agent/learnConsent";
import { StartLiveRoomButton } from "@/components/streaming/StartLiveRoomButton";
import { signPost } from "@/lib/p2p/replication";
import { applyBlogIdentity } from "@/lib/blogging/awareness";
import { MentionPopover } from "@/components/MentionPopover";
import { containsEntityMention, bindMentions, insertMention, mentionNotificationRecipients, rebaseMentions, trimMentionBindings } from "@/lib/mentions";
import type { MentionBinding } from "@/types";
import { createNotification } from "@/lib/notifications";
import { canUseMemberFeatures, isGuestUser } from '@/lib/preview/guestAccess';
import {
  MEDIA_COIN_PASS_MAX_BYTES,
  POST_UPLOAD_MAX_FILES,
  POST_UPLOAD_TOTAL_LIMIT_BYTES,
  TORRENT_DISTRIBUTION_MAX_BYTES,
  formatUploadLimit,
} from "@/lib/media/meshUploadLimits";
import type { MediaCoinPostRef } from "@/types";

interface PostComposerProps {
  onCancel?: () => void;
  onPostCreated?: (post: Post) => void;
  defaultProjectId?: string | null;
  /** When posting onto a wall in the Brain, links the post to that placement. */
  wallPlacementId?: string;
  showHeader?: boolean;
  showPostHistory?: boolean;
  className?: string;
  autoFocus?: boolean;
  onSetupDismiss?: () => void;
}

export const PostComposer = ({
  onCancel,
  onPostCreated,
  defaultProjectId,
  wallPlacementId,
  showHeader = false,
  showPostHistory = false,
  className,
  autoFocus = false,
  onSetupDismiss,
}: PostComposerProps) => {
  const { user } = useAuth();
  const { broadcastPost, announceContent } = useP2PContext();
  const [content, setContent] = useState("");
  const [mentions, setMentions] = useState<MentionBinding[]>([]);
  const [loading, setLoading] = useState(false);
  const [showFileUpload, setShowFileUpload] = useState(false);
  const [attachments, setAttachments] = useState<RoutedAttachment[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(defaultProjectId ?? "");
  const [userProjects, setUserProjects] = useState<Project[]>([]);
  const [userPosts, setUserPosts] = useState<Post[]>([]);
  const [showAccountSetup, setShowAccountSetup] = useState(false);
  const [isNSFW, setIsNSFW] = useState(false);
  const [isEncrypting, setIsEncrypting] = useState(false);
  const [isWalled, setIsWalled] = useState(false);
  const [wallUnlockPrice, setWallUnlockPrice] = useState("");
  const [wallPaymentAssets, setWallPaymentAssets] = useState<import("@/lib/blockchain/walledPost").PaymentAsset[]>([]);
  const [wallSelectedAssetId, setWallSelectedAssetId] = useState("SWARM");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const streamingProjectOptions = useMemo(
    () => userProjects.map((project) => ({ id: project.id, name: project.name })),
    [userProjects],
  );

  const selectedStreamingProjectId = useMemo(() => {
    if (!selectedProjectId || selectedProjectId === "none") {
      return null;
    }
    return selectedProjectId;
  }, [selectedProjectId]);

  const shouldShowCancel = Boolean(onCancel);

  const loadUserProjects = useCallback(async () => {
    const projects = await getUserProjects();
    setUserProjects(projects);
  }, []);

  const loadUserPosts = useCallback(async () => {
    if (!user || !showPostHistory) return;
    const allPosts = await getAll<Post>("posts");
    const posts = allPosts
      .filter((post) => post.author === user.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    setUserPosts(posts);
  }, [showPostHistory, user]);

  useEffect(() => {
    if (!canUseMemberFeatures(user)) {
      setShowAccountSetup(true);
      setUserPosts([]);
      return;
    }

    setShowAccountSetup(false);
    void loadUserProjects();
    void loadUserPosts();
  }, [loadUserPosts, loadUserProjects, user]);

  useEffect(() => {
    const handlePostSync = () => {
      void loadUserPosts();
    };

    window.addEventListener("p2p-posts-updated", handlePostSync);
    return () => window.removeEventListener("p2p-posts-updated", handlePostSync);
  }, [loadUserPosts]);

  useEffect(() => {
    if (!defaultProjectId) return;
    setSelectedProjectId(defaultProjectId);
  }, [defaultProjectId]);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  // Load payment assets when walled toggle is enabled
  useEffect(() => {
    if (!isWalled || !user) return;
    let cancelled = false;
    import("@/lib/blockchain/walledPost").then(({ getUserPaymentAssets }) => {
      getUserPaymentAssets(user.id).then((assets) => {
        if (!cancelled) {
          setWallPaymentAssets(assets);
        }
      });
    });
    return () => { cancelled = true; };
  }, [isWalled, user]);

  const handleAccountSetupComplete = () => {
    setShowAccountSetup(false);
    setTimeout(() => {
      void loadUserProjects();
      void loadUserPosts();
    }, 100);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!user || !canUseMemberFeatures(user)) {
      setShowAccountSetup(true);
      toast.error("Please complete account setup first");
      return;
    }

    if (!content.trim()) {
      toast.error("Please enter some content");
      return;
    }

    const totalMediaBytes = attachments.reduce((sum, a) => sum + a.size, 0);
    if (attachments.length > POST_UPLOAD_MAX_FILES) {
      toast.error(`A post holds at most ${POST_UPLOAD_MAX_FILES} uploads`);
      return;
    }
    if (totalMediaBytes > POST_UPLOAD_TOTAL_LIMIT_BYTES) {
      toast.error(`A post holds at most ${formatUploadLimit(POST_UPLOAD_TOTAL_LIMIT_BYTES)} of uploads`);
      return;
    }

    // Every attachment was encrypted for its path while it uploaded:
    // torrent files into the torrent store, Media Coin files straight into
    // the Media Coin content store. The two never share a copy, and nothing
    // unencrypted is posted.
    const torrentAttachments = attachments.filter((a): a is Extract<RoutedAttachment, { route: "torrent" }> => a.route === "torrent");
    const courierAttachments = attachments.filter((a): a is Extract<RoutedAttachment, { route: "media-coin" }> => a.route === "media-coin");
    if (torrentAttachments.some((a) => !a.manifest.chunks?.length || !(a.manifest.fileKey || a.manifest.fileKeyRaw))) {
      toast.error("An attachment is not encrypted yet, so the post was not published");
      return;
    }

    // A post in a private project stays inside it: only members receive it,
    // it never enters coins or the chain, and it cannot be shared.
    const targetProjectId = selectedProjectId && selectedProjectId !== "none" ? selectedProjectId : null;
    // Read the project fresh: the picker's list may not have loaded yet.
    const targetProject = targetProjectId ? await getProject(targetProjectId) : null;
    const privateProjectId = targetProject?.settings?.visibility === "private" ? targetProject.id : null;
    if (privateProjectId && (courierAttachments.length > 0 || isWalled)) {
      toast.error(courierAttachments.length > 0
        ? "Large files travel as Media Coins across the whole network, so they can't go in a private project. Keep attachments under 50 MB."
        : "Walled posts can't go in a private project.");
      return;
    }

    setLoading(true);
    let courier: import("@/lib/blockchain/mediaCoinRuntime").PreparedCourierPost | null = null;
    let postSaved = false;
    try {
      const postId = `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const manifestIds = torrentAttachments.map((a) => a.manifest.fileId);
      let mediaCoins: MediaCoinPostRef[] | undefined;
      if (courierAttachments.length > 0) {
        // Refuses any Media Coin attachment that is not held whole and encrypted.
        const { prepareCourierFiles } = await import("@/lib/blockchain/mediaCoinRuntime");
        courier = await prepareCourierFiles(courierAttachments.map((a) => a.ref), { postId, creatorId: user.id });
        mediaCoins = courier.refs;
      }
      const first = attachments[0];
      const firstMime = !first ? "" : first.route === "torrent" ? first.manifest.mime : first.ref.mime;
      const postType = attachments.length > 0
        ? (firstMime.startsWith("image/")
          ? "image"
          : firstMime.startsWith("video/")
            ? "video"
            : "file")
        : "text";

      const projectIdForPost = selectedProjectId && selectedProjectId !== "none"
        ? selectedProjectId
        : null;

      let badgeSnapshots: PostBadgeSnapshot[] | undefined;
      try {
        const progressRecords = await listUserAchievementProgress(user.id);
        const unlocked = progressRecords
          .filter((record) => record.unlocked)
          .map<PostBadgeSnapshot>((record) => ({
            id: record.achievementId,
            unlockedAt: record.unlockedAt ?? record.lastUpdated ?? null,
          }))
          .sort((a, b) => {
            const aTime = a.unlockedAt ? new Date(a.unlockedAt).getTime() : 0;
            const bTime = b.unlockedAt ? new Date(b.unlockedAt).getTime() : 0;
            return bTime - aTime;
          })
          // Carry every unlock (not just the newest few) so peers see the
          // author's full set on their profile.
          .slice(0, 64);

        if (unlocked.length > 0) {
          badgeSnapshots = unlocked;
        }
      } catch (error) {
        console.warn("[PostComposer] Failed to snapshot badges for post", error);
      }

      // Read deterministic peer ID for cross-network identity
      let authorPeerId: string | undefined;
      try {
        const raw = localStorage.getItem("connection-state");
        if (raw) {
          const cs = JSON.parse(raw);
          if (cs.peerId) authorPeerId = cs.peerId;
        }
      } catch { /* non-critical */ }

      const post: Post = {
        id: postId,
        author: user.id,
        authorName: user.displayName || user.username,
        authorAvatarRef: user.profile?.avatarRef,
        authorBannerRef: user.profile?.bannerRef,
        authorPeerId,
        authorBadgeSnapshots: badgeSnapshots,
        projectId: projectIdForPost,
        ...(wallPlacementId ? { wallPlacementId } : {}),
        type: postType,
        content: content.trim(),
        mentions: await bindMentions(content.trim(), trimMentionBindings(content, mentions)),
        manifestIds,
        ...(mediaCoins?.length ? { mediaCoins } : {}),
        createdAt: new Date().toISOString(),
        nsfw: isNSFW,
        likes: 0,
        comments: [],
        _origin: 'local',
        // Infinity doesn't learn from private-project posts.
        ...(privateProjectId ? {} : selfLearnStamp()),
      };

      let signedPost = await signPost(applyBlogIdentity(post));
      if (privateProjectId) signedPost = { ...signedPost, _privateProject: privateProjectId };
      // Posts made inside a private cell are scoped to it, so the main mesh
      // never loads, advertises or serves them later.
      const { privateCellScope } = await import('@/lib/p2p/userCell');
      const cellScope = privateCellScope();
      if (cellScope) signedPost = { ...signedPost, _cellScope: cellScope };

      await put("posts", signedPost);
      postSaved = true;
      if (courier) await courier.commit();
      void import("@/lib/blockchain/contentPayload").then((m) => m.packLocalContent(user.id));

      // Handle walled post locking — MUST happen before broadcast so peers
      // receive the post with `walled: true` already set.
      if (isWalled && wallUnlockPrice && Number(wallUnlockPrice) > 0) {
        try {
          const { lockPost: lockWalledPost } = await import("@/lib/blockchain/walledPost");
          const { getUserProfileTokenHoldings } = await import("@/lib/blockchain/profileTokenBalance");
          const holdings = await getUserProfileTokenHoldings(user.id);
          const creatorToken = holdings[0];
          if (creatorToken) {
            // Find selected payment asset
            const selectedPaymentAsset = wallPaymentAssets.find((a) => a.id === wallSelectedAssetId)
              ?? wallPaymentAssets[0];
            await lockWalledPost(
              user.id,
              signedPost.id,
              creatorToken.tokenId,
              creatorToken.ticker,
              Number(wallUnlockPrice),
              selectedPaymentAsset,
            );
            const dynamicCost = selectedPaymentAsset
              ? 5 * selectedPaymentAsset.ratioToSwarm
              : 5;
            toast.success(
              `Post locked! Fee: ${dynamicCost} ${selectedPaymentAsset?.ticker ?? "SWARM"}. ` +
              `Unlock cost: ${wallUnlockPrice} $${creatorToken.ticker}`,
            );

            // Re-read the post from DB so broadcast carries the walled fields
            const { get: getRecord } = await import("@/lib/store");
            const freshPost = await getRecord<Post>("posts", signedPost.id);
            if (freshPost) {
              signedPost = freshPost;
            }
          } else {
            toast.error("No Creator Token found. Deploy a token first to lock posts.");
          }
        } catch (error) {
          console.error("[PostComposer] Failed to lock post:", error);
          toast.error(error instanceof Error ? error.message : "Failed to lock post");
        }
      }

      // Record post to blockchain (NFT wrapping)
      try {
        // The chain is public: private-project posts are never recorded on it.
        if (!privateProjectId) {
          const { recordPostToBlockchain } = await import("@/lib/blockchain/blockchainRecorder");
          await recordPostToBlockchain(signedPost.id, user.id, content, manifestIds);
        }
      } catch (error) {
        console.error("[PostComposer] Failed to record post to blockchain:", error);
      }

      // Also record to Builder Mode standalone chain if active
      try {
        const { getStandaloneBuilderMode } = await import("@/lib/p2p/builderMode.standalone-archived");
        const builder = getStandaloneBuilderMode();
        if (!privateProjectId && builder.getPhase() === 'online' && builder.getToggles().blockchainSync) {
          builder.addTransaction("nft_mint", "swarm-network", {
            postId: signedPost.id,
            contentPreview: content.slice(0, 100),
            type: "content_nft",
            timestamp: new Date().toISOString(),
          });
          console.log("[PostComposer] Post wrapped as NFT on Builder Mode chain");
        }
      } catch {
        // Builder mode not initialized — non-critical
      }

      if (privateProjectId) {
        // Mark its files so they are only served to the project's members.
        const { markPrivateProjectManifests } = await import("@/lib/p2p/privateProjectContent");
        await markPrivateProjectManifests(manifestIds, privateProjectId);
      } else {
        announceContent(signedPost.id);
        broadcastPost(signedPost);
      }

      // Broadcast through standalone P2P (Test Mode + SwarmMesh)
      try {
        const { getTestMode } = await import('@/lib/p2p/testMode.standalone');
        const tm = getTestMode();
        if (tm.getPhase() === 'online') {
          tm.broadcastNewPost(signedPost as unknown as Record<string, unknown>);
        }
      } catch { /* non-critical */ }
      try {
        const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
        const { cellAllowsMeshBroadcast } = await import('@/lib/p2p/userCell');
        const sm = getSwarmMeshStandalone();
        // Inside a private cell the post stays in the cell (sync boundary).
        if (sm.getPhase() === 'online' && cellAllowsMeshBroadcast()) {
          sm.broadcastNewPost(signedPost as unknown as Record<string, unknown>);
        }
      } catch { /* non-critical */ }
      try {
        const { getStandaloneBuilderMode } = await import('@/lib/p2p/builderMode.standalone-archived');
        const bm = getStandaloneBuilderMode();
        if (bm.getPhase() === 'online') {
          bm.broadcastNewPost(signedPost as unknown as Record<string, unknown>);
        }
      } catch { /* non-critical */ }

      // Trigger entity voice evaluation for the new post
      try {
        const forceEntity = containsEntityMention(content);
        if (!privateProjectId) window.dispatchEvent(new CustomEvent('p2p-entity-voice-evaluate', { 
          detail: { ...signedPost, _forceEntityReply: forceEntity }
        }));
      } catch { /* non-critical */ }

      // Generate mention notifications
      try {
        for (const recipient of mentionNotificationRecipients(signedPost.mentions ?? [], user.id)) {
          const resolved = { userId: recipient };
          await createNotification({
            userId: resolved.userId,
            type: 'mention',
            triggeredBy: user.id,
            triggeredByName: user.displayName || user.username,
            postId: signedPost.id,
            content: `mentioned you in a post`,
          });
          // Relay mention-alert via swarm for offline peers (never for a
          // private-project post: members receive the post itself).
          if (!privateProjectId) try {
            const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
            const sm = getSwarmMeshStandalone();
            sm.broadcastMentionAlert({
              targetUserId: resolved.userId,
              postId: signedPost.id,
              triggeredBy: user.id,
              triggeredByName: user.displayName || user.username,
              content: `mentioned you in a post`,
            });
          } catch { /* swarm not available */ }
        }
      } catch { /* non-critical */ }

      if (!privateProjectId) {
        manifestIds.forEach((manifestId) => {
          announceContent(manifestId);
        });
      }

      if (projectIdForPost) {
        await addPostToProject(projectIdForPost, signedPost.id);
      }

      await awardPostCredits(signedPost.id, user.id);

      await evaluateAchievementEvent({
        type: "post:created",
        userId: user.id,
        post: signedPost,
      }).catch((error) => {
        console.warn("[PostComposer] Failed to evaluate achievements", error);
      });

      toast.success("Post created! +1 credit earned");

      setContent("");
      setMentions([]);
      setAttachments([]);
      setSelectedProjectId("");
      setIsNSFW(false);
      setIsWalled(false);
      setWallUnlockPrice("");
      setWallSelectedAssetId("SWARM");
      setShowFileUpload(false);

      void loadUserPosts();
      onPostCreated?.(signedPost);
    } catch (error) {
      if (courier && !postSaved) await courier.abort().catch(() => {});
      toast.error("Failed to create post");
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const handleAttachmentsReady = (ready: RoutedAttachment[]) => {
    setAttachments((prev) => [...prev, ...ready]);
  };

  // Removed before posting: drop its encrypted copy from whichever store
  // holds it. Neither was announced yet.
  const handleAttachmentRemoved = (removed: RoutedAttachment) => {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== removed.id));
    if (removed.route === "torrent") {
      void import("@/lib/fileEncryption").then((m) => m.deleteManifest(removed.manifest.fileId)).catch(() => {});
    } else {
      void import("@/lib/blockchain/mediaCoinRuntime").then((m) => m.discardCourierFile(removed.ref.merkleRoot)).catch(() => {});
    }
  };

  const encryptForMediaCoin = useCallback<MediaCoinEncryptor>(async (file, info) => {
    if (!user) throw new Error("Sign in to attach files");
    const { encryptCourierFile } = await import("@/lib/blockchain/mediaCoinRuntime");
    return encryptCourierFile(file, { creatorId: user.id, ...info });
  }, [user]);

  const wrapperClasses = useMemo(() => {
    return ["space-y-6", className].filter(Boolean).join(" ");
  }, [className]);

  if (isGuestUser(user)) return (
    <div className={wrapperClasses}>
      <Button type="button" onClick={() => { window.location.assign('/auth?signup=1&redirect=/create'); }}>Sign up to post</Button>
    </div>
  );

  return (
    <div className={wrapperClasses}>
      <AccountSetupModal
        open={showAccountSetup}
        onComplete={handleAccountSetupComplete}
        onDismiss={() => {
          setShowAccountSetup(false);
          onSetupDismiss?.();
        }}
      />

      {showHeader && (
        <h1 className="text-3xl font-bold">Create Post</h1>
      )}

      <div role="form">
        <Card className="space-y-6 border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.6)] p-6 backdrop-blur-xl">
          <div className="relative space-y-2">
            <Label htmlFor="content" className="text-sm font-semibold uppercase tracking-wider">
              What's on your mind?
            </Label>
            <Textarea
              ref={textareaRef}
              id="content"
              value={content}
              onChange={(event) => { setMentions((m) => rebaseMentions(content, event.target.value, m)); setContent(event.target.value); }}
              placeholder="Share your thoughts... Use @username to mention peers"
              className="min-h-[200px] border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,10%,0.6)]"
            />
            <MentionPopover
              textareaRef={textareaRef}
              value={content}
              onSelect={(_username, start, end, candidate, suffix) => {
                const next = insertMention(content, mentions, candidate, start, end, suffix);
                setContent(next.text);
                setMentions(next.mentions);
                setTimeout(() => {
                  textareaRef.current?.setSelectionRange(next.cursor, next.cursor);
                  textareaRef.current?.focus();
                }, 0);
              }}
            />
          </div>

          {userProjects.length > 0 && (
            <div className="space-y-2">
              <Label
                htmlFor="project"
                className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider"
              >
                <FolderOpen className="h-4 w-4" />
                Add to Project (Optional)
              </Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger className="border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,10%,0.6)]">
                  <SelectValue placeholder="Select a project..." />
                </SelectTrigger>
                <SelectContent className="border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.95)] backdrop-blur-xl">
                  <SelectItem value="none">None (Personal Feed)</SelectItem>
                  {userProjects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedProjectId && selectedProjectId !== "none" && (
                <p className="text-xs text-foreground/60">
                  This post will appear in the project feed and your personal feed.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-md border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,10%,0.6)] p-4">
            <div className="space-y-1">
              <Label className="text-sm font-semibold uppercase tracking-wider">Go live</Label>
              <p className="text-xs text-foreground/60">
                Start a live streaming room from your profile or one of your projects. Active rooms appear in
                the streaming tray for quick access.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-foreground/50">
                Choose a context when launching to share with the right collaborators.
              </p>
              <StartLiveRoomButton
                projectOptions={streamingProjectOptions}
                initialProjectId={selectedStreamingProjectId}
              />
            </div>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-md border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,10%,0.6)] px-4 py-3">
            <div>
              <Label htmlFor="nsfw" className="text-sm font-semibold uppercase tracking-wider">
                NSFW Content
              </Label>
              <p className="text-xs text-foreground/60">
                Mark as sensitive to hide behind a warning for other explorers.
              </p>
            </div>
            <Switch
              id="nsfw"
              checked={isNSFW}
              onCheckedChange={setIsNSFW}
              aria-label="Mark post as NSFW"
            />
          </div>

          <div className="rounded-md border border-[hsla(326,71%,62%,0.25)] bg-[hsla(245,70%,10%,0.6)] px-4 py-3 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="walled" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider">
                  <Lock className="h-4 w-4 text-[hsl(326,71%,62%)]" />
                  Lock Post
                </Label>
                <p className="text-xs text-foreground/60">
                  Place content behind an encrypted paywall.
                </p>
              </div>
              <Switch
                id="walled"
                checked={isWalled}
                onCheckedChange={setIsWalled}
                aria-label="Lock post behind paywall"
              />
            </div>

            {isWalled && (
              <div className="space-y-3">
                {/* Payment asset selector */}
                <div className="space-y-2 rounded-lg border border-[hsla(326,71%,62%,0.15)] bg-[hsla(245,70%,12%,0.5)] p-3">
                  <Label className="text-xs font-semibold uppercase tracking-wider text-foreground/70">
                    Pay Processing Fee With
                  </Label>
                  <Select value={wallSelectedAssetId} onValueChange={setWallSelectedAssetId}>
                    <SelectTrigger className="border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.6)]">
                      <SelectValue placeholder="Select payment asset" />
                    </SelectTrigger>
                    <SelectContent className="border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.95)] backdrop-blur-xl">
                      {wallPaymentAssets.map((asset) => (
                        <SelectItem key={asset.id} value={asset.id}>
                          ${asset.ticker} ({asset.ratioToSwarm}:1 ratio)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Dynamic fee display */}
                {(() => {
                  const selectedAsset = wallPaymentAssets.find((a) => a.id === wallSelectedAssetId);
                  const dynamicFee = selectedAsset ? 5 * selectedAsset.ratioToSwarm : 5;
                  const isSwarm = !selectedAsset || selectedAsset.type === "swarm";
                  return (
                    <div className="flex items-center gap-2 rounded-lg border border-[hsla(326,71%,62%,0.2)] bg-[hsla(326,71%,62%,0.08)] px-3 py-2">
                      <Coins className="h-4 w-4 flex-shrink-0 text-[hsl(326,71%,62%)]" />
                      <div className="text-[0.7rem] font-medium text-[hsl(326,71%,72%)]">
                        <span>Processing fee: </span>
                        <span className="font-bold">{dynamicFee} {selectedAsset?.ticker ?? "SWARM"}</span>
                        {!isSwarm && (
                          <span className="text-foreground/50"> (= 5 SWARM at {selectedAsset!.ratioToSwarm}:1)</span>
                        )}
                        <span className="block text-[0.6rem] text-foreground/45 mt-0.5">
                          1 coin wraps content • 4 return to pool
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Unlock price input */}
                <div className="space-y-2 rounded-lg border border-[hsla(174,59%,56%,0.15)] bg-[hsla(245,70%,12%,0.5)] p-3">
                  <Label htmlFor="wallPrice" className="text-xs font-semibold uppercase tracking-wider text-foreground/70">
                    Unlock Price (in your Creator Token)
                  </Label>
                  <Input
                    id="wallPrice"
                    type="number"
                    min={1}
                    step={1}
                    value={wallUnlockPrice}
                    onChange={(e) => setWallUnlockPrice(e.target.value)}
                    placeholder="e.g. 20"
                    className="h-9 border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.6)]"
                  />
                  <p className="text-[0.65rem] text-foreground/50">
                    This is the token amount viewers must pay to unlock your content.
                  </p>
                </div>
              </div>
            )}
          </div>

          {attachments.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="post-distribution">
              {(() => {
                const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
                const torrent = attachments.filter((a) => a.route === "torrent").reduce((sum, a) => sum + a.size, 0);
                const coin = attachments.filter((a) => a.route === "media-coin").reduce((sum, a) => sum + a.size, 0);
                return [
                  torrent > 0 ? `${mb(torrent)} by torrent` : null,
                  coin > 0 ? `${mb(coin)} by Media Coin` : null,
                ].filter(Boolean).join(" · ") + " · encrypted";
              })()}
            </p>
          )}

          {showFileUpload ? (
            <FileUpload
              encryptForMediaCoin={encryptForMediaCoin}
              onAttachmentsReady={handleAttachmentsReady}
              onAttachmentRemoved={handleAttachmentRemoved}
              onEncryptingChange={setIsEncrypting}
              maxFiles={POST_UPLOAD_MAX_FILES}
              maxFileSize={MEDIA_COIN_PASS_MAX_BYTES}
              maxTotalSize={POST_UPLOAD_TOTAL_LIMIT_BYTES}
              hint={`Each file is encrypted as it uploads. Up to ${formatUploadLimit(TORRENT_DISTRIBUTION_MAX_BYTES)} per post travels by torrent; the rest goes by Media Coin.`}
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowFileUpload(true)}
              className="border-[hsla(174,59%,56%,0.2)]"
            >
              Attach Files
            </Button>
          )}

          <div className="flex justify-end gap-3">
            {shouldShowCancel && (
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                disabled={loading}
              >
                Cancel
              </Button>
            )}
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={loading || !content.trim() || isEncrypting}
              className="gap-2 bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)] hover:opacity-90"
            >
              {loading ? "Publishing..." : isEncrypting ? "Encrypting…" : "Publish"}
            </Button>
          </div>
        </Card>
      </div>

      {showPostHistory && userPosts.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-xl font-display uppercase tracking-[0.2em] text-foreground">
            Your Posts
          </h2>
          {userPosts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      )}
    </div>
  );
};
