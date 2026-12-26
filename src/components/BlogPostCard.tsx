import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { BookOpen, ExternalLink, Loader2, Lock, MessageCircle, Pencil, Trash2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { deletePost } from "@/lib/posts";
import { Avatar } from "@/components/Avatar";
import {
  classifyPost,
  extractBlogBody,
  extractBlogTitle,
  extractFirstUrl,
  type BlogClassification,
} from "@/lib/blogging/awareness";
import { useCanViewWalledPost } from "@/hooks/useCanViewWalledPost";
import { useAuth } from "@/hooks/useAuth";
import type { Post } from "@/types";
import blogQuillIcon from "@/assets/blog-quill-icon.png";
import type { BlogHeroMedia } from "@/lib/blogging/heroMedia";
import { useBlogMedia } from "@/hooks/useBlogMedia";
import { ShareButton } from "@/components/ShareButton";
import { firstYoutubeVideoId, stripYoutubeLinks } from "@/lib/blogging/youtube";
import { BlogVideoHero } from "@/components/blogging/BlogVideoHero";
import { BlogMediaHero } from "@/components/blogging/BlogMediaHero";

interface BlogPostCardProps {
  post: Post;
}

/**
 * Blog-formatted card — replaces the standard PostCard layout
 * for posts classified as "blog" or "book" by the awareness system.
 * Respects walled post state — shows lock overlay instead of content preview.
 */
export function BlogPostCard({ post }: BlogPostCardProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [isDeleting, setIsDeleting] = useState(false);
  const awareness = useMemo(() => classifyPost(post), [post]);
  const title = useMemo(() => extractBlogTitle(post.content), [post.content]);
  const firstUrl = useMemo(() => extractFirstUrl(post.content), [post.content]);
  const isBook = awareness.classification === "book";
  const hasMedia = awareness.checks.hasMedia;

  const isWalled = post.walled === true && !post.walledCommunityUnlocked;
  const canView = useCanViewWalledPost(post, user?.id);
  const isWalledHidden = isWalled && !canView;

  const timeAgo = formatDistanceToNow(new Date(post.createdAt), { addSuffix: true });
  const wordCount = (post.content ?? "").split(/\s+/).filter(Boolean).length;
  const readMinutes = Math.max(1, Math.round(wordCount / 200));
  const isAuthor = Boolean(user?.id && user.id === post.author);

  const stop = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleEdit = (event: React.MouseEvent) => {
    stop(event);
    navigate(`/blog/${post.id}?edit=1`);
  };

  const handleDelete = async (event: React.MouseEvent) => {
    stop(event);
    if (!window.confirm("Delete this blog? This action cannot be undone.")) return;
    setIsDeleting(true);
    try {
      await deletePost(post.id);
      toast.success("Blog deleted");
      window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
    } catch (error) {
      console.error("Failed to delete blog:", error);
      toast.error("Delete failed", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // Excerpt: strip the title line and take the next ~280 chars
  const excerpt = useMemo(() => {
    if (isWalledHidden) return null;
    const rawBody = extractBlogBody(post.content).split("\n").join(" ").trim();
    const body = stripYoutubeLinks(rawBody);
    return body.length > 280 ? `${body.slice(0, 277)}…` : body;
  }, [post.content, isWalledHidden]);

  return (
    <Link to={`/blog/${post.id}`} className="block group">
      <Card className="overflow-hidden border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.82)] backdrop-blur-2xl transition-all duration-300 hover:border-[hsla(174,59%,56%,0.35)] hover:shadow-[0_20px_60px_hsla(326,71%,62%,0.12)]">
        {/* Hero area */}
        {isWalledHidden ? (
          <div className="relative flex h-40 items-center justify-center bg-gradient-to-br from-[hsla(326,71%,62%,0.15)] via-[hsla(245,70%,10%,0.7)] to-[hsla(174,59%,56%,0.12)]">
            <Lock className="h-12 w-12 text-[hsl(326,71%,62%)] opacity-60" />
            <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
          </div>
        ) : (
          <HeroSection
            post={post}
            hasMedia={hasMedia}
            firstUrl={firstUrl}
            classification={awareness.classification}
          />
        )}

        {/* Content */}
        <div className="space-y-4 p-5 md:p-6">
          {/* Classification badge + walled badge */}
          <div className="flex items-center gap-2">
            <Badge
              variant="secondary"
              className="rounded-lg border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.6)] text-[hsl(174,59%,76%)] text-[10px] uppercase tracking-[0.25em]"
            >
              {isBook ? "Book" : "Blog"}
            </Badge>
            {isWalledHidden && (
              <Badge
                variant="secondary"
                className="rounded-lg border-[hsla(326,71%,62%,0.25)] bg-[hsla(326,71%,62%,0.1)] text-[hsl(326,71%,62%)] text-[10px] uppercase tracking-[0.25em]"
              >
                <Lock className="mr-1 inline-block h-2.5 w-2.5" />
                {post.unlockCostAmount ?? "?"} {post.unlockCostTicker ?? "TOKEN"}
              </Badge>
            )}
            <span className="text-[10px] uppercase tracking-[0.2em] text-foreground/40">
              {readMinutes} min read
            </span>
          </div>

          {/* Title */}
          <h3 className="font-display text-lg leading-snug tracking-[0.08em] text-foreground group-hover:text-[hsl(174,59%,76%)] transition-colors md:text-xl">
            {title}
          </h3>

          {/* Excerpt or walled message */}
          {isWalledHidden ? (
            <p className="text-sm leading-relaxed text-[hsl(326,71%,62%)] opacity-80">
              This {isBook ? "book" : "blog"} is encrypted. Unlock to read the full content.
            </p>
          ) : excerpt ? (
            <p className="text-sm leading-relaxed text-foreground/60 line-clamp-3">
              {excerpt}
            </p>
          ) : null}

          {/* Footer */}
          <div className="flex items-center gap-3 border-t border-[hsla(174,59%,56%,0.1)] pt-4">
            <Avatar
              avatarRef={post.authorAvatarRef}
              username={post.authorName || post.author}
              size="sm"
              className="h-7 w-7"
            />
            <span className="text-xs font-display uppercase tracking-[0.2em] text-foreground/55">
              {post.authorName || post.author}
            </span>
            {(post.commentCount ?? 0) > 0 && (
              <span className="flex items-center gap-1 text-[10px] text-foreground/45">
                <MessageCircle className="h-3 w-3" />
                {post.commentCount}
              </span>
            )}
            <span className="ml-auto text-[10px] text-foreground/35">{timeAgo}</span>
            {!post._privateProject && (
              <div onClick={stop}>
                <ShareButton type="post" postId={post.id} variant="ghost" size="icon" />
              </div>
            )}
            {isAuthor && (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Edit blog"
                  onClick={handleEdit}
                  className="h-7 w-7 text-foreground/50 hover:text-foreground"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Delete blog"
                  disabled={isDeleting}
                  onClick={handleDelete}
                  className="h-7 w-7 text-destructive/70 hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>

          {isBook && !isWalledHidden && (
            <div className="rounded-xl border border-[hsla(326,71%,62%,0.2)] bg-[hsla(326,71%,62%,0.06)] px-4 py-3 text-xs text-[hsl(326,71%,62%)]">
              <BookOpen className="mr-2 inline-block h-3.5 w-3.5" />
              This book is torrent-wrapped — download via SWARM to read the full text.
            </div>
          )}
        </div>
      </Card>
    </Link>
  );
}
// ── Hero sub-component ───────────────────────────────────────────

function HeroSection({
  post,
  hasMedia,
  firstUrl,
  classification,
}: {
  post: Post;
  hasMedia: boolean;
  firstUrl: string | null;
  classification: BlogClassification;
}) {
  const { media, loading } = useBlogMedia(post.manifestIds, hasMedia);
  const youtubeId = useMemo(() => firstYoutubeVideoId(post.content ?? ""), [post.content]);
  const hero = media[0] ?? null;

  // Several pictures or clips: show them all as a grid
  if (media.length > 1) {
    return <MediaGrid media={media} />;
  }

  // Decrypted hero media loaded successfully
  if (hero) {
    return (
      <div
        className="relative h-56 overflow-hidden"
        onClick={hero.kind === "video" ? (event) => {
          event.preventDefault();
          event.stopPropagation();
        } : undefined}
      >
        <BlogMediaHero
          hero={hero}
          compact
          className={
            hero.kind === "video"
              ? "h-full w-full bg-black object-contain"
              : "h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          }
        />
        <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
      </div>
    );
  }

  // Media exists but still loading
  if (hasMedia && loading) {
    return (
      <div className="relative flex h-40 items-center justify-center bg-gradient-to-br from-[hsla(326,71%,62%,0.2)] via-[hsla(245,70%,12%,0.6)] to-[hsla(174,59%,56%,0.2)]">
        <Loader2 className="h-8 w-8 animate-spin text-foreground/40" />
        <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
      </div>
    );
  }

  // Media exists but failed to decrypt — gradient with quill
  if (hasMedia) {
    return (
      <div className="relative h-40 bg-gradient-to-br from-[hsla(326,71%,62%,0.2)] via-[hsla(245,70%,12%,0.6)] to-[hsla(174,59%,56%,0.2)]">
        <div className="absolute inset-0 flex items-center justify-center opacity-30">
          <img src={blogQuillIcon} alt="" className="h-16 w-16 object-contain" aria-hidden />
        </div>
        <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
      </div>
    );
  }

  // Playable YouTube banner when no decrypted image hero is available.
  if (youtubeId) {
    return (
      <div
        className="relative"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <BlogVideoHero videoId={youtubeId} />
      </div>
    );
  }

  if (firstUrl) {
    return (
      <div className="relative flex h-40 items-center justify-center bg-gradient-to-br from-[hsla(245,70%,14%,0.8)] to-[hsla(174,59%,56%,0.08)]">
        <div className="flex flex-col items-center gap-2 opacity-60">
          <ExternalLink className="h-8 w-8 text-[hsl(174,59%,56%)]" />
          <span className="max-w-[240px] truncate text-[10px] uppercase tracking-[0.15em] text-foreground/40">
            {firstUrl}
          </span>
        </div>
        <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
      </div>
    );
  }

  // Fallback: custom quill icon
  return (
    <div className="relative flex h-40 items-center justify-center bg-gradient-to-br from-[hsla(326,71%,62%,0.15)] via-[hsla(245,70%,10%,0.7)] to-[hsla(174,59%,56%,0.12)]">
      <img
        src={blogQuillIcon}
        alt={classification === "book" ? "Book" : "Blog"}
        className="h-20 w-20 object-contain drop-shadow-[0_0_24px_hsla(326,71%,62%,0.4)]"
      />
      <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
    </div>
  );
}

// ── Multi-media grid ─────────────────────────────────────────────

function MediaGrid({ media }: { media: BlogHeroMedia[] }) {
  const shown = media.slice(0, 4);
  const extra = media.length - shown.length;
  const tall = shown.length === 3;

  return (
    <div className="relative grid h-56 grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden">
      {shown.map((item, index) => {
        const span =
          shown.length === 2 || (tall && index === 0) ? "row-span-2" : "";
        const isVideo = item.kind === "video";
        return (
          <div
            key={item.url}
            className={`relative overflow-hidden ${span}`}
            onClick={isVideo ? (event) => {
              event.preventDefault();
              event.stopPropagation();
            } : undefined}
          >
            <BlogMediaHero
              hero={item}
              compact
              className={
                isVideo
                  ? "h-full w-full bg-black object-contain"
                  : "h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              }
            />
            {extra > 0 && index === shown.length - 1 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50 text-lg font-display text-white">
                +{extra}
              </div>
            )}
          </div>
        );
      })}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[hsla(245,70%,8%,0.95)] to-transparent" />
    </div>
  );
}
