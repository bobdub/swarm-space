// Swarm-Space Blockchain Core Types

import { NETWORK } from "@/lib/blockchain/network";

export interface SwarmBlock {
  index: number;
  timestamp: string;
  transactions: SwarmTransaction[];
  /** On the genesis of every chain except SWARM: which chain this is. */
  network?: { chainId: string; name: string; ticker: string; salt?: string };
  previousHash: string;
  hash: string;
  nonce: number;
  difficulty: number;
  miner?: string;
  merkleRoot: string;
  /** Header v2 (see blockHeader.ts). Absent on legacy blocks. */
  version?: number;
  /** Mesh epoch: increases by one after a gap longer than the epoch gap. */
  epoch?: number;
  /** Cadence beat: floor(mesh time / cadence spacing). */
  tick?: number;
  /** Who produced the block: identity public key and the user ID derived from it. */
  producer?: { userId: string; publicKey: string };
  /** The producer's clock session (a new one per app start). */
  clockSession?: string;
  /** Producer's signature over the block hash. Not part of the hash. */
  producerSignature?: string;
  /** Signed agreements with the parent block, recorded from the new-rules cutoff (see witnesses.ts). */
  witnesses?: import("./endorsements").Endorsement[];
  /** Digest of `witnesses`, hashed with the header so the record can't be swapped. */
  witnessRoot?: string;
  /** Cromo braid this block anchors (cromo/cromoLineage.ts). Advisory, not hashed; peers trust it only against their own braids. */
  cromoAnchor?: import("./cromo/cromoLineage").CromoBlockAnchor;
}

export type TransactionType = 
  | "wallet_tip"
  | "token_transfer"
  | "token_mint"
  | "token_burn"
  | "nft_mint"
  | "nft_transfer"
  | "nft_burn"
  | "achievement_wrap"
  | "badge_wrap"
  | "reward_claim"
  | "mining_reward"
  | "legacy_reward_claim"
  | "profile_token_deploy"
  | "creator_token_deploy"
  | "coin_deploy"
  | "pool_donate"
  | "credit_lock"
  | "credit_sync"
  | "cross_chain_swap"
  | "token_wrap"
  | "token_extract"
  | "post_lock"
  | "post_unlock"
  | "post_extract_payments"
  | "creator_token_buy"
  | "creator_token_sell"
  | "creator_token_earnings_withdraw"
  | "creator_vault_split"
  | "coin_market_list"
  | "coin_market_reserve"
  | "coin_market_confirm_payment"
  | "mintme_community_payout"
  | "coin_market_settle"
  | "coin_market_cancel"
  | "coin_market_dispute"
  | "coin_transfer"
  | "wallet_link"
  | "wallet_unlink"
  | "external_deposit"
  | "external_withdraw"
  | "external_reconcile"
  | "custom_token_transfer"
  /** Cell chains only (cellChain/): a signed member-list record. */
  | "cell_roster"
  /** Cell chains only (cellChain/): a signed transfer of the cell's coin between members. */
  | "cell_transfer";

export interface SwarmTransaction {
  id: string;
  type: TransactionType;
  from: string;
  to: string;
  amount?: number;
  tokenId?: string;
  nftData?: NFTMetadata;
  timestamp: string;
  signature: string;
  publicKey: string;
  nonce: number;
  fee: number;
  meta?: Record<string, unknown>;
  /** Which blockchain this transaction belongs to. Defaults to this build's own chain. */
  chainId?: string;
}

export interface NFTMetadata {
  tokenId: string;
  name: string;
  description: string;
  image?: string;
  mediaManifestId?: string;
  mediaMime?: string;
  mediaName?: string;
  attributes: NFTAttribute[];
  achievementId?: string;
  badgeId?: string;
  rarity?: string;
  mintedAt: string;
  minter: string;
}

export interface NFTAttribute {
  trait_type: string;
  value: string | number;
  display_type?: "number" | "boost_number" | "boost_percentage" | "date";
}

export interface SwarmTokenBalance {
  address: string;
  balance: number;
  locked: number;
  available: number;
  nfts: string[];
  lastUpdated: string;
}

export interface MiningSession {
  id: string;
  userId: string;
  startedAt: string;
  endedAt?: string;
  blocksFound: number;
  totalReward: number;
  hashRate: number;
  status: "active" | "paused" | "completed";
}

/**
 * Creator Token — one per account, max 10,000 supply.
 * Tied to the user's identity on the SWARM blockchain.
 */
export interface CreatorToken {
  tokenId: string;
  userId: string;
  name: string;
  ticker: string;
  supply: number;
  maxSupply: number;
  deployedAt: string;
  contractAddress?: string;
  description?: string;
  image?: string;
  /** Wide banner image (data URL) shown on the creator market header. */
  banner?: string;
  /** When the creator market was permanently closed. Redeployment is blocked. */
  closedAt?: string;
  /** Reason for closure (creator-provided or "market_dissolved"). */
  closureReason?: string;
}

/** @deprecated Use CreatorToken — kept for backward compatibility */
export type ProfileToken = CreatorToken;

/**
 * Deployed Coin — a user-created sub-chain cross-linked to SWARM.
 * Costs 10,000 SWARM to deploy:
 *   - 5,000 locked as liquidity (gives the coin intrinsic floor value)
 *   - 5,000 sent to the community pool
 */
export interface DeployedCoin {
  coinId: string;
  deployerUserId: string;
  chainName: string;
  ticker: string;
  projectGoal: string;
  totalSupply: number;
  maxSupply: number;
  deployedAt: string;
  deploymentTxId: string;
  status: "active" | "paused" | "retired";
  /** Cross-chain bridge back to SWARM */
  bridgeAddress: string;
  /** SWARM locked as liquidity backing — gives the coin floor value */
  lockedLiquidity: number;
  /** Members in this browser who added someone else's chain to their wallet. This device's own note: not in a shared card or sent to other devices. */
  addedBy?: string[];
}

export interface CrossChainBridge {
  id: string;
  sourceChain: "swarm-space" | "ethereum" | "polygon" | "bsc" | "custom" | string;
  targetChain: "swarm-space" | "ethereum" | "polygon" | "bsc" | "custom" | string;
  tokenAddress?: string;
  bridgeContract?: string;
  status: "active" | "pending" | "completed" | "failed";
  amount: number;
  fee: number;
  timestamp: string;
}

export interface BlockchainConfig {
  name: string;
  ticker: string;
  decimals: 18;
  blockTime: number;
  difficulty: number;
  miningReward: number;
  halvingInterval: number;
  maxSupply: number;
  genesisTimestamp: string;
}

export interface ChainState {
  chain: SwarmBlock[];
  pendingTransactions: SwarmTransaction[];
  difficulty: number;
  miningReward: number;
  totalSupply: number;
  circulatingSupply: number;
  lastBlockTime: string;
  /** When this state was written (ms). Lets a load pick the newer of two copies. */
  savedAt?: number;
  /** Set on load when blocks came from per-block records: how many were stored. */
  storedLength?: number;
}

// ── Economics Constants ────────────────────────────────────────────────

/** 100 credits lock into 1 SWARM token via the community pool */
export const CREDIT_TO_SWARM_RATIO = 100;

/** Creator token max supply per account */
export const CREATOR_TOKEN_MAX_SUPPLY = 10_000;

/** Creator deployment price in Credits (alternative to SWARM). */
export const CREATOR_TOKEN_DEPLOY_COST = 10_000;

/** Equivalent Creator deployment price at 100 Credits per SWARM. */
export const CREATOR_TOKEN_SWARM_DEPLOY_COST = CREATOR_TOKEN_DEPLOY_COST / CREDIT_TO_SWARM_RATIO;

/**
 * Fraction of a Creator Token's max supply that is unlocked and marketable at
 * deployment. The remaining share unlocks gradually as the creator earns credits
 * (see `profileTokenUnlock.ts`). Used to align market availability with supply.
 */
export const CREATOR_TOKEN_INITIAL_UNLOCK_FRACTION = 0.4;

/**
 * Number of tokens the vault seeds to the creator on deployment as the first
 * "sale", backed by the 50 SWARM deployment fee.
 */
export const CREATOR_TOKEN_INITIAL_CREATOR_SEED = 100;

// ── Creator Vault Constants ────────────────────────────────────────────
/** Fraction of each purchase routed to the buyback reserve (liquid) */
export const CREATOR_VAULT_BUYBACK_SHARE = 0.40;
/** Preferred alias for the 40% bucket (Open Market / liquid liquidity). */
export const CREATOR_VAULT_OPEN_MARKET_SHARE = CREATOR_VAULT_BUYBACK_SHARE;
/** Fraction routed to the protected stability floor */
export const CREATOR_VAULT_STABILITY_SHARE = 0.40;
/** Fraction routed to withdrawable creator earnings */
export const CREATOR_VAULT_CREATOR_SHARE = 0.15;
/** Fraction routed to the SWARM community pool */
export const CREATOR_VAULT_COMMUNITY_SHARE = 0.05;

/** Bonding-curve base price (SWARM per token) */
export const CREATOR_TOKEN_BASE_PRICE = 0.1;
/** Bonding-curve slope */
export const CREATOR_TOKEN_PRICE_SLOPE = 0.001;

/** Fraction of totalDeposited that must remain in buyback reserve at all times */
export const CREATOR_VAULT_HARD_FLOOR = 0.05;

/**
 * Buyback ladder tiers. Each unlocks a share of the buyback reserve.
 * A tier is "active" when buybackReserve / max(totalDeposited, ε) crosses its threshold.
 */
export const CREATOR_BUYBACK_LADDER: Array<{
  tier: number;
  label: string;
  threshold: number; // reserve/totalDeposited ratio required
  unlockShare: number; // portion of reserve spendable per sell
}> = [
  { tier: 1, label: "Baseline", threshold: 0.05, unlockShare: 0.10 },
  { tier: 2, label: "Rising", threshold: 0.15, unlockShare: 0.25 },
  { tier: 3, label: "Strong", threshold: 0.25, unlockShare: 0.45 },
  { tier: 4, label: "High", threshold: 0.35, unlockShare: 0.70 },
  { tier: 5, label: "Maximum", threshold: 0.45, unlockShare: 0.90 },
];

/**
 * Creator Vault — backs a Creator Token's marketplace.
 * Every purchase splits 40/40/15/5 into these buckets.
 */
export interface CreatorVault {
  tokenId: string;
  creatorUserId: string;
  buybackReserve: number;      // 40% — liquid, funds buybacks
  stabilityFloor: number;      // 40% — protected, never spent
  creatorEarnings: number;     // 15% — withdrawable by creator
  communityContributed: number;// 5% — forwarded to community pool (display only)
  /** Proven community SWARM released from custody; legacy earmarks remain backed. */
  communityForwarded?: number;
  totalDeposited: number;      // lifetime SWARM in
  lifetimeBuybacks: number;    // lifetime SWARM paid out via sell-back
  circulatingSupply: number;   // tokens purchased − tokens sold back
  currentTier: number;         // 0 (none) … 5
  /** Backing still held in Credits, until the Market Vault releases SWARM for them. Priced, never paid out. */
  creditBacking?: number;
  /** Tokens the SWARM Market holds. A sale is priced as if they had been sold first. */
  marketHeld?: number;
  updatedAt: string;
  /** Marked true when the market is closed; blocks buy/sell/list. */
  closed?: boolean;
  /** ISO closure timestamp. */
  closedAt?: string;
}
/** Coin deployment cost in SWARM */
export const COIN_DEPLOY_COST = 10_000;

/** Half of coin deployment cost is locked as liquidity backing */
export const COIN_LIQUIDITY_LOCK = 5_000;

/** Half of coin deployment cost goes to the community pool */
export const COIN_POOL_CONTRIBUTION = 5_000;

/** Value ratio of a sub-chain coin to SWARM (2:1), used to price walled-post unlocks. Trading itself runs through the Market. */
export const SWAP_RATIO_TO_SWARM = 2;

/** Creator tokens swap 1:1 with credits, 10:1 for SWARM */
export const TOKEN_TO_CREDIT_RATIO = 1;
export const TOKEN_TO_SWARM_RATIO = 10;

/** Pool must hold requestedAmount + 1 SWARM for token→SWARM swaps */
export const POOL_SURPLUS_REQUIREMENT = 1;

/** Network pool mining tax (5%) — also seeds empty coins into pool */
export const POOL_MINING_TAX = 0.05;

// ── Coin Market — real-currency P2P sales of mined SWARM coins ─────────

export type CoinMarketCurrency = "ETH" | "BTC" | "MINTME";

export type CoinListingStatus =
  | "open"
  | "reserved"
  | "paid"
  | "settled"
  | "cancelled"
  | "disputed";

export interface CoinListing {
  listingId: string;
  sellerId: string;
  coinId: string;
  /** Market asset being sold. Undefined means legacy mined-coin listing. */
  assetType?: "swarm" | "coin";
  /** Coin listings: hollow SWARM vs Creator Proof weighted coin (separate market asset). */
  assetClass?: "swarm-hollow" | "swarm-weighted";
  /** Amount of wallet SWARM held in market escrow for amount-based listings. */
  swarmAmount?: number;
  askAmount: number;
  askCurrency: CoinMarketCurrency;
  /**
   * Legacy external payout address. Optional in the app-wallet flow — proceeds
   * now credit the seller's in-app wallet.
   */
  receivingAddress?: string;
  memo?: string;
  status: CoinListingStatus;
  buyerId?: string;
  paymentTxHash?: string;
  reservedAt?: string;
  paidAt?: string;
  settledAt?: string;
  tier: number;
  createdAt: string;
  updatedAt: string;
}

/** Coin Market tier gates keyed on synced community-pool balance. */
export const COIN_MARKET_TIERS: Array<{
  tier: number;
  label: string;
  poolMinimum: number;
  maxOpenListings: number;
}> = [
  { tier: 1, label: "Seed",     poolMinimum: 0,      maxOpenListings: 1 },
  { tier: 2, label: "Growing",  poolMinimum: 100,    maxOpenListings: 5 },
  { tier: 3, label: "Active",   poolMinimum: 500,    maxOpenListings: 25 },
  { tier: 4, label: "Vibrant",  poolMinimum: 2_500,  maxOpenListings: 100 },
  { tier: 5, label: "Open",     poolMinimum: 10_000, maxOpenListings: Infinity },
];

// ── Literal Wrap Constants ─────────────────────────────────────────────

/** Maximum metadata weight a single SWARM coin can carry */
export const COIN_MAX_WEIGHT = 100;

/** Weight cost per token unit wrapped */
export const TOKEN_WEIGHT_UNIT = 1;

/** Fixed metadata overhead per wrap operation */
export const WRAP_METADATA_OVERHEAD = 5;

// ── Walled Post Constants ──────────────────────────────────────────────

/** SWARM coins required to lock a post behind an encrypted wall */
export const WALLED_POST_SWARM_FEE = 5;

/** Number of coins used to wrap the post content metadata */
export const WALLED_POST_CONTENT_COIN_COUNT = 1;

/** Remaining coins sent to the community pool */
export const WALLED_POST_POOL_COINS = 4;

/**
 * Walled Post Lock — represents a post locked behind an encrypted paywall.
 * The content metadata is wrapped inside a SWARM coin; viewers pay tokens to unlock.
 */
export interface WalledPostLock {
  postId: string;
  coinId: string;
  creatorId: string;
  unlockCostTokenId: string;
  unlockCostTicker: string;
  unlockCostAmount: number;
  lockedManifestIds: string[];
  lockedContentHash: string;
  extractionNeeded: boolean;
  createdAt: string;
}

// ── SwarmCoin — Mined-Only Coin Model ──────────────────────────────────

/**
 * Represents a SWARM coin that exists ONLY through mining.
 * Coins are never minted — only mined via CREATOR Proof.
 * Tokens (minted items) can be wrapped inside coins as metadata payloads.
 */
export interface SwarmCoin {
  coinId: string;
  /** Current wrapped payload weight (0 = empty coin) */
  weight: number;
  /** Maximum payload capacity */
  maxWeight: number;
  /** Token payloads currently wrapped inside this coin */
  wrappedTokens: WrappedTokenPayload[];
  /** Who currently holds this coin */
  ownerId: string;
  /** Whether the coin is in the community pool or a user's wallet */
  status: "pool" | "wallet" | "vaulted";
  /** Temporarily tagged during shuffle selection to avoid re-checking */
  checkedForWrap?: boolean;
  /** When this coin was mined */
  minedAt: string;
  /** The block in which this coin was mined */
  minedInBlock?: number;
  /** Cromo epoch this hollow coin was created in (label only; never moves custody). */
  lineage?: import("./cromo/cromoLineage").CromoLineage;
  // ── Weighted-Coin UQRC Lifecycle (scaffold) ──────────────────────────
  // SCAFFOLD STAGE — fields are optional so existing coins remain valid.
  // The 4 Hz fill scheduler and seal pipeline land in a follow-up patch;
  // for now these fields are read by UI and written by the binding API
  // only. See docs/WEIGHTED_COINS_UQRC.md for the full state machine.
  /** UQRC lifecycle phase. Absent ⇒ legacy coin (treat as `pool`/`sealed`). */
  fillState?: "pool" | "bound" | "filling" | "sealed" | "spent";
  /** Normalized fill progress in [0,1] driven by accrued field stress. */
  fill?: number;
  /** First-artifact NFT bound to this coin — the immutable seed. */
  firstArtifactNftId?: string;
  /** Cumulative ‖[D_μ,D_ν]‖ + entropy gradient sampled into this coin. */
  stressAccrued?: number;
  /** ISO timestamp at which the coin crystallized (fill ≥ 1, immutable). */
  sealedAt?: string;
  /** Explicit Creator Proof tag stamped at seal; only tagged coins are weighted. */
  creatorProof?: { version: 1; sealedAt: string; payloadBytes?: number; merkleRoot?: string;
    tier?: "basic" | "rare" | "legendary"; capacityBytes?: number };
  /** Crafted chemical payload — atoms condensed into the coin via the Forge. */
  wrappedChemicals?: { symbol: string; count: number }[];
  /** Sealed chat transcript — wrapped by "Save History" in Brain chat. */
  wrappedChat?: WrappedChatPayload;
  /** A saved RolePlay game, sealed by its Dragon-Master's Save game. */
  wrappedGame?: WrappedGamePayload;
  /** Infinity's crystallized 2–3 paragraph reflection, engraved into a pool coin. */
  wrappedReflection?: WrappedReflectionPayload;
  // ── Media Coin flavor (Sync Vault container) ─────────────────────────
  /** When set to "media", this coin is a Sync Vault container and is
   *  excluded from the fungible pool, the market, the lab smelter, and
   *  the wallet UI. Absent ⇒ regular fungible SWARM coin. */
  kind?: "fungible" | "media";
  /** Content payload entries loaded into this coin (posts/comments). */
  payloadEntries?: CoinPayloadEntry[];
  /** Media coin: bytes currently engraved into this container. */
  sealBytes?: number;
  /** Last actual content append; idle sealing never resets this on reads. */
  lastPayloadLoadAt?: string;
  /** Media coin: cap after which the coin auto-seals (~100 MiB). */
  mediaCapacityBytes?: number;
  /** Media coin: engraved delivery targets — filled on wrap. */
  mediaTargets?: { peerId: string; contentHashes: string[] }[];
  /**
   * Media coin wrapper role; assist coins only help close oversized seals.
   * "courier" carries Media Coin content its owner minted; "support" is a
   * Support Coin re-engraving someone's content (both by merkleRoot).
   */
  mediaRole?: "primary" | "seal-assist" | "courier" | "support";
  /** Media Coin content identity this coin carries (never the coinId). */
  mediaContentRoot?: string;
  /** Display/courier lineage, not a proof of ownership or content identity. */
  mediaOriginalCoinId?: string;
  mediaParentCoinId?: string;
  /**
   * Set while a Media Coin reservation waits for its content (a large file
   * being minted): when it was made and the coin's fields before it, so an
   * interrupted reservation (tab closed mid-pack) can be given back.
   */
  mediaReservation?: { at: number; prev: Partial<SwarmCoin> };
  /** Assist coin breadcrumb back to the primary wrapper coin. */
  mediaPrimaryCoinId?: string;
  /** Primary wrapper breadcrumb to any seal-assist wallet coins. */
  mediaAssistCoinIds?: string[];
  // ── Vault Transfer Protocol ──────────────────────────────────────────
  /** Deterministic vault address this coin was transferred into. */
  vaultAddress?: string;
  /** Locked coins can never be spent, transferred, withdrawn, or modified. */
  locked?: boolean;
  /** An entity's founding promise. A coin that carries one never changes again (`agents/citizenship`). */
  citizenship?: import("@/lib/agents/citizenship/promise").CitizenshipRecord;
  /** Append-only custody trail of on-chain transfers for this coin. */
  custodyChain?: { at: string; from: string; to: string; reason: string }[];
}

// ── Media Coin Constants ───────────────────────────────────────────────

/** Bytes a media coin can hold before it auto-seals. Hard cap = 500 MiB. */
export const MEDIA_COIN_CAPACITY_BYTES = 500 * 1024 * 1024;
/** Fill fraction at which sealing kicks in (≈350 MiB of 500 MiB). */
export const MEDIA_COIN_SEAL_FRACTION = 0.7;
/** Fill fraction where the UI flags a coin as "approaching seal" (≈300 MiB). */
export const MEDIA_COIN_APPROACHING_FRACTION = 0.6;
/** SWARM required to wrap a sealed media coin (also requires a free wallet coin). */
export const MEDIA_COIN_WRAP_FEE = 1;
/** Cooldown between wrap attempts when the user is short. */
export const MEDIA_COIN_WRAP_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Token payload embedded inside a SWARM coin via Literal Wrap.
 * Tokens are always minted items — never coins.
 */
export interface WrappedTokenPayload {
  tokenId: string;
  ticker: string;
  amount: number;
  wrappedAt: string;
  wrappedBy: string;
  /** Original creator of the token — used for attribution on extraction */
  creatorUserId?: string;
}

/**
 * Chat transcript sealed inside a mined SWARM coin via "Save History".
 * The coin stays in the saver's wallet — history is owned, not spent.
 */
export interface WrappedChatPayload {
  roomId: string;
  savedAt: string;
  savedBy: string;
  messageCount: number;
  participants: string[];
  messages: { author: string; text: string; ts: number }[];
}

/** A saved RolePlay game sealed inside a mined SWARM coin of the Dragon-Master who saved it (`roleplay/saveCoin.ts`). */
export interface WrappedGamePayload {
  gameId: string;
  /** When it was saved, on the network clock. */
  savedAt: number;
  savedBy: string;
  /** SHA-256 of the save, as the chain's entry records it. */
  hash: string;
  /** Accounts of the players at the table. */
  players: string[];
  /** The save itself; read it with `readSave`. */
  save: unknown;
}

export interface WrappedReflectionPayload {
  paragraphs: string[];
  topics: string[];
  /** Weakest phase continuity ΔΦ across the reflection's paragraph boundaries. */
  continuity: number;
  /** Infinity's local seal id for this reflection (FNV-1a), not a signature. */
  seal: string;
  /** SHA-256 over the paragraphs, so the engraving can be checked for tampering. */
  contentHash: string;
  engravedAt: string;
}

export const SWARM_CONFIG: BlockchainConfig = {
  name: NETWORK.name,
  ticker: NETWORK.ticker,
  decimals: 18,
  blockTime: 30000, // 30 seconds
  difficulty: 4,
  miningReward: 50,
  halvingInterval: 210000,
  maxSupply: 21000000,
  genesisTimestamp: NETWORK.genesisTimestamp,
};


/** NFT-style media pointer engraved into a coin: content hash + chunk refs, never the file key or raw bytes. */
export interface CoinPayloadMedia {
  fileId: string;
  mime: string;
  name?: string;
  sizeBytes: number;
  /** SHA-256 over the file's chunk refs (each ref is itself a content hash). */
  contentHash: string;
  chunks: string[];
}

/** One engraved item: token metadata plus its media, sized by the real content it carries. */
export interface CoinPayloadEntry {
  id: string;
  type: "post" | "comment" | "harvest";
  /** Text/metadata bytes plus every attached file's full size. */
  sizeBytes: number;
  hash: string;
  /** Engraving format; 2 = NFT-style (metadata + media). Absent on legacy text-only entries. */
  v?: 2;
  metadata?: { name: string; description: string; createdAt?: string; postType?: string; tags?: string[] };
  media?: CoinPayloadMedia[];
  /** Attached files not on this device yet; the writer retries them until they count. */
  pendingMediaIds?: string[];
  /** type "harvest": units harvested in this batch, by resource kind. */
  harvest?: Record<string, number>;
}
