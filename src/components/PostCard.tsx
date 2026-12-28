import { Share2, MoreHorizontal, Loader2, Coins, Pencil, Trash2, Ban, Eye, EyeOff, Lock, Unlock, CloudOff, Upload, WifiOff, Download, Star, Unplug } from "lucide-react";
import { MediaCoinAttachments, MediaCoinSupportedBadge } from "@/components/MediaCoinAttachments";
import { notifyModeration } from "@/lib/notifications";
import { usePostFavorite } from "@/hooks/usePostFavorite";
import { formatDistanceToNow } from "date-fns";
import { lazy, Suspense, useState, useEffect, useCallback, useRef, useMemo } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { buildMentionCache, mentionRecipient } from "@/lib/mentions";

import { Card } from "@/components/ui/card";
import { ENTITY_USER_ID } from "@/lib/p2p/entityVoice";
import { AgentMark } from "@/components/agents/AgentMark";
import { agentTagIn } from "@/lib/agents/agentVouch";
import { AuthorProofMark } from "@/components/AuthorProofMark";
import { Button } from "@/components/ui/button";
import { Post, User, PostMetrics, type MentionBinding } from "@/types";
import { get } from "@/lib/store";
import { decryptAndReassembleFile, hasEveryPiece, importFileKey, Manifest } from "@/lib/fileEncryption";
import { progressiveDecryptToBlob } from "@/lib/torrent/streamingDecryptor";
import { ReactionPicker } from "@/components/ReactionPicker";
import { CommentThread } from "@/components/CommentThread";
import { EventCountdown } from "@/components/apps/EventCountdown";
import { readAnnouncement } from "@/lib/announcements/tags";
import { readEvent } from "@/lib/apps/eventPost";
import { StreamPostCardContent } from "@/components/streaming/StreamPostCardContent";
import { ShareButton } from "@/components/ShareButton";
import {
  addReaction,
  removeReaction,
  getReactionCounts,
  getUserReactions,
} from "@/lib/interactions";
import { useToast } from "@/hooks/use-toast";
import { Avatar } from "@/components/Avatar";
import { hymePost, CREDIT_REWARDS } from "@/lib/credits";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { UserBadgeStrip } from "@/components/UserBadgeStrip";
import { Badge } from "@/components/ui/badge";
import { canUseMemberFeatures } from "@/lib/preview/guestAccess";
import { useAuth } from "@/hooks/useAuth";
import { updatePost, deletePost as removePost } from "@/lib/posts";
import { blockUser } from "@/lib/connections";
import { hidePostForUser, useIsPostHiddenNow } from "@/lib/hiddenPosts";
import { stopSupportingPost, useIsPostUnsupported } from "@/lib/content/unsupportedPostsStore";
import { useP2PContext } from "@/contexts/P2PContext";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ensurePostMetrics, recordPostView } from "@/lib/postMetrics";
import { useCanViewWalledPost } from "@/hooks/useCanViewWalledPost";
import { extractWalledPostPayments } from "@/lib/blockchain/walledPost";
import { WalledPostUnlockModal } from "@/components/WalledPostUnlockModal";
import { extractYoutubeVideoIds, stripYoutubeLinks } from "@/lib/blogging/youtube";
import { YouTubeFacade } from "@/components/blogging/YouTubeFacade";
import { SwarmLink } from "@/components/routing/SwarmLink";
import { publicOrigin } from "@/lib/routing/publicOrigin";


// Reads the ledger, so it is fetched only when a post needs it.
const AnnouncementEmbed = lazy(() => import("@/components/announcements/AnnouncementEmbed"));

const URL_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|swarm:\/\/home[/?#][^\s]*)/gi;

const normalizeUrl = (rawUrl: string): string => (/^(http|swarm:)/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);

const MENTION_REGEX = /@(\w+)/g;

const renderContentWithLinks = (content: string, mentionCache?: Map<string, string>, mentions?: MentionBinding[], hideYoutube = false): ReactNode[] => {
  // Combined regex: URLs and @mentions
  const COMBINED = new RegExp(`(${URL_REGEX.source})|(@\\w+)`, 'gi');
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const cache = mentionCache ?? buildMentionCache();

  while ((match = COMBINED.exec(content)) !== null) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      nodes.push(content.slice(lastIndex, matchIndex));
    }

    if (match[1]) {
      // URL match
      const rawUrl = match[1];
      if (hideYoutube && extractYoutubeVideoIds(rawUrl).length > 0) { lastIndex = matchIndex + match[0].length; continue; }
      const href = normalizeUrl(rawUrl);
      nodes.push(
        <SwarmLink
          key={`link-${matchIndex}-${rawUrl}`}
          href={href}
          className="text-[hsl(174,59%,76%)] underline-offset-4 hover:underline"
        >
          {rawUrl}
        </SwarmLink>
      );
    } else if (match[0].startsWith('@')) {
      // @mention match
      const username = match[0].slice(1);
      const isEntity = ['infinity', 'imagination'].includes(username.toLowerCase());
      const resolvedId = mentionRecipient(content, matchIndex, username, mentions, cache);

      if (resolvedId) {
        nodes.push(
          <Link
            key={`mention-${matchIndex}`}
            to={isEntity ? `/u/${ENTITY_USER_ID}?tab=posts#posts-feed` : `/u/${resolvedId}?tab=posts#posts-feed`}
            className={isEntity ? 'font-semibold text-primary hover:underline' : 'font-medium text-[hsl(326,71%,62%)] hover:underline'}
          >
            @{username}
          </Link>
        );
      } else {
        nodes.push(
          <span
            key={`mention-${matchIndex}`}
            className={isEntity ? 'font-semibold text-primary' : 'font-medium text-[hsl(326,71%,62%)]'}
          >
            @{username}
          </span>
        );
      }
    }

    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < content.length) {
    nodes.push(content.slice(lastIndex));
  }

  if (nodes.length === 0) {
    nodes.push(content);
  }

  return nodes;
};

interface PostCardProps {
  post: Post;
}

interface DecryptedAttachment {
  manifestId: string;
  url: string;
  mime: string;
  originalName: string;
  mediaWidth?: number;
  mediaHeight?: number;
  decryptError?: boolean;
}

/**
 * A post this node has stopped supporting, or that the user just hid,
 * renders nothing, everywhere — the card vanishes the moment it's chosen.
 */
export function PostCard({ post }: PostCardProps) {
  const unsupported = useIsPostUnsupported(post.id);
  // Hide Post takes effect on every list at once (Explore never re-filters
  // posts it already rendered).
  const hidden = useIsPostHiddenNow(post.id);
  if (unsupported || hidden) return null;
  return <PostCardBody post={post} />;
}

function PostCardBody({ post }: PostCardProps) {
  const timeAgo = formatDistanceToNow(new Date(post.createdAt), { addSuffix: true });
  const editedTimeAgo = post.editedAt
    ? formatDistanceToNow(new Date(post.editedAt), { addSuffix: true })
    : null;
  const [attachments, setAttachments] = useState<DecryptedAttachment[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [userReactions, setUserReactions] = useState<Set<string>>(() => new Set());
  const [authorAvatarRef, setAuthorAvatarRef] = useState<string | undefined>(post.authorAvatarRef);
  const { toast } = useToast();
  const { user: currentUser } = useAuth();
  const { broadcastPost, ensureManifest, stats } = useP2PContext();
  // The offline context hands out a new function on every render.
  const ensureManifestRef = useRef(ensureManifest);
  ensureManifestRef.current = ensureManifest;
  const isConnectedToMesh = (stats?.connectedPeers ?? 0) > 0;
  const [isEditing, setIsEditing] = useState(false);
  const [editedContent, setEditedContent] = useState(post.content);
  const [editedNSFW, setEditedNSFW] = useState(Boolean(post.nsfw));
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const [isHidingPost, setIsHidingPost] = useState(false);
  const [showNSFWContent, setShowNSFWContent] = useState(false);
  const [isHypeDialogOpen, setIsHypeDialogOpen] = useState(false);
  const [hypeAmountInput, setHypeAmountInput] = useState<string>(String(CREDIT_REWARDS.HYPE_COST));
  const [isHyping, setIsHyping] = useState(false);
  const [postMetrics, setPostMetrics] = useState<PostMetrics | null>(null);
  const [pendingManifestIds, setPendingManifestIds] = useState<string[]>([]);
  const [mediaHints, setMediaHints] = useState<Array<{ mime: string; w?: number; h?: number }>>([]);
  // Cache of already-decrypted attachment URLs to avoid re-decrypting on every feed update
  const decryptedCache = useRef<Map<string, DecryptedAttachment>>(new Map());
  const cardRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const isAuthor = currentUser?.id === post.author;
  const { favorited, busy: isFavoriteBusy, toggle: toggleFavorite } = usePostFavorite(post.id);
  const canView = useCanViewWalledPost(post, currentUser?.id);
  const isWalledHidden = Boolean(post.walled) && !canView && !post.walledCommunityUnlocked;
  const nsfwHidden = Boolean(post.nsfw) && !showNSFWContent && !isAuthor && !isEditing;
  const isStreamPost = post.type === "stream" && Boolean(post.stream);
  const hasRecordedView = useRef(false);
  const event = useMemo(() => readEvent({ tags: post.tags }), [post.tags]);
  const news = useMemo(() => readAnnouncement({ tags: post.tags }), [post.tags]);

  const youtubeVideoIds = useMemo(() => extractYoutubeVideoIds(post.content), [post.content]);
  const hidesYoutubeLinks = youtubeVideoIds.length > 0 && (!post.manifestIds || post.manifestIds.length === 0);
  const displayContent = useMemo(
    () => (hidesYoutubeLinks ? stripYoutubeLinks(post.content) : post.content),
    [hidesYoutubeLinks, post.content],
  );
  const mentionCacheRef = useMemo(() => buildMentionCache(), []);
  const renderedContent = useMemo(() => renderContentWithLinks(post.content, mentionCacheRef, post.mentions, hidesYoutubeLinks), [post.content, mentionCacheRef, post.mentions, hidesYoutubeLinks]);

  const reactionCounts = getReactionCounts(post.reactions || []);
  const totalReactions = Array.from(reactionCounts.values()).reduce((a, b) => a + b, 0);
  const minHypeAmount = CREDIT_REWARDS.MIN_TRANSFER;
  const maxHypeAmount = CREDIT_REWARDS.MAX_TRANSFER;

  const getHypePreview = (amount: number) => {
    const burnAmount = Math.floor(amount * CREDIT_REWARDS.HYPE_BURN_PERCENTAGE);
    const postLoadAmount = amount - burnAmount;
    return { burnAmount, postLoadAmount };
  };

  const trimmedHypeAmountInput = hypeAmountInput.trim();
  const parsedHypeAmount = trimmedHypeAmountInput === "" ? Number.NaN : Number(trimmedHypeAmountInput);
  const hypeAmountError = (() => {
    if (trimmedHypeAmountInput === "") {
      return "Enter how many credits you'd like to invest.";
    }

    if (!Number.isFinite(parsedHypeAmount)) {
      return "Enter a valid number of credits.";
    }

    if (!Number.isInteger(parsedHypeAmount)) {
      return "Amount must be a whole number.";
    }

    if (parsedHypeAmount < minHypeAmount) {
      return `Minimum hype is ${minHypeAmount} credit${minHypeAmount === 1 ? "" : "s"}.`;
    }

    if (parsedHypeAmount > maxHypeAmount) {
      return `Maximum hype is ${maxHypeAmount} credits.`;
    }

    return null;
  })();

  const hypeAmount = hypeAmountError ? null : parsedHypeAmount;
  const hypePreview = getHypePreview(hypeAmount ?? 0);
  const postCreditTotal = postMetrics?.creditTotal ?? 0;
  const formattedPostCreditTotal = new Intl.NumberFormat().format(postCreditTotal);
  const postCreditLabel = postCreditTotal === 1 ? "credit" : "credits";
  const authorPostsLink = `/u/${post.author}?tab=posts#posts-feed`;

  const loadUserReactions = useCallback(async () => {
    const reactions = await getUserReactions(post.id);
    setUserReactions(new Set(reactions));
  }, [post.id]);

  const loadFiles = useCallback(async () => {
    if (!post.manifestIds || post.manifestIds.length === 0) {
      setAttachments((prev) => {
        prev.forEach((attachment) => URL.revokeObjectURL(attachment.url));
        return [];
      });
      decryptedCache.current.clear();
      setPendingManifestIds([]);
      return;
    }

    setLoadingFiles(true);
    const missingManifests: string[] = [];
    const hints: Array<{ mime: string; w?: number; h?: number }> = [];
    try {
      const nextAttachments: DecryptedAttachment[] = [];
      for (const fileId of post.manifestIds) {
        // If we already decrypted this file, reuse the cached result
        const cached = decryptedCache.current.get(fileId);
        if (cached && cached.url && !cached.decryptError) {
          nextAttachments.push(cached);
          hints.push({ mime: cached.mime || "", w: cached.mediaWidth, h: cached.mediaHeight });
          continue;
        }

        const manifest = await get("manifests", fileId) as (Manifest & { seedingPaused?: boolean; mediaWidth?: number; mediaHeight?: number }) | undefined;
        if (!manifest) {
          if (!missingManifests.includes(fileId)) {
            missingManifests.push(fileId);
          }
          continue;
        }

        // Collect dimension hints early for stable placeholders
        hints.push({ mime: manifest.mime || "", w: manifest.mediaWidth, h: manifest.mediaHeight });

        // Paused manifests still have their data locally — proceed with decryption
        if (!manifest.fileKey || !manifest.chunks?.length) {
          console.warn(`Manifest ${fileId} is missing its encryption key or chunks.`);
          if (!missingManifests.includes(fileId)) {
            missingManifests.push(fileId);
          }
          continue;
        }

        try {
          // The manifest arrives before the pieces: still on its way, not broken.
          if (!(await hasEveryPiece(manifest))) {
            if (!missingManifests.includes(fileId)) missingManifests.push(fileId);
            continue;
          }
          const fileKey = await importFileKey(manifest);
          // Use progressive decryptor for large files (>100 chunks ≈ >6.4MB)
          const blob = manifest.chunks.length > 100
            ? await progressiveDecryptToBlob(manifest)
            : await decryptAndReassembleFile(manifest, fileKey);
          const attachment: DecryptedAttachment = {
            manifestId: fileId,
            url: URL.createObjectURL(blob),
            mime: blob.type || manifest.mime || "application/octet-stream",
            originalName: manifest.originalName || "Attachment",
            mediaWidth: (manifest as any).mediaWidth,
            mediaHeight: (manifest as any).mediaHeight,
          };
          nextAttachments.push(attachment);
          // Cache the successful decryption
          decryptedCache.current.set(fileId, attachment);
        } catch (error) {
          // Often expected during P2P sync (chunks pending). Demote to debug.
          console.debug(`Manifest ${fileId} decrypt failed (likely pending sync):`, error);
          // Only treat as "syncing" if chunks are genuinely missing
          const hasChunks = manifest.chunks && manifest.chunks.length > 0;
          if (!hasChunks && !missingManifests.includes(fileId)) {
            missingManifests.push(fileId);
          }
          // If chunks exist but decryption failed, add a placeholder with error
          if (hasChunks) {
            nextAttachments.push({
              manifestId: fileId,
              url: "",
              mime: manifest.mime || "application/octet-stream",
              originalName: manifest.originalName || "Attachment",
              mediaWidth: (manifest as any).mediaWidth,
              mediaHeight: (manifest as any).mediaHeight,
              decryptError: true,
            });
          }
        }
      }
      setAttachments((prev) => {
        // Only revoke URLs that are NOT in the cache (they're still in use)
        const cachedUrls = new Set(Array.from(decryptedCache.current.values()).map(c => c.url));
        prev.forEach((attachment) => {
          if (attachment.url && !cachedUrls.has(attachment.url)) {
            URL.revokeObjectURL(attachment.url);
          }
        });
        return nextAttachments;
      });
    } catch (error) {
      console.error("Failed to load files:", error);
    } finally {
      setMediaHints(hints);
      setLoadingFiles(false);
      setPendingManifestIds(missingManifests);
    }
  }, [post.manifestIds]);

  const fetchPostMetrics = useCallback(async (): Promise<PostMetrics | null> => {
    try {
      return await ensurePostMetrics(post.id);
    } catch (error) {
      console.error("Failed to load post metrics:", error);
      return null;
    }
  }, [post.id]);

  useEffect(() => {
    void loadUserReactions();
  }, [loadUserReactions]);

  useEffect(() => {
    if (hasRecordedView.current) {
      return;
    }
    hasRecordedView.current = true;
    void recordPostView(post.id);
  }, [post.id]);

  useEffect(() => {
    setEditedContent(post.content);
    setEditedNSFW(Boolean(post.nsfw));
  }, [post.content, post.nsfw]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (near || !cardRef.current) return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    });
    watch.observe(cardRef.current);
    return () => watch.disconnect();
  }, [near]);

  // Files come over one at a time. Ask for the ones on screen, or a picture
  // at the top of the feed waits behind everything else the peer has.
  const missingFiles = pendingManifestIds.join("\n");
  useEffect(() => {
    if (!near || !missingFiles || !isConnectedToMesh || nsfwHidden || isWalledHidden) return;
    let cancelled = false;
    for (const fileId of missingFiles.split("\n")) {
      void ensureManifestRef.current(fileId, { includeChunks: true })
        .then((manifest) => { if (manifest && !cancelled) void loadFiles(); })
        .catch(() => { /* the background sync goes on trying */ });
    }
    return () => { cancelled = true; };
  }, [near, missingFiles, isConnectedToMesh, nsfwHidden, isWalledHidden, loadFiles]);

  useEffect(() => {
    if (pendingManifestIds.length === 0) {
      return;
    }

    const retryTimeout = window.setTimeout(() => {
      void loadFiles();
    }, 4000);

    return () => {
      window.clearTimeout(retryTimeout);
    };
  }, [pendingManifestIds, loadFiles]);

  useEffect(() => {
    if (pendingManifestIds.length === 0) {
      return;
    }

    const handlePostsUpdated = () => {
      void loadFiles();
    };

    window.addEventListener("p2p-posts-updated", handlePostsUpdated);
    return () => {
      window.removeEventListener("p2p-posts-updated", handlePostsUpdated);
    };
  }, [pendingManifestIds.length, loadFiles]);

  useEffect(() => {
    let cancelled = false;

    const loadMetrics = async () => {
      const metrics = await fetchPostMetrics();
      if (!cancelled) {
        setPostMetrics(metrics);
      }
    };

    void loadMetrics();

    return () => {
      cancelled = true;
    };
  }, [fetchPostMetrics]);

  const authorIdentityTokens = useMemo(() => {
    const values = [post.author, post.authorPeerId, post.authorName]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .map((value) => value.trim());

    return new Set(values.flatMap((value) => [value, value.toLowerCase()]));
  }, [post.author, post.authorName, post.authorPeerId]);

  const findAvatarInLibrary = useCallback((library: Array<{
    peerId: string;
    nodeId: string;
    username?: string;
    displayName?: string;
    avatarRef?: string;
  }>): string | undefined => {
    const match = library.find((peer) => {
      const peerTokens = [peer.peerId, peer.nodeId, peer.username, peer.displayName]
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .map((value) => value.trim());

      return peerTokens.some((token) => authorIdentityTokens.has(token) || authorIdentityTokens.has(token.toLowerCase()));
    });

    return match?.avatarRef;
  }, [authorIdentityTokens]);

  useEffect(() => {
    setAuthorAvatarRef(post.authorAvatarRef);
  }, [post.authorAvatarRef]);

  useEffect(() => {
    if (post.authorAvatarRef) return;

    let cancelled = false;

    const loadAuthorAvatar = async () => {
      try {
        // First try local users DB
        const directAuthor = (await get("users", post.author)) as User | undefined;
        const peerAuthor = post.authorPeerId
          ? (await get("users", post.authorPeerId)) as User | undefined
          : undefined;

        const localAvatarRef = directAuthor?.profile?.avatarRef || peerAuthor?.profile?.avatarRef;
        if (!cancelled && localAvatarRef) {
          setAuthorAvatarRef(localAvatarRef);
          return;
        }

        // Fallback: check swarm mesh peer library for remote peers
        try {
          const { getSwarmMeshStandalone } = await import("@/lib/p2p/swarmMesh.standalone");
          const sm = getSwarmMeshStandalone();
          const avatarRef = findAvatarInLibrary(sm.getLibrary());
          if (!cancelled && avatarRef) {
            setAuthorAvatarRef(avatarRef);
          }
        } catch {
          // Swarm not available — that's fine
        }
      } catch (error) {
        console.error("Failed to load author avatar:", error);
      }
    };

    void loadAuthorAvatar();

    return () => {
      cancelled = true;
    };
  }, [findAvatarInLibrary, post.author, post.authorAvatarRef, post.authorPeerId]);

  useEffect(() => {
    if (post.authorAvatarRef || authorAvatarRef) {
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const subscribeToLibrary = async () => {
      try {
        const { getSwarmMeshStandalone } = await import("@/lib/p2p/swarmMesh.standalone");
        const sm = getSwarmMeshStandalone();
        unsubscribe = sm.onLibraryChange((library) => {
          if (cancelled) return;
          const avatarRef = findAvatarInLibrary(library);
          if (avatarRef) {
            setAuthorAvatarRef(avatarRef);
          }
        });
      } catch {
        // Swarm not available — that's fine
      }
    };

    void subscribeToLibrary();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [authorAvatarRef, findAvatarInLibrary, post.authorAvatarRef]);

  useEffect(() => {
    return () => {
      attachments.forEach((attachment) => URL.revokeObjectURL(attachment.url));
    };
  }, [attachments]);

  useEffect(() => {
    if (!post.nsfw) {
      setShowNSFWContent(false);
    }
  }, [post.nsfw]);

  const renderAttachment = (attachment: DecryptedAttachment) => {
    if (attachment.decryptError) {
      return (
        <div
          key={attachment.manifestId}
          className="flex items-center justify-center gap-2 rounded-2xl border border-destructive/30 bg-destructive/10 px-5 py-4 text-sm text-foreground/70 cursor-pointer"
          onClick={() => loadFiles()}
        >
          <CloudOff className="h-4 w-4 text-destructive" />
          <span className="text-xs">Unable to decrypt — tap to retry</span>
        </div>
      );
    }

    const aspectStyle = attachment.mediaWidth && attachment.mediaHeight
      ? { aspectRatio: `${attachment.mediaWidth} / ${attachment.mediaHeight}` }
      : undefined;

    if (attachment.mime.startsWith("image/")) {
      return (
        <div
          key={attachment.manifestId}
          className="rounded-2xl border border-[hsla(174,59%,56%,0.18)] overflow-hidden bg-[hsla(245,70%,12%,0.45)] backdrop-blur"
          style={aspectStyle}
        >
          <img
            src={attachment.url}
            alt={attachment.originalName || "Post attachment"}
            className="w-full h-full max-h-[500px] object-contain"
          />
        </div>
      );
    }

    if (attachment.mime.startsWith("video/")) {
      return (
        <div
          key={attachment.manifestId}
          className="rounded-2xl border border-[hsla(174,59%,56%,0.18)] overflow-hidden bg-[hsla(245,70%,12%,0.45)] backdrop-blur"
          style={aspectStyle ?? { aspectRatio: '16 / 9' }}
        >
          <video src={attachment.url} controls preload="metadata" className="w-full h-full max-h-[500px]">
            Your browser does not support video playback.
          </video>
        </div>
      );
    }

    if (attachment.mime.startsWith("audio/")) {
      return (
        <div
          key={attachment.manifestId}
          className="rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] px-4 py-5 backdrop-blur"
        >
          <audio src={attachment.url} controls preload="metadata" className="w-full" />
        </div>
      );
    }

    return (
      <div
        key={attachment.manifestId}
        className="flex items-center gap-3 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] px-5 py-4 text-sm text-foreground/70 backdrop-blur"
      >
        {attachment.originalName}
      </div>
    );
  };

  const handleReaction = async (emoji: string) => {
    if (!currentUser) {
      toast({ title: "Create an account to react", description: "Sign up to interact with posts." });
      return;
    }
    try {
      const hasReaction = userReactions.has(emoji);
      if (hasReaction) {
        const updatedPost = await removeReaction(post.id, emoji);
        setUserReactions((prev) => {
          const next = new Set(prev);
          next.delete(emoji);
          return next;
        });
        broadcastPost(updatedPost);
      } else {
        const updatedPost = await addReaction(post.id, emoji);
        setUserReactions((prev) => {
          const next = new Set(prev);
          next.add(emoji);
          return next;
        });
        broadcastPost(updatedPost);
      }
    } catch (error) {
      console.error("Failed to react:", error);
      toast({
        title: "Failed to react",
        description: "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleHypeDialogChange = (open: boolean) => {
    setIsHypeDialogOpen(open);
    if (!open) {
      setHypeAmountInput(String(CREDIT_REWARDS.HYPE_COST));
    }
  };

  const handleConfirmHype = async () => {
    if (!hypeAmount) {
      toast({
        title: "Choose a hype amount",
        description: hypeAmountError ?? `Enter a value between ${minHypeAmount} and ${maxHypeAmount} credits.`,
        variant: "destructive",
      });
      return;
    }

    setIsHyping(true);
    const { burnAmount, postLoadAmount } = getHypePreview(hypeAmount);

    try {
      await hymePost(post.id, hypeAmount);
      toast({
        title: "Hyped! 🚀",
        description: `Post boosted with ${hypeAmount} credits (${postLoadAmount} loaded on post, ${burnAmount} burned)`,
      });
      const metrics = await fetchPostMetrics();
      if (metrics) {
        setPostMetrics(metrics);
      }
      handleHypeDialogChange(false);
    } catch (error) {
      console.error("Failed to hype:", error);
      toast({
        title: "Failed to hype",
        description: error instanceof Error ? error.message : "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsHyping(false);
    }
  };

  const handleStartEditing = () => {
    setIsEditing(true);
    if (post.nsfw) {
      setShowNSFWContent(true);
    }
  };

  const handleCancelEditing = () => {
    setIsEditing(false);
    setEditedContent(post.content);
    setEditedNSFW(Boolean(post.nsfw));
  };

  const handleSaveEdit = async () => {
    if (!editedContent.trim()) {
      toast({
        title: "Content required",
        description: "Post content cannot be empty.",
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);
    try {
      const updated = await updatePost(post.id, {
        content: editedContent.trim(),
        nsfw: editedNSFW,
      });
      broadcastPost(updated);
      setIsEditing(false);
      if (!editedNSFW) {
        setShowNSFWContent(false);
      }
      window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
    } catch (error) {
      console.error("Failed to update post:", error);
      toast({
        title: "Update failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!isAuthor) return;
    const confirmed = window.confirm("Delete this post? This action cannot be undone.");
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      const result = await removePost(post.id);
      toast({
        title: "Post deleted",
        description: result?.signed
          ? result.peersReached > 0
            ? `Connected peers were told to remove it (${result.peersReached}).`
            : "Peers will be told to remove it when you next connect."
          : result
            ? "Unlock your key and peers will be told to remove it."
            : undefined,
      });
      window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
    } catch (error) {
      console.error("Failed to delete post:", error);
      toast({
        title: "Delete failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBlockUser = async () => {
    if (!currentUser || isAuthor) return;

    setIsBlocking(true);
    try {
      await blockUser(currentUser.id, post.author);
      notifyModeration(
        `You blocked ${post.authorName || "this user"}.`,
        "Their future posts are hidden from your feed.",
        "blockedUsers",
      );
      window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
    } catch (error) {
      console.error("Failed to block user:", error);
      toast({
        title: "Block failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsBlocking(false);
    }
  };

  const handleMarkLocalOnly = async () => {
    if (!isAuthor) return;
    try {
      const { get: getRecord, put: putRecord } = await import("@/lib/store");
      const fresh = await getRecord<Post>("posts", post.id);
      if (fresh) {
        await putRecord("posts", { ...fresh, _localOnly: true });
        toast({ title: "Marked as Local Only", description: "This post will not be synced to the mesh." });
        window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
      }
    } catch {
      toast({ title: "Failed to update post", variant: "destructive" });
    }
  };

  const handleUnmarkLocalOnly = async () => {
    if (!isAuthor) return;
    try {
      const { get: getRecord, put: putRecord } = await import("@/lib/store");
      const fresh = await getRecord<Post>("posts", post.id);
      if (fresh) {
        const updated: Post = { ...fresh };
        delete updated._localOnly;
        await putRecord("posts", updated);
        toast({ title: "Queued for Sync", description: "This post will be shared next time you connect." });
        window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
        // Attempt immediate broadcast if connected
        try {
          broadcastPost(updated);
        } catch { /* non-critical */ }
      }
    } catch {
      toast({ title: "Failed to update post", variant: "destructive" });
    }
  };

  const handleHidePost = async () => {
    if (!currentUser || isAuthor) return;

    setIsHidingPost(true);
    try {
      await hidePostForUser(currentUser.id, post.id);
      // Hiding also stops supporting it: this node stops holding, seeding
      // and relaying the post. Resume Support (Node Dashboard) undoes both.
      await stopSupportingPost({
        postId: post.id,
        source: "feed",
        author: post.author,
        authorName: post.authorName,
        content: post.content,
        manifestIds: post.manifestIds,
      });
      notifyModeration(
        `You hid a post by ${post.authorName || "another user"}.`,
        "It's out of your feeds and this node no longer supports it.",
        "unsupportedContent",
      );
      window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
    } catch (error) {
      console.error("Failed to hide post:", error);
      toast({
        title: "Hide failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsHidingPost(false);
    }
  };

  const handleStopSupport = async () => {
    try {
      await stopSupportingPost({
        postId: post.id,
        source: "feed",
        author: post.author,
        authorName: post.authorName,
        content: post.content,
        manifestIds: post.manifestIds,
      });
      notifyModeration(
        `You stopped supporting a post by ${post.authorName || "another user"}.`,
        "This node no longer holds, seeds or relays it.",
        "unsupportedContent",
      );
    } catch (error) {
      console.error("Failed to stop support:", error);
      toast({ title: "Couldn't stop support", variant: "destructive" });
    }
  };

  // Stop Support is a node-level choice for network content (not your own).
  const canStopSupport = !isAuthor && post._origin !== "local";
  const canBlockUser = Boolean(currentUser) && !isAuthor;
  // Favorites keep other authors' posts from fading here; our own never fade.
  const canFavorite = Boolean(currentUser) && !isAuthor;
  const canHidePost = Boolean(currentUser) && !isAuthor;

  const [isDownloading, setIsDownloading] = useState(false);

  const isPrivateProjectPost = Boolean(post._privateProject);
  const hasDownloadableMedia = useMemo(() => {
    // Private-project media can't be taken out of the project.
    if (isPrivateProjectPost) return false;
    const fromHints = mediaHints.some(
      (hint) => hint.mime.startsWith("image/") || hint.mime.startsWith("video/"),
    );
    if (fromHints) return true;
    return attachments.some(
      (attachment) =>
        !attachment.decryptError &&
        (attachment.mime.startsWith("image/") || attachment.mime.startsWith("video/")),
    );
  }, [mediaHints, attachments, isPrivateProjectPost]);

  const handleDownloadMedia = useCallback(async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      // Ensure every manifest has been decrypted before reading the cache
      const coveredIds = new Set(attachments.map((attachment) => attachment.manifestId));
      const needsLoad = (post.manifestIds ?? []).some((id) => !coveredIds.has(id));
      if (needsLoad) {
        await loadFiles();
      }

      const downloadable = (post.manifestIds ?? [])
        .map((id) => decryptedCache.current.get(id))
        .filter(
          (attachment): attachment is DecryptedAttachment =>
            Boolean(attachment) &&
            !attachment!.decryptError &&
            Boolean(attachment!.url) &&
            (attachment!.mime.startsWith("image/") || attachment!.mime.startsWith("video/")),
        );

      if (downloadable.length === 0) {
        toast({
          title: "Download failed",
          description: "Media is still syncing — try again shortly.",
        });
        return;
      }

      for (let i = 0; i < downloadable.length; i++) {
        const attachment = downloadable[i];
        const fallbackExt = attachment.mime.split("/")[1]?.split(";")[0] || "bin";
        const filename =
          attachment.originalName && attachment.originalName !== "Attachment"
            ? attachment.originalName
            : `swarm-media-${i + 1}.${fallbackExt}`;
        const anchor = document.createElement("a");
        anchor.href = attachment.url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        // Small delay so browsers don't drop multiple sequential downloads
        if (i < downloadable.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }

    } catch (error) {
      console.error("Failed to download media:", error);
      toast({
        title: "Download failed",
        description: "Media is still syncing — try again shortly.",
      });
    } finally {
      setIsDownloading(false);
    }
  }, [isDownloading, attachments, post.manifestIds, loadFiles, toast]);

  const handleExtractPayments = async () => {
    if (!currentUser || !isAuthor) return;
    setIsExtracting(true);
    try {
      await extractWalledPostPayments(currentUser.id, post.id);
      toast({
        title: "Payments extracted!",
        description: "Post is now community-unlocked. Empty coin returned to pool.",
      });
    } catch (error) {
      console.error("Failed to extract:", error);
      toast({
        title: "Extraction failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsExtracting(false);
    }
  };

  const handleShare = useCallback(async () => {
    const origin = typeof window !== "undefined" ? publicOrigin() : "";
    const permalink = origin ? `${origin}/posts/${post.id}` : `/posts/${post.id}`;
    const normalizedContent = post.content.replace(/\s+/g, " ").trim();
    const preview = normalizedContent.length > 160 ? `${normalizedContent.slice(0, 157)}…` : normalizedContent;

    if (typeof navigator !== "undefined" && navigator.share) {
      const shareData: ShareData = {
        title: post.authorName ? `${post.authorName} on Imagination Network` : "Imagination Network Post",
        url: permalink,
      };
      if (preview) {
        shareData.text = preview;
      }

      try {
        await navigator.share(shareData);
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        console.warn("navigator.share failed, falling back to clipboard:", error);
      }
    }

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(permalink);
        toast({
          title: "Link copied",
          description: "Post permalink copied to your clipboard.",
        });
        return;
      } catch (error) {
        console.error("Failed to copy permalink to clipboard:", error);
      }
    }

    toast({
      title: "Sharing unavailable",
      description: `Copy this link manually: ${permalink}`,
      variant: "destructive",
    });
  }, [post.authorName, post.content, post.id, toast]);

  return (
    <div ref={cardRef} id={`post-${post.id}`} className="group relative overflow-hidden rounded-[26px]">
      <div className="absolute inset-0 rounded-[26px] bg-gradient-to-br from-[hsla(326,71%,62%,0.28)] via-transparent to-[hsla(174,59%,56%,0.28)] opacity-60 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="absolute inset-0 rounded-[26px] bg-[hsla(326,71%,62%,0.18)] opacity-0 blur-3xl transition-opacity duration-300 group-hover:opacity-60" />
      <Card className="relative rounded-[26px] border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.82)] p-6 text-foreground shadow-[0_30px_90px_hsla(244,70%,5%,0.65)] backdrop-blur-2xl transition-transform duration-300 group-hover:-translate-y-1">
        <div className="flex gap-5">
          <Link to={authorPostsLink} className="flex-shrink-0">
            <Avatar
              avatarRef={authorAvatarRef}
              username={post.author}
              displayName={post.authorName}
              size="lg"
              className="transition-all duration-200 hover:scale-105"
            />
          </Link>

          <div className="min-w-0 flex-1 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <Link
                  to={authorPostsLink}
                  className="text-lg font-semibold tracking-[0.08em] text-foreground transition-colors hover:text-[hsl(326,71%,62%)]"
                >
                  {post.authorName || "Anonymous"}
                </Link>
                <UserBadgeStrip
                  userId={post.author}
                  size={26}
                  className="pt-0.5"
                  fallbackBadgeSnapshots={post.authorBadgeSnapshots}
                />
                <div className="flex flex-wrap items-center gap-2 text-[0.65rem] font-display uppercase tracking-[0.35em] text-foreground/55">
                  <Link
                    to={`/posts/${post.id}`}
                    className="flex flex-wrap items-center gap-2 text-foreground/55 transition-colors hover:text-[hsl(326,71%,62%)]"
                  >
                    <span>{timeAgo}</span>
                    {editedTimeAgo && (
                      <span className="text-foreground/45">· Edited {editedTimeAgo}</span>
                    )}
                  </Link>
                  <AuthorProofMark kind="post" item={post} />
                  <AgentMark author={post.author} tag={agentTagIn(post.tags)} />
                  {post.nsfw && (
                    <Badge
                      variant="outline"
                      className="border-red-400/40 bg-red-500/10 px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-red-300"
                    >
                      NSFW
                    </Badge>
                  )}
                  {post.walled && !post.walledCommunityUnlocked && (
                    <Badge
                      variant="outline"
                      className="border-[hsla(326,71%,62%,0.4)] bg-[hsla(326,71%,62%,0.1)] px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-[hsl(326,71%,62%)]"
                    >
                      <Lock className="mr-1 h-3 w-3" /> Walled
                    </Badge>
                  )}
                  {post.walledCommunityUnlocked && (
                    <Badge
                      variant="outline"
                      className="border-[hsla(174,59%,56%,0.4)] bg-[hsla(174,59%,56%,0.1)] px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-[hsl(174,59%,66%)]"
                    >
                      <Unlock className="mr-1 h-3 w-3" /> Community Unlocked
                    </Badge>
                  )}
                  {isPrivateProjectPost && (
                    <Badge
                      variant="outline"
                      title="Only members of this private project can see this post. It can't be shared."
                      className="border-[hsla(174,59%,56%,0.4)] bg-[hsla(174,59%,56%,0.1)] px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-[hsl(174,59%,66%)]"
                    >
                      <Lock className="mr-1 h-3 w-3" /> Private project
                    </Badge>
                  )}
                  {!isPrivateProjectPost && isAuthor && post._origin === 'local' && !post._syncedToMesh && !post._localOnly && !isConnectedToMesh && (
                    <Badge
                      variant="outline"
                      className="cursor-pointer border-[hsla(45,90%,55%,0.4)] bg-[hsla(45,90%,55%,0.1)] px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-[hsl(45,90%,65%)] transition-colors hover:bg-[hsla(45,90%,55%,0.2)]"
                      title="This post hasn't been synced to the mesh yet. Click to mark as local-only."
                      onClick={() => void handleMarkLocalOnly()}
                    >
                      <Upload className="mr-1 h-3 w-3" /> Queued
                    </Badge>
                  )}
                  {post._localOnly && !isPrivateProjectPost && (
                    <Badge
                      variant="outline"
                      className="cursor-pointer border-[hsla(200,60%,55%,0.4)] bg-[hsla(200,60%,55%,0.1)] px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.3em] text-[hsl(200,60%,65%)] transition-colors hover:bg-[hsla(200,60%,55%,0.2)]"
                      title="This post will not be shared with the mesh. Click to allow syncing."
                      onClick={() => void handleUnmarkLocalOnly()}
                    >
                      <WifiOff className="mr-1 h-3 w-3" /> Local Only
                    </Badge>
                  )}
                </div>
              </div>
              {(isAuthor || canBlockUser || canHidePost || canStopSupport || canFavorite || hasDownloadableMedia) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 rounded-full border border-[hsla(174,59%,56%,0.2)] text-foreground/60 transition-all duration-200 hover:border-[hsla(326,71%,62%,0.32)] hover:bg-[hsla(245,70%,16%,0.65)] hover:text-foreground"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    {hasDownloadableMedia && (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void handleDownloadMedia();
                        }}
                        disabled={isDownloading}
                      >
                        <Download className="mr-2 h-4 w-4" />
                        {isDownloading ? "Downloading…" : "Download Media"}
                      </DropdownMenuItem>
                    )}
                    {isAuthor && (
                      <>
                        <DropdownMenuItem
                          onSelect={(event) => {
                            event.preventDefault();
                            handleStartEditing();
                          }}
                        >
                          <Pencil className="mr-2 h-4 w-4" />
                          Edit Post
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={(event) => {
                            event.preventDefault();
                            void handleDelete();
                          }}
                          disabled={isDeleting}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          {isDeleting ? "Deleting…" : "Delete Post"}
                        </DropdownMenuItem>
                      </>
                    )}
                    {canFavorite && (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void toggleFavorite()
                            .then((next) =>
                              toast({
                                title: next ? "Kept as a favorite" : "Removed from favorites",
                                description: next
                                  ? "This post stays on your device even if its author goes quiet."
                                  : "It may fade out if its author is inactive for 15 days.",
                              }),
                            )
                            .catch(() => toast({ title: "Couldn't update favorite", variant: "destructive" }));
                        }}
                        disabled={isFavoriteBusy}
                      >
                        <Star className={`mr-2 h-4 w-4 ${favorited ? "fill-current" : ""}`} />
                        {favorited ? "Unfavorite" : "Favorite (keep)"}
                      </DropdownMenuItem>
                    )}
                    {canHidePost && (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void handleHidePost();
                        }}
                        disabled={isHidingPost}
                      >
                        <EyeOff className="mr-2 h-4 w-4" />
                        {isHidingPost ? "Hiding…" : "Hide Post"}
                      </DropdownMenuItem>
                    )}
                    {canStopSupport && (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void handleStopSupport();
                        }}
                      >
                        <Unplug className="mr-2 h-4 w-4" />
                        Stop Support
                      </DropdownMenuItem>
                    )}
                    {canBlockUser && (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          void handleBlockUser();
                        }}
                        disabled={isBlocking}
                      >
                        <Ban className="mr-2 h-4 w-4" />
                        {isBlocking ? "Blocking…" : "Block User"}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            <div className="space-y-5">
              {isEditing ? (
                <div className="space-y-4">
                  <Textarea
                    value={editedContent}
                    onChange={(event) => setEditedContent(event.target.value)}
                    className="min-h-[160px] border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.55)]"
                  />
                  <div className="flex items-start justify-between gap-4 rounded-md border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.45)] px-4 py-3">
                    <div>
                      <Label htmlFor={`nsfw-edit-${post.id}`} className="text-xs font-semibold uppercase tracking-[0.25em]">
                        NSFW Content
                      </Label>
                      <p className="text-xs text-foreground/60">
                        Sensitive posts stay hidden until viewers opt in.
                      </p>
                    </div>
                    <Switch
                      id={`nsfw-edit-${post.id}`}
                      checked={editedNSFW}
                      onCheckedChange={setEditedNSFW}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={handleCancelEditing}
                      disabled={isSaving}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={handleSaveEdit}
                      disabled={isSaving}
                      className="bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)]"
                    >
                      {isSaving ? "Saving…" : "Save Changes"}
                    </Button>
                  </div>
                </div>
              ) : isWalledHidden ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-[hsla(326,71%,62%,0.18)] bg-[hsla(245,70%,12%,0.45)] px-6 py-8 text-center backdrop-blur">
                  <Lock className="h-8 w-8 text-[hsl(326,71%,62%)]" />
                  <p className="text-sm font-semibold text-foreground/80">Encrypted Content</p>
                  <p className="text-xs text-foreground/50">
                    Unlock for {post.unlockCostAmount ?? "?"}{" "}
                    <span className="text-[hsl(174,59%,66%)]">${post.unlockCostTicker ?? "TOKEN"}</span>
                  </p>
                  <Button
                    size="sm"
                    onClick={() => setIsUnlockModalOpen(true)}
                    className="gap-2 bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)]"
                  >
                    <Lock className="h-4 w-4" /> Unlock Post
                  </Button>
                </div>
              ) : nsfwHidden ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] px-6 py-8 text-center text-sm text-foreground/70 backdrop-blur">
                  <p>This post is marked as sensitive.</p>
                  <Button
                    size="sm"
                    onClick={() => setShowNSFWContent(true)}
                    className="gap-2"
                  >
                    <Eye className="h-4 w-4" /> Reveal content
                  </Button>
                </div>
              ) : isStreamPost ? (
                <StreamPostCardContent post={post} />
              ) : (
                <div className="space-y-3">
                  <div className="whitespace-pre-wrap text-base leading-relaxed text-foreground/75">
                    {renderedContent}
                  </div>
                  {event && <EventCountdown event={event} />}
                  {news && (
                    <Suspense fallback={null}>
                      <AnnouncementEmbed news={news} authorId={post.author} viewerId={canUseMemberFeatures(currentUser) ? currentUser?.id ?? null : null} />
                    </Suspense>
                  )}
                  {post.nsfw && !isAuthor && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-2 text-foreground/60 hover:text-foreground"
                      onClick={() => setShowNSFWContent(false)}
                    >
                      <EyeOff className="h-4 w-4" /> Hide content
                    </Button>
                  )}
                </div>
              )}

              {!nsfwHidden && !isWalledHidden && !isStreamPost && (post.manifestIds?.length ?? 0) > 0 && (
                <>
                  {loadingFiles ? (
                    <div className="space-y-3">
                      {(mediaHints.length > 0 ? mediaHints : [{ mime: "image/", w: undefined, h: undefined }]).map((hint, i) => {
                        const isAudio = hint.mime.startsWith("audio/");
                        const aspectStyle = hint.w && hint.h
                          ? { aspectRatio: `${hint.w} / ${hint.h}` }
                          : isAudio ? undefined : { aspectRatio: '16 / 9' };
                        return (
                          <div
                            key={`placeholder-${i}`}
                            className={`flex items-center justify-center rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] text-sm text-foreground/60 backdrop-blur ${isAudio ? 'px-4 py-5' : ''}`}
                            style={aspectStyle}
                          >
                            <Loader2 className="w-6 h-6 animate-spin" />
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <>
                      {attachments.length > 0 && (
                        <div className="space-y-3">
                          {attachments.map((attachment) => renderAttachment(attachment))}
                        </div>
                      )}

                      {attachments.length === 0 && post.type === "file" && pendingManifestIds.length === 0 && (
                        <div className="flex items-center gap-3 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] px-5 py-4 text-sm text-foreground/70 backdrop-blur">
                          {post.manifestIds?.length ?? 0} file(s) attached
                        </div>
                      )}

                      {attachments.length === 0 && pendingManifestIds.length > 0 && (
                        <div className="space-y-3">
                          {(mediaHints.length > 0 ? mediaHints : [{ mime: "image/", w: undefined, h: undefined }]).map((hint, i) => {
                            const isAudio = hint.mime.startsWith("audio/");
                            const aspectStyle = hint.w && hint.h
                              ? { aspectRatio: `${hint.w} / ${hint.h}` }
                              : isAudio ? undefined : { aspectRatio: '16 / 9' };
                            return (
                              <div
                                key={`pending-${i}`}
                                className={`flex flex-col items-center justify-center gap-2 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] text-sm text-foreground/60 backdrop-blur ${isAudio ? 'px-4 py-5' : ''}`}
                                style={aspectStyle}
                              >
                                <Loader2 className="h-5 w-5 animate-spin text-[hsl(174,59%,66%)]" />
                                <span className="text-xs">Syncing across the mesh…</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {!nsfwHidden && !isWalledHidden && !isStreamPost && (post.mediaCoins?.length ?? 0) > 0 && (
                <div className="space-y-2">
                  <MediaCoinAttachments refs={post.mediaCoins!} />
                  <MediaCoinSupportedBadge refs={post.mediaCoins!} authorId={post.author} extraNames={post._mediaSupporters} />
                </div>
              )}

              {!nsfwHidden &&
                !isWalledHidden &&
                !isStreamPost &&
                post.type !== "text" &&
                (post.mediaCoins?.length ?? 0) === 0 &&
                (!post.manifestIds || post.manifestIds.length === 0) && (
                <div
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.45)] text-sm text-foreground/60 backdrop-blur"
                  style={{ aspectRatio: '16 / 9' }}
                >
                  <Loader2 className="h-5 w-5 animate-spin text-[hsl(174,59%,66%)]" />
                  <span className="text-xs">Attachment metadata is syncing…</span>
                </div>
              )}

              {!nsfwHidden &&
                !isWalledHidden &&
                !isStreamPost &&
                youtubeVideoIds.length > 0 &&
                attachments.length === 0 &&
                (!post.manifestIds || post.manifestIds.length === 0) && (
                  <div className="space-y-3">
                    {youtubeVideoIds.map((videoId) => (
                      <div
                        key={videoId}
                        className="rounded-2xl border border-[hsla(174,59%,56%,0.18)] overflow-hidden bg-[hsla(245,70%,12%,0.45)] backdrop-blur"
                      >
                        <div className="relative aspect-video">
                          <YouTubeFacade videoId={videoId} title={`YouTube video ${videoId}`} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 text-foreground/60">
                <div className="flex items-center gap-2 rounded-full border border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,16%,0.45)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.25em] text-foreground/80">
                  <Coins className="h-3.5 w-3.5 text-[hsl(174,59%,66%)]" />
                  <span>
                    {formattedPostCreditTotal} {postCreditLabel}
                  </span>
                </div>

                {/* Reaction picker */}
                <ReactionPicker
                  onReactionSelect={handleReaction}
                  currentReactions={Array.from(userReactions)}
                />

                {/* Reaction display */}
                {totalReactions > 0 && (
                  <div className="flex items-center gap-2">
                    {Array.from(reactionCounts.entries()).map(([emoji, count]) => {
                      const isSelected = userReactions.has(emoji);
                      return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleReaction(emoji)}
                        className={`flex items-center gap-1 rounded-full border px-3 py-1 text-sm transition-all duration-200 hover:scale-105 ${
                          isSelected
                            ? "border-[hsla(326,71%,62%,0.6)] bg-[hsla(326,71%,62%,0.2)]"
                            : "border-[hsla(174,59%,56%,0.18)] hover:border-[hsla(326,71%,62%,0.32)]"
                        }`}
                      >
                        <span>{emoji}</span>
                        <span className="text-foreground/70">{count}</span>
                      </button>
                      );
                    })}
                  </div>
                )}

                <CommentThread postId={post.id} initialCount={post.commentCount} />

                {!isPrivateProjectPost && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (!currentUser) {
                      toast({ title: "Create an account to hype", description: "Sign up to boost posts with credits." });
                      return;
                    }
                    handleHypeDialogChange(true);
                  }}
                  className="gap-2 rounded-full border border-transparent px-4 py-2 text-foreground/70 transition-all duration-200 hover:border-[hsla(326,71%,62%,0.32)] hover:bg-[hsla(245,70%,16%,0.55)] hover:text-foreground"
                >
                  <Coins className="h-4 w-4" />
                  <span className="text-xs">Hype</span>
                </Button>
                )}

                {/* Private-project posts stay inside the project: no sharing or boosting. */}
                {!isPrivateProjectPost && <ShareButton type="post" postId={post.id} variant="ghost" size="sm" />}

                {/* Extract payments button for walled post owner */}
                {isAuthor && post.walled && !post.walledCommunityUnlocked && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleExtractPayments}
                    disabled={isExtracting}
                    className="gap-2 rounded-full border border-transparent px-4 py-2 text-foreground/70 transition-all duration-200 hover:border-[hsla(174,59%,56%,0.32)] hover:bg-[hsla(245,70%,16%,0.55)] hover:text-foreground"
                  >
                    <Unlock className="h-4 w-4" />
                    <span className="text-xs">{isExtracting ? "Extracting…" : "Extract Payments"}</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Walled post unlock modal */}
      {currentUser && post.walled && !canView && (
        <WalledPostUnlockModal
          open={isUnlockModalOpen}
          onOpenChange={setIsUnlockModalOpen}
          post={post}
          userId={currentUser.id}
        />
      )}

      <Dialog open={isHypeDialogOpen} onOpenChange={handleHypeDialogChange}>
        <DialogContent className="max-w-md border-[hsla(174,59%,56%,0.28)] bg-[hsla(245,70%,8%,0.92)] backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold uppercase tracking-[0.2em] text-foreground">
              Choose your hype boost
            </DialogTitle>
            <DialogDescription className="text-sm text-foreground/70">
              Enter how many credits to invest. We'll preview how much loads onto the post and how much burns back into the network.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label
                htmlFor={`hype-amount-${post.id}`}
                className="text-sm font-semibold uppercase tracking-[0.2em] text-foreground"
              >
                Hype amount
              </Label>
              <div className="flex items-center gap-3">
                <Input
                  id={`hype-amount-${post.id}`}
                  type="number"
                  min={minHypeAmount}
                  max={maxHypeAmount}
                  step={1}
                  inputMode="numeric"
                  value={hypeAmountInput}
                  onChange={(event) => setHypeAmountInput(event.target.value)}
                  className="h-11 w-full rounded-xl border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,12%,0.55)] text-sm text-foreground placeholder:text-foreground/40 focus-visible:ring-[hsl(326,71%,62%)]"
                />
                <span className="text-xs font-semibold uppercase tracking-[0.25em] text-foreground/60">Credits</span>
              </div>
            </div>

            <p className="text-xs text-foreground/50">
              Choose any whole number between {minHypeAmount} and {maxHypeAmount} credits.
            </p>

            {hypeAmountError ? (
              <p className="text-xs font-medium text-[hsl(326,71%,62%)]">{hypeAmountError}</p>
            ) : null}

            <div className="rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,12%,0.55)] p-4 text-[0.7rem] text-foreground/70 shadow-[0_0_25px_hsla(326,71%,62%,0.12)]">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[hsl(326,71%,62%)]" />
                  Burned {hypePreview.burnAmount}
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[hsl(174,59%,56%)]" />
                  Post +{hypePreview.postLoadAmount}
                </div>
              </div>
              <p className="mt-3 rounded-lg bg-[hsla(245,70%,14%,0.65)] px-3 py-2 text-[0.7rem] text-foreground/60">
                {hypeAmount
                  ? `Preview: boosts discovery lanes by loading ${hypePreview.postLoadAmount} credits onto the post while respectfully burning ${hypePreview.burnAmount}.`
                  : "Enter a whole number to see how the hype splits between post load and burn."}
              </p>
            </div>
          </div>

          <DialogFooter className="mt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleHypeDialogChange(false)}
              className="border-[hsla(174,59%,56%,0.25)] text-foreground/70 hover:text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmHype}
              disabled={isHyping || !hypeAmount}
              className="gap-2 bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)]"
            >
              {isHyping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
              {isHyping ? "Sending..." : hypeAmount ? `Boost ${hypeAmount} credits` : "Boost credits"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
