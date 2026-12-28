// Shared type definitions

import type { IdentityProof } from "@/lib/p2p/identityProof";
import type { StreamBroadcastPhase, StreamVisibility } from "./streaming";

export interface User {
  id: string;
  username: string;
  displayName?: string;
  profile?: {
    bio?: string;
    avatarRef?: string;
    bannerRef?: string;
    location?: string;
    website?: string;
    links?: {
      github?: string;
      twitter?: string;
      custom?: { label: string; url: string }[];
    };
    stats?: {
      postCount: number;
      projectCount: number;
      joinedAt: string;
    };
    /** When the member last edited their own profile (ms). */
    editedAt?: number;
    /** Pictures filled in from the member's posts, on a device that has no edit of theirs. */
    fromPosts?: true;
  };
  publicKey: string;
  credits?: number;
  meta?: {
    createdAt: string;
  };
}

export interface Reaction {
  id?: string;
  userId: string;
  emoji: string; // Users may store multiple distinct emoji reactions
  createdAt: string;
}

export interface Notification {
  id: string;
  userId: string;
  type:
    | "reaction"
    | "comment"
    | "mention"
    | "follow"
    | "entanglement"
    | "recovery_ready"
    | "credits_received"
    | "badge_unlocked"
    | "wallet_deposit"
    | "bounty"
    | "moderation"
    | "app_update"
    | "system";
  triggeredBy: string;
  triggeredByName: string;
  postId?: string;
  commentId?: string;
  content?: string;
  emoji?: string;
  /** In-app route for system notices (e.g. recovery_ready → /settings#security). */
  link?: string;
  /** Short headline for system notices (credits, badges, deposits, system). */
  title?: string;
  /** Label for the `link` button, e.g. "Open wallet". */
  linkLabel?: string;
  /** Host-verified release counter for app-update actions. */
  appRelease?: number;
  read: boolean;
  createdAt: string;
}

export interface PostBadgeSnapshot {
  id: string;
  unlockedAt?: string | null;
}

export interface StreamPostMetadata {
  roomId: string;
  title: string;
  description?: string;
  /** False when only the streamer goes on stage; absent on older posts, which welcome guests. */
  allowGuests?: boolean;
  context: "profile" | "project";
  projectId?: string | null;
  visibility: StreamVisibility;
  broadcastState: StreamBroadcastPhase;
  promotedAt: string;
  recordingId?: string | null;
  summaryId?: string | null;
  endedAt?: string | null;
}

export interface MentionBinding {
  userId: string;
  username: string;
  discriminator?: string;
  startIndex: number;
  endIndex: number;
}

/**
 * Media carried by Media Coin (courier mode) instead of the torrent swarm.
 * Identity is the merkleRoot, never a coinId.
 */
export interface MediaCoinPostRef {
  merkleRoot: string;
  name: string;
  mime: string;
  size: number;
  mediaWidth?: number;
  mediaHeight?: number;
}

export interface Post {
  id: string;
  author: string;
  authorName?: string;
  authorAvatarRef?: string;
  authorBannerRef?: string;
  authorPeerId?: string;
  authorBadgeSnapshots?: PostBadgeSnapshot[];
  projectId?: string | null;
  type: "text" | "image" | "video" | "file" | "stream";
  content: string;
  mentions?: MentionBinding[];
  manifestIds?: string[];
  /** Media Coin attachments (posts whose media is above the torrent size). */
  mediaCoins?: MediaCoinPostRef[];
  /** Feed-only (never stored): authors of duplicate posts of the same Media Coin content. */
  _mediaSupporters?: string[];
  createdAt: string;
  editedAt?: string;
  nsfw?: boolean;
  likes?: number;
  reactions?: Reaction[];
  reactionTombstones?: Record<string, string>;
  commentCount?: number;
  tags?: string[];
  comments?: Comment[];
  stream?: StreamPostMetadata;
  signature?: string;
  signatureAlgorithm?: 'ed25519';
  signerPublicKey?: string;
  signedAt?: string;
  /** Storage-level origin flag: 'local' = created by this user, 'synced' = received from a peer */
  _origin?: 'local' | 'synced';
  /** Whether this post has been successfully broadcast to at least one mesh peer */
  _syncedToMesh?: boolean;
  /** If true, this post will never be broadcast to the mesh */
  _localOnly?: boolean;
  /** Made in (or received inside) this private cell; never leaves it for the main mesh */
  _cellScope?: string;
  /** The author's signature over what they wrote (`p2p/authorProof.ts`) */
  authorProof?: IdentityProof;
  /** Written in this private project: only its members receive it and it cannot be shared */
  _privateProject?: string;
  /** Author's node was not shy when posting, so Infinity may learn from it */
  infinityLearn?: boolean;
  /** Explicit long-form identity, persisted so blogs/books never downgrade on peers */
  blogClassification?: "post" | "blog" | "book";
  /** Sticky guard: once true with blog/book classification, keep long-form rendering */
  blogLocked?: boolean;
  /** Whether this post is behind an encrypted paywall */
  walled?: boolean;
  /** The SWARM coin ID serving this walled post's content */
  wallCoinId?: string;
  /** Token ID required to unlock */
  unlockCostTokenId?: string;
  /** Token ticker required to unlock */
  unlockCostTicker?: string;
  /** Token amount required to unlock */
  unlockCostAmount?: number;
  /** User IDs that have unlocked this post */
  unlockedBy?: string[];
  /** Whether the post has been community-unlocked via extraction */
  walledCommunityUnlocked?: boolean;
  /** Optional link back to a placed wall this post decorates (in-world post). */
  wallPlacementId?: string;
  /**
   * Set when an account merge re-attributed this post to `author`: the
   * retiring identity's signed `account_merged` attestation naming `author`
   * as its master, so any peer can verify the hand-over.
   */
  mergedFrom?: AccountMergedAttestation;
}

/**
 * Signed by the RETIRING identity key (P-256): "my account is merged into
 * `masterId`". `computeUserId(signerPublicKey)` must equal `retiringId`.
 */
export interface AccountMergedAttestation {
  type: "account_merged";
  version: 1;
  retiringId: string;
  masterId: string;
  timestamp: string;
  /** Ledger hand-over the retiring key signed off on. */
  transfers: {
    swarm: number;
    credits: number;
    mintme: number;
    txIds: string[];
  };
  signerPublicKey: string;
  signature: string;
}

export interface PostMetrics {
  postId: string;
  viewCount: number;
  viewTotal: number;
  creditTotal: number;
  creditCount: number;
  lastViewAt?: string;
  lastCreditAt?: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  postId: string;
  author: string;
  authorName?: string;
  authorAvatarRef?: string;
  text: string;
  mentions?: MentionBinding[];
  createdAt: string;
  parentId?: string;
  /** Author's node was not shy when commenting, so Infinity may learn from it */
  infinityLearn?: boolean;
  /** The author's signature over what they wrote (`p2p/authorProof.ts`) */
  authorProof?: IdentityProof;
  /** On a post in this private project: only its members receive it */
  _privateProject?: string;
  /** Written by a caretaker's bot: who answers for it, signed by them (`agents/agentVouch.ts`) */
  agent?: string;
}

export type HubPieceSection = "walls" | "doors" | "windows" | "roof" | "floor";

export type HubPieceKind =
  | "wall_short"
  | "wall_long"
  | "wall_half"
  | "door_single"
  | "door_double"
  | "window_square"
  | "window_wide"
  | "roof_flat"
  | "roof_gable"
  | "floor_2"
  | "floor_4";

export interface HubPiece {
  id: string;
  kind: HubPieceKind;
  section: HubPieceSection;
  position: [number, number, number];
  rotationY: number;
  placedBy: string;
  placedAt: number;
}

export interface HubBuild {
  pieces: HubPiece[];
}

export interface Project {
  id: string;
  name: string;
  description: string;
  owner: string;
  members: string[];
  feedIndex: string[];
  profile?: {
    bio?: string;
    avatarRef?: string;
    bannerRef?: string;
  };
  settings?: {
    visibility: "public" | "private";
    allowJoinRequests: boolean;
    /**
     * Who may start a live feed inside this project's brain hub.
     * Default: "owner-only" (back-compat with rows that lack the field).
     */
    liveFeedPolicy?: "owner-only" | "members-allowed";
  };
  tags?: string[];
  planner?: {
    milestones: Milestone[];
  };
  tasks?: Record<string, Task>;
  hubBuild?: HubBuild;
  /** The owner's signature over the project's details (`p2p/authorProof.ts`) */
  authorProof?: IdentityProof;
  meta: {
    createdAt: string;
    updatedAt: string;
  };
}

export interface Milestone {
  id: string;
  title: string;
  dueDate: string;
  owner?: string;
  description?: string;
  linkedTasks?: string[];
  projectId?: string;
  color?: string;
  completed: boolean;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: "backlog" | "in-progress" | "review" | "done";
  priority?: "low" | "medium" | "high" | "urgent";
  assignees?: string[];
  dueDate?: string;
  comments?: Comment[];
  projectId?: string;
  tags: string[];
  attachments: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface CreditTransaction {
  id: string;
  fromUserId: string;
  toUserId: string;
  amount: number;
  type: "tip" | "hype" | "earned_post" | "earned_hosting" | "transfer" | "achievement_reward" | "earned_achievement" | "earned_task";
  postId?: string;
  createdAt: string;
  meta?: {
    burn?: number;
    postLoad?: number;
    description?: string;
    achievementId?: string;
    achievementSlug?: string;
    achievementTitle?: string;
    reason?: string;
    commentId?: string;
    transactions?: number;
    megabytesHosted?: number;
    poolContribution?: number;
    wrapRequestId?: string;
  };
  /** The sender's signature (`p2p/creditProof.ts`). */
  proof?: IdentityProof;
  /**
   * Accounts whose balance in this browser has this entry in it; absent means
   * every account it names. Two accounts can share a browser, and an entry one
   * of them brought says nothing yet about the other's. Never leaves the device.
   */
  countedFor?: string[];
}

export interface CreditBalance {
  userId: string;
  balance: number;
  totalEarned: number;
  totalSpent: number;
  totalBurned: number;
  lastUpdated: string;
  /**
   * Phase C — Credits Held Until Mesh-Confirmed (Shell n=2).
   * Net delta accumulated while the mesh is offline. Drained into
   * `balance` (and broadcast) on the next online transition. Read by
   * `useCreditBalance` to surface a "+N pending sync" chip without
   * letting the user perceive an unconfirmed balance change.
   */
  pendingDelta?: number;
  /** Credits spent beyond what was held, as two devices apart can do. What comes in next repays it first. */
  owed?: number;
  /**
   * Per device of this account, the part of the balance its entries don't
   * explain (`creditAccount.ts`). Only that device writes its row, with a
   * higher `rev` each time. `ownRow` names this device's: it lives and is lost
   * with the record, so a browser that starts over never writes over the row
   * it had before.
   */
  ownRow?: string;
  rows?: Record<string, { v: number; rev: number }>;
}

export type AchievementCategory =
  | "node"
  | "content"
  | "social"
  | "scriptable";

export interface AchievementDefinition {
  id: string;
  slug: string;
  title: string;
  description: string;
  creditReward: number;
  qcmImpact: string;
  category: AchievementCategory;
  rarity?: "common" | "uncommon" | "rare" | "epic" | "legendary";
  isSecret?: boolean;
  createdAt?: string;
  updatedAt?: string;
  meta?: Record<string, unknown>;
}

export interface AchievementProgressRecord {
  id: string;
  userId: string;
  achievementId: string;
  unlocked: boolean;
  unlockedAt?: string;
  progress?: number;
  progressLabel?: string;
  lastUpdated: string;
  meta?: Record<string, unknown>;
  userAchievementKey?: string;
}

export interface QcmSeriesPoint {
  id: string;
  userId: string;
  series: string;
  value: number;
  recordedAt: string;
  delta?: number;
  source?: string;
  meta?: Record<string, unknown>;
  userSeriesKey?: string;
}

export type NodeMetricKind =
  | "uptimeMs"
  | "bytesUploaded"
  | "bytesDownloaded"
  | "relayCount"
  | "pingCount"
  | "connectionAttempts"
  | "successfulConnections"
  | "failedConnectionAttempts"
  | "rendezvousAttempts"
  | "rendezvousSuccesses"
  | "rendezvousFailures";

export interface NodeMetricAggregate {
  id: string;
  userId: string;
  metric: NodeMetricKind;
  bucket: string;
  total: number;
  firstRecordedAt: string;
  lastUpdatedAt: string;
  meta?: Record<string, unknown>;
}
