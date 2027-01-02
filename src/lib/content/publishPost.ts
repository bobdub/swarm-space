/**
 * Publishing a finished post: sign, store, record, send, reward.
 *
 * Shared by the post composer and anything else that writes a post for the
 * signed-in member (the Calendar), so a private project's or cell's post
 * keeps the same limits wherever it was written.
 */
import { assertMayAct } from "@/lib/agents/citizenship/mayAct";
import type { Post, PostBadgeSnapshot } from "@/types";
import type { UserMeta } from "@/lib/auth";
import { put } from "@/lib/store";
import { addPostToProject } from "@/lib/projects";
import { awardPostCredits } from "@/lib/credits";
import { evaluateAchievementEvent } from "@/lib/achievements";
import { listUserAchievementProgress } from "@/lib/achievementsStore";
import { signPost } from "@/lib/p2p/replication";
import { signAuthored } from "@/lib/p2p/authorProof";
import { applyBlogIdentity } from "@/lib/blogging/awareness";
import { containsEntityMention, mentionNotificationRecipients } from "@/lib/mentions";
import { createNotification } from "@/lib/notifications";

type AuthorFields = Pick<
  Post,
  "author" | "authorName" | "authorAvatarRef" | "authorBannerRef" | "authorPeerId" | "authorBadgeSnapshots"
>;

/** Who wrote it, as every post carries it. */
export async function postAuthorFields(user: UserMeta): Promise<AuthorFields> {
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
    console.warn("[publishPost] Failed to snapshot badges for post", error);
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

  return {
    author: user.id,
    authorName: user.displayName || user.username,
    authorAvatarRef: user.profile?.avatarRef,
    authorBannerRef: user.profile?.bannerRef,
    authorPeerId,
    authorBadgeSnapshots: badgeSnapshots,
  };
}

/** Broadcast a stored, signed post through whichever network mode is online. */
export async function sendToMesh(post: Post): Promise<void> {
  try {
    const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
    const { cellAllowsMeshBroadcast } = await import('@/lib/p2p/userCell');
    const sm = getSwarmMeshStandalone();
    // Inside a private cell the post stays in the cell (sync boundary).
    if (sm.getPhase() === 'online' && cellAllowsMeshBroadcast()) {
      sm.broadcastNewPost(post as unknown as Record<string, unknown>);
    }
  } catch { /* non-critical */ }
  try {
    const { getStandaloneBuilderMode } = await import('@/lib/p2p/builderMode.standalone-archived');
    const bm = getStandaloneBuilderMode();
    if (bm.getPhase() === 'online') {
      bm.broadcastNewPost(post as unknown as Record<string, unknown>);
    }
  } catch { /* non-critical */ }
}

/** Notify everybody a post or comment mentions, here and over the mesh. */
export async function tellMentioned(item: Pick<Post, 'id' | 'author' | 'mentions' | '_privateProject'>, authorName: string, commentOn?: string): Promise<void> {
  const about = commentOn
    ? { postId: commentOn, content: 'mentioned you in a comment' }
    : { postId: item.id, content: 'mentioned you in a post' };
  try {
    for (const recipient of mentionNotificationRecipients(item.mentions ?? [], item.author)) {
      await createNotification({
        userId: recipient,
        type: 'mention',
        triggeredBy: item.author,
        triggeredByName: authorName,
        ...about,
        ...(commentOn && { commentId: item.id }),
      });
      // Relay mention-alert via swarm for offline peers (never for a
      // private-project post: members receive the post itself).
      if (!item._privateProject) try {
        const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
        getSwarmMeshStandalone().broadcastMentionAlert({
          targetUserId: recipient, triggeredBy: item.author, triggeredByName: authorName, ...about,
        });
      } catch { /* swarm not available */ }
    }
  } catch { /* non-critical */ }
}

export interface PublishPostOptions {
  user: UserMeta;
  /** The private project the post stays inside: never on the chain or the open mesh. */
  privateProjectId?: string | null;
  broadcastPost: (post: Post) => void;
  announceContent: (id: string) => void;
  /** Runs once the post is stored on this device. */
  onStored?: () => void | Promise<void>;
  /** Last change to the stored post before peers get it. */
  beforeBroadcast?: (post: Post) => Promise<Post>;
}

export async function publishPost(post: Post, options: PublishPostOptions): Promise<Post> {
  await assertMayAct();
  const { user, privateProjectId = null, broadcastPost, announceContent, onStored, beforeBroadcast } = options;
  const { content } = post;
  const manifestIds = post.manifestIds ?? [];

  let signedPost = await signAuthored("post", await signPost(applyBlogIdentity(post)));
  if (privateProjectId) signedPost = { ...signedPost, _privateProject: privateProjectId };
  // Posts made inside a private cell are scoped to it, so the main mesh
  // never loads, advertises or serves them later.
  const { privateCellScope } = await import('@/lib/p2p/userCell');
  const cellScope = privateCellScope();
  if (cellScope) signedPost = { ...signedPost, _cellScope: cellScope };

  await put("posts", signedPost);
  await onStored?.();
  void import("@/lib/blockchain/contentPayload").then((m) => m.packLocalContent(user.id));

  if (beforeBroadcast) signedPost = await beforeBroadcast(signedPost);

  // Record post to blockchain (NFT wrapping)
  try {
    // The chain is public: private-project posts are never recorded on it.
    if (!privateProjectId) {
      const { recordPostToBlockchain } = await import("@/lib/blockchain/blockchainRecorder");
      await recordPostToBlockchain(signedPost.id, user.id, content, manifestIds);
    }
  } catch (error) {
    console.error("[publishPost] Failed to record post to blockchain:", error);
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
      console.log("[publishPost] Post wrapped as NFT on Builder Mode chain");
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

  await sendToMesh(signedPost);

  // Trigger entity voice evaluation for the new post
  try {
    const forceEntity = containsEntityMention(content);
    if (!privateProjectId) window.dispatchEvent(new CustomEvent('p2p-entity-voice-evaluate', { 
      detail: { ...signedPost, _forceEntityReply: forceEntity }
    }));
  } catch { /* non-critical */ }

  await tellMentioned(signedPost, user.displayName || user.username);

  if (!privateProjectId) {
    manifestIds.forEach((manifestId) => {
      announceContent(manifestId);
    });
  }

  if (post.projectId) {
    await addPostToProject(post.projectId, signedPost.id);
  }

  await awardPostCredits(signedPost.id, user.id);

  await evaluateAchievementEvent({
    type: "post:created",
    userId: user.id,
    post: signedPost,
  }).catch((error) => {
    console.warn("[publishPost] Failed to evaluate achievements", error);
  });

  return signedPost;
}
