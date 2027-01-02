// Swarm-Space Blockchain Implementation
import { CHAIN_ID, IS_SWARM, NETWORK, isForeignChainTag, networkScoped } from "@/lib/blockchain/network";
import { SwarmBlock, SwarmTransaction, ChainState, SWARM_CONFIG } from "./types";
import { calculateHash, calculateMerkleRoot, findProofOfWork } from "./crypto";
import { getChainState, saveChainState, saveBlock } from "./storage";
import { recordBlockAccepted, bootstrapChainBridge, resolveFork } from "./chainHealthBridge";
import { planAdoption } from "./chainCatchup";
import { beatIsFree, headerFor, verifyBlockHeader, type BlockSigner } from "./blockHeader";
import { blockChecksSpends, blockForbidsLegacyClaims, blockForbidsSelfMints, blockRequiresProof, COMMUNITY_POOL, movesTokenOnly, isCheckedSwarmSpend, isMemberAddress, HOLLOW_REWARD_SHARE, isLegacyRewardClaim, isRewardMature, isSelfIssuedSwarmMint, POOL_REWARD_SHARE } from "./issuance";
import { ledgerSigner, verifyLedgerSignature, verifyLegacyRewardClaim, verifyPoolDonation, verifySwarmTransfer, verifyWalletTip } from "./wallets/tipSignature";
import { isNativeVaultPayment, isNativeVaultPayout, isNativeVaultSale, nativeVaultMove, payoutMatchesPayment, saleFitsVault } from "./nativeVaultTrades";
import { communityVaultCovers } from "./mintmeMiner/communityLiquidity";
import { vaultPool, vaultTotalsOf } from "./poolLedger";
import { canSettleCustomTokenTip, isCustomTokenTip } from "./deposits/customTokenTips";
import { canSettleCreatorTokenTip, isCreatorTokenTip } from "./wallets/creatorTokenTips";
import { isNativeMintMeCustody as isNativeMintMeDeposit, isNativeMintMeWithdraw, isNativeMintMeTip, nativeMintMeBalanceUnits, nativeMintMeUnits } from "./wallets/nativeMintmeLedger";
import { verifyNativeMintMeDeposit } from "./wallets/nativeMintmeCustody";
import { isNativeEthCustody, isNativeEthTip, isNativeEthWithdraw, nativeEthBalanceUnits, nativeEthUnits, verifyNativeEthCustody } from "./wallets/nativeEth";
import { assertCustomTokenDepositCapacity, validCustomTokenDepositLedger } from "./deposits/customTokenLimits";
import { isCustomTokenSync, verifyCustomTokenSync, customTokenCustodyFlows, syncRecordRef } from "./deposits/customTokenCustody";
import { tokenRefFromCurrency } from "./deposits/tokenNetworks";
import { getPeerBraids } from "./cromo/cromoChainBridge";
import { anchorFromBraid, recordCromoBlock, selectAnchorBraid } from "./cromo/cromoLineage";
import { networkNow } from "@/lib/time/networkClock";
import type { Endorsement } from "./endorsements";
import { createBreather } from "@/lib/utils/breather";
import { contradictsCheckpoint, holdsCheckpoint, NETWORK_CHECKPOINT, type ChainCheckpoint } from "./checkpoint";
import { isProvenEntry, tokenIsThere } from "./ledgerRules";
import { isSealedCoinExit } from "./sealedCoinLedger";
import { isCommunityShare, isCreatorSellBack, isCreditRelease, isKeylessPayout, isMarketCloseDissolve, payoutStands, recentReleases, type CreditRelease } from "./payoutRules";
import { isKitty, kittyTakes, quizEntryIsLate } from "@/lib/pub/quiz/quizLedger";
import { CREATOR_PURCHASE_ID, isCreatorPurchase, isStaleCreatorTrade, purchaseFitsSupply } from "./creatorMarketLedger";
import { unsignedEntryIds } from "./unsignedEntries";
import { blockMayRecordWitnesses, latestCheckpoint, Participation, selectWitnesses, verifyWitnesses, witnessRoot } from "./witnesses";

function recordAcceptedCromo(block: SwarmBlock): void {
  try { recordCromoBlock(block, getPeerBraids().map((entry) => entry.braid)); } catch { /* braids are optional */ }
}

/** localStorage snapshot written on tab hide: only what IndexedDB may lack. */
interface ChainSnapshotV2 {
  v: 2;
  savedAt: number;
  /** Index of the first block in `tail`. */
  base: number;
  tail: SwarmBlock[];
  pendingTransactions: SwarmTransaction[];
  difficulty: number;
  miningReward: number;
}

export interface MinedRewards {
  /** Blocks on the shared chain that pay this address. */
  blocks: number;
  /** SWARM those blocks pay it, after the community pool's share. */
  net: number;
  /** The part of `net` that is not spendable yet. */
  maturing: number;
  /** The community pool's share of the same blocks. */
  pool: number;
  last: { index: number; timestamp: string; amount: number; hollow: boolean } | null;
}

export class SwarmChain {
  private chain: SwarmBlock[] = [];
  private pendingTransactions: SwarmTransaction[] = [];
  private difficulty: number = SWARM_CONFIG.difficulty;
  private miningReward: number = SWARM_CONFIG.miningReward;
  private _ready: Promise<void>;
  private _dirty = false;
  private _flushScheduled = false;
  /** Hashes of the blocks in IndexedDB, by index, so a save writes only what changed. */
  private _storedHashes: string[] = [];
  /** How many block records IndexedDB holds (may exceed _storedHashes after a gap). */
  private _storedLength = 0;
  /** Saves run one at a time so the stored-hash mirror never races. */
  private _persistQueue: Promise<void> = Promise.resolve();
  private _txAddedListeners = new Set<(tx: SwarmTransaction, justSigned?: boolean) => void>();

  /** `checkpoint`: a block this chain must contain (the app passes its network's). */
  constructor(private readonly checkpoint: ChainCheckpoint | null = null) {
    this._ready = this.loadChain();
    this._setupUnloadFlush();
  }

  /** Wait for the chain to finish loading from IndexedDB */
  whenReady(): Promise<void> {
    return this._ready;
  }

  private _setupUnloadFlush(): void {
    // Flush on page hide (works on mobile & desktop)
    const flush = () => {
      if (this._dirty) {
        this._syncFlush();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
      window.addEventListener("beforeunload", flush);
      // HMR support: Vite fires this before module replacement
      if (import.meta.hot) {
        import.meta.hot.dispose(() => {
          flush();
        });
      }
    }
  }

  /**
   * Synchronous best-effort flush using navigator.sendBeacon trick:
   * We serialize state into localStorage as a "dirty snapshot" that
   * gets picked up on next load if the async write didn't complete.
   */
  private _syncFlush(): void {
    try {
      // Never overwrite a good snapshot with an empty one.
      if (this.chain.length === 0) return;
      // Blocks are already in IndexedDB one record each, so the snapshot
      // only carries what may not be: pending transactions and any block
      // not yet written. Stringifying the whole chain here blocked the
      // page for seconds on a long chain every time the tab was hidden.
      const base = this.firstUnstoredIndex();
      const snapshot: ChainSnapshotV2 = {
        v: 2,
        savedAt: Date.now(),
        base,
        tail: this.chain.slice(base),
        pendingTransactions: this.pendingTransactions,
        difficulty: this.difficulty,
        miningReward: this.miningReward,
      };
      // Rotate the previous snapshot so we have one extra reload of safety.
      try {
        const prev = localStorage.getItem(networkScoped("__swarm_chain_snapshot"));
        if (prev) localStorage.setItem(networkScoped("__swarm_chain_snapshot_prev"), prev);
      } catch { /* best-effort */ }
      localStorage.setItem(networkScoped("__swarm_chain_snapshot"), JSON.stringify(snapshot));
      this._dirty = false;
    } catch {
      // localStorage might be full or unavailable — best effort
    }
  }

  /** Index of the first block whose stored copy is missing or differs. */
  private firstUnstoredIndex(): number {
    const stored = this._storedHashes;
    const n = Math.min(stored.length, this.chain.length);
    let i = 0;
    while (i < n && stored[i] === this.chain[i].hash) i++;
    return i;
  }

  private async loadChain(): Promise<void> {
    // Try latest snapshot, then previous rotated snapshot as a safety net.
    let legacySnapshot: ChainState | null = null;
    let snapshotV2: ChainSnapshotV2 | null = null;
    const tryParse = (raw: string | null): void => {
      if (!raw || legacySnapshot || snapshotV2) return;
      try {
        const parsed = JSON.parse(raw) as ChainState | ChainSnapshotV2;
        if ((parsed as ChainSnapshotV2)?.v === 2 && Array.isArray((parsed as ChainSnapshotV2).tail)) {
          snapshotV2 = parsed as ChainSnapshotV2;
        } else if (parsed && Array.isArray((parsed as ChainState).chain) && (parsed as ChainState).chain.length > 0) {
          legacySnapshot = parsed as ChainState;
        }
      } catch { /* ignore */ }
    };
    try {
      tryParse(localStorage.getItem(networkScoped("__swarm_chain_snapshot")));
      tryParse(localStorage.getItem(networkScoped("__swarm_chain_snapshot_prev")));
      // Do NOT delete the snapshot yet — keep it as durable backup.
    } catch { /* ignore */ }

    const state = await getChainState();
    const snapshot = legacySnapshot as ChainState | null;

    // Pick whichever has more blocks (the snapshot may be newer)
    const best =
      snapshot && state
        ? snapshot.chain.length >= state.chain.length
          ? snapshot
          : state
        : snapshot || state;

    // Rebuilt with different genesis settings: that is a new chain, so start it afresh.
    const genesis = await this.createGenesisBlock();
    if (best && (IS_SWARM || best.chain[0]?.hash === genesis.hash)) {
      this.chain = best.chain;
      this.pendingTransactions = best.pendingTransactions;
      this.difficulty = best.difficulty;
      this.miningReward = best.miningReward;
      if (best === state && typeof state.storedLength === "number") {
        this._storedHashes = state.chain.map((block) => block.hash);
        this._storedLength = state.storedLength;
      }
      let changed = best === snapshot || typeof best.storedLength !== "number";
      // A v2 snapshot carries what IndexedDB may not have caught yet.
      const snap = snapshotV2 as ChainSnapshotV2 | null;
      if (snap && best === state && snap.savedAt > (state.savedAt ?? 0)) {
        if (snap.tail.length > 0 && snap.base <= this.chain.length
          && (snap.base === 0 || snap.tail[0].previousHash === this.chain[snap.base - 1]?.hash)
          && snap.base + snap.tail.length >= this.chain.length) {
          this.chain = [...this.chain.slice(0, snap.base), ...snap.tail];
        }
        this.pendingTransactions = snap.pendingTransactions ?? this.pendingTransactions;
        this.difficulty = snap.difficulty ?? this.difficulty;
        this.miningReward = snap.miningReward ?? this.miningReward;
        changed = true;
      }
      // Recovered from a snapshot, or still in the old one-record shape:
      // write it out as per-block records once.
      if (changed) {
        await this.persistState();
      }
    } else {
      this.chain = [genesis];
      this._storedLength = best?.storedLength ?? 0;
      await this.persistState();
    }

    // Pin the current tip into the UQRC field as a smoothed reward-axis anchor.
    try { bootstrapChainBridge(this.getLatestBlock() ?? null); } catch { /* non-fatal */ }
  }

  private async createGenesisBlock(): Promise<SwarmBlock> {
    const genesisTransactions: SwarmTransaction[] = [];
    const block: SwarmBlock = {
      // SWARM's genesis stays exactly as it was; every other chain names itself in its own.
      ...(IS_SWARM ? {} : { network: { chainId: NETWORK.chainId, name: NETWORK.name, ticker: NETWORK.ticker, ...(NETWORK.salt ? { salt: NETWORK.salt } : {}) } }),
      index: 0,
      timestamp: SWARM_CONFIG.genesisTimestamp, // deterministic hardcoded genesis
      transactions: genesisTransactions,
      previousHash: "0",
      hash: "",
      nonce: 0,
      difficulty: this.difficulty,
      merkleRoot: await calculateMerkleRoot(genesisTransactions),
    };
    block.hash = await calculateHash(block);
    return block;
  }

  getLatestBlock(): SwarmBlock {
    return this.chain[this.chain.length - 1];
  }

  hasTransaction(transactionId: string): boolean {
    if (!transactionId) return false;
    if (this.pendingTransactions.some((tx) => tx.id === transactionId)) return true;
    return this.chain.some((block) =>
      (block.transactions ?? []).some((tx) => tx.id === transactionId),
    );
  }

  addTransaction(transaction: SwarmTransaction): void {
    if (transaction.type === "wallet_tip") throw new Error("Wallet tips require verified acceptance");
    if (isNativeMintMeDeposit(transaction)) throw new Error("MINTME custody requires verified acceptance");
    if (isNativeEthCustody(transaction)) throw new Error("ETH custody requires verified acceptance");
    if (isCustomTokenSync(transaction)) throw new Error("Custom token custody requires verified acceptance");
    if (isForeignChainTag(transaction.chainId)) throw new Error("Transaction belongs to another chain");
    if (!this.isValidTransaction(transaction)) {
      throw new Error("Invalid transaction");
    }
    if (this.hasTransaction(transaction.id)) return;
    const depositRef = transaction.type === "external_deposit" ? tokenRefFromCurrency(transaction.meta?.currency) : null;
    if (depositRef) {
      assertCustomTokenDepositCapacity(
        [...this.chain.flatMap((block) => block.transactions ?? []), ...this.pendingTransactions],
        depositRef,
        Number(transaction.amount),
      );
    }
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    for (const listener of this._txAddedListeners) {
      try { listener(transaction); } catch { /* listener errors never block the ledger */ }
    }
  }

  /** Take back an entry this device just queued and never shared. False once a block carries it. */
  withdrawPending(id: string): boolean {
    const before = this.pendingTransactions.length;
    this.pendingTransactions = this.pendingTransactions.filter((tx) => tx.id !== id);
    if (this.pendingTransactions.length === before) return false;
    this._markDirtyAndScheduleFlush();
    return true;
  }

  /** Observe transactions appended to the pending pool via addTransaction (used for live peer gossip). `justSigned`: it was there before, unsigned. */
  onTransactionAdded(listener: (tx: SwarmTransaction, justSigned?: boolean) => void): () => void {
    this._txAddedListeners.add(listener);
    return () => { this._txAddedListeners.delete(listener); };
  }

  /** Validation awaits before a synchronous balance check and append: concurrent receipts cannot overspend. */
  async acceptWalletTip(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    if (!await verifyWalletTip(transaction)) return false;
    if (this.hasTransaction(transaction.id)) return true;
    const transactions = [...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions];
    if (transactions.some(tx => tx.type === "wallet_tip" && tx.from === transaction.from
      && tx.meta?.assetId === transaction.meta?.assetId && tx.nonce === transaction.nonce)) return false;
    if (isNativeMintMeTip(transaction)) {
      const units = nativeMintMeUnits(transaction);
      if (units === null || nativeMintMeBalanceUnits(transactions, transaction.from) < units) return false;
    } else if (isNativeEthTip(transaction)) {
      const units = nativeEthUnits(transaction);
      if (units === null || nativeEthBalanceUnits(transactions, transaction.from) < units) return false;
    } else if (isCustomTokenTip(transaction)) {
      if (!canSettleCustomTokenTip(transactions, transaction)) return false;
    } else if (isCreatorTokenTip(transaction)) {
      if (!canSettleCreatorTokenTip(transactions, transaction)) return false;
    } else if (this.getSpendableBalance(transaction.from) < (transaction.amount ?? 0)) return false;
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  /** Whether `member` already has a legacy reward claim on the chain or in pending. */
  hasLegacyRewardClaim(member: string): boolean {
    return [...this.chain.flatMap((b) => b.transactions), ...this.pendingTransactions]
      .some((tx) => isLegacyRewardClaim(tx) && tx.from === member);
  }

  /** A member's legacy reward claim learned from a peer (or re-admitted after a fork). */
  async acceptLegacyRewardClaim(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    if (this.hasTransaction(transaction.id)) return true;
    if (blockForbidsLegacyClaims({ timestamp: new Date(networkNow()).toISOString() })) return false;
    if (!await verifyLegacyRewardClaim(transaction)) return false;
    if (this.hasLegacyRewardClaim(transaction.from)) return false;
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    for (const listener of this._txAddedListeners) {
      try { listener(transaction); } catch { /* listener errors never block the ledger */ }
    }
    return true;
  }

  /**
   * Our own claim replaces the device-only mints it carries: they leave
   * pending in the same step, so the SWARM is never counted twice.
   */
  async adoptOwnLegacyRewardClaim(claim: SwarmTransaction): Promise<boolean> {
    const ids = new Set((claim.meta?.mintIds as string[] | undefined) ?? []);
    if (!await this.acceptLegacyRewardClaim(claim)) return false;
    this.pendingTransactions = this.pendingTransactions.filter((tx) => !(isSelfIssuedSwarmMint(tx) && tx.to === claim.to && ids.has(tx.id)));
    await this.persistState();
    return true;
  }

  /**
   * A member's Market Vault donation learned from a peer. It spends the
   * donor's SWARM, so it needs the donor's signature and the donor's
   * spendable balance on this ledger, like a native SWARM tip.
   */
  async acceptPoolDonation(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    if (this.hasTransaction(transaction.id)) return false;
    if (!await verifyPoolDonation(transaction)) return false;
    if (this.getSpendableBalance(transaction.from) < (transaction.amount ?? 0)) return false;
    this.addTransaction(transaction);
    return this.hasTransaction(transaction.id);
  }

  /**
   * When we keep our chain over a peer's, the gifts mined on their branch
   * would otherwise never reach us. Bring in the signed vault donations and
   * wallet tips from it through the same checks a gossiped one passes, so
   * they are mined into the shared chain. Unsigned entries stay behind.
   */
  private async salvagePeerBranch(branch: SwarmBlock[]): Promise<number> {
    let salvaged = 0;
    for (const block of branch) {
      for (const tx of block.transactions ?? []) {
        try {
          if (tx.type === "pool_donate" && tx.from !== "system") {
            if (await this.acceptPoolDonation(tx)) salvaged++;
          } else if (tx.type === "wallet_tip" && !this.hasTransaction(tx.id)) {
            if (await this.acceptWalletTip(tx)) salvaged++;
          }
        } catch { /* a bad entry never blocks the rest */ }
      }
    }
    return salvaged;
  }

  async acceptNativeMintMeDeposit(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    const ledger = [...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions];
    if (this.hasTransaction(transaction.id)) return true;
    if (!await verifyNativeMintMeDeposit(transaction, ledger, true)) return false;
    if (isNativeMintMeWithdraw(transaction)) {
      const units = nativeMintMeUnits(transaction);
      if (units === null || nativeMintMeBalanceUnits(ledger, transaction.from) < units) return false;
    }
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  /** Native ETH custody: verified on Ethereum before a synchronous balance check and append. */
  async acceptNativeEthCustody(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    const ledger = () => [...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions];
    if (this.hasTransaction(transaction.id)) return true;
    if (!await verifyNativeEthCustody(transaction, ledger(), true)) return false;
    if (this.hasTransaction(transaction.id)) return true;
    // Recheck against the ledger as it is now, after the asynchronous RPC.
    if (!await verifyNativeEthCustody(transaction, ledger(), false)) return false;
    if (isNativeEthWithdraw(transaction)) {
      const units = nativeEthUnits(transaction);
      if (units === null || nativeEthBalanceUnits(ledger(), transaction.from) < units) return false;
    }
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  getNativeEthBalanceUnits(userId: string): bigint {
    return nativeEthBalanceUnits([...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions], userId);
  }

  async acceptCustomTokenDeposit(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    const ledger = () => [...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions];
    if (this.hasTransaction(transaction.id)) return true;
    if (!await verifyCustomTokenSync(transaction, ledger(), true)) return false;
    // Recheck after asynchronous RPC/signature validation before the synchronous append.
    if (this.hasTransaction(transaction.id)) return true;
    const current = ledger();
    const ref = syncRecordRef(transaction);
    if (!ref) return false;
    const address = String(transaction.meta?.custodyAddress);
    const flows = customTokenCustodyFlows(current, transaction.to, address, ref, Number(transaction.meta?.decimals));
    if (flows.inflow + BigInt(String(transaction.meta?.amountUnits)) !== BigInt(String(transaction.meta?.cumulativeUnits))) return false;
    try { assertCustomTokenDepositCapacity(current, ref, Number(transaction.amount)); } catch { return false; }
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  getNativeMintMeBalanceUnits(address: string): bigint {
    return nativeMintMeBalanceUnits([...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions], address);
  }

  /** Infinity network action: mesh-agreed community payout, re-derived from its recorded answers; one record per round. */
  async acceptMintMeCommunityPayout(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    const { verifyCommunityPayoutTx, canAppendCommunityPayout } = await import("./mintmeMiner/communityPayout");
    if (!verifyCommunityPayoutTx(transaction)) return false;
    if (this.hasTransaction(transaction.id)) return false;
    if (!canAppendCommunityPayout([...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions], transaction)) return false;
    this.pendingTransactions.push(transaction);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  /** Verify first, then synchronously check and append the complete batch.
   * No partially paid batch can survive an insufficient balance or interruption.
   */
  async acceptNativeMintMeBatch(transactions: SwarmTransaction[]): Promise<boolean> {
    await this.whenReady();
    if (!transactions.length) return false;
    for (const tx of transactions) if (!isNativeMintMeTip(tx) || !await verifyWalletTip(tx)) return false;
    const accepted = [...this.chain.flatMap(b => b.transactions), ...this.pendingTransactions];
    for (const tx of transactions) {
      if (accepted.some(prev => prev.id === tx.id || (prev.type === "wallet_tip" && prev.from === tx.from
        && prev.meta?.assetId === tx.meta?.assetId && prev.nonce === tx.nonce))) return false;
      const units = nativeMintMeUnits(tx);
      if (units === null || nativeMintMeBalanceUnits(accepted, tx.from) < units) return false;
      accepted.push(tx);
    }
    this.pendingTransactions.push(...transactions);
    this._markDirtyAndScheduleFlush();
    return true;
  }

  /** Mark state dirty and schedule an async flush (debounced) */
  private _markDirtyAndScheduleFlush(): void {
    this._dirty = true;
    if (this._flushScheduled) return;
    this._flushScheduled = true;
    // Microtask flush — runs before paint but after current sync code
    Promise.resolve().then(async () => {
      this._flushScheduled = false;
      if (this._dirty) {
        await this.persistState();
      }
    });
  }

  async minePendingTransactions(
    minerAddress: string,
    chainId?: string,
    options: { allowEmpty?: boolean; hollow?: boolean; signer?: BlockSigner | null; witnesses?: Endorsement[] } = {},
  ): Promise<SwarmBlock | null> {
    const signer = options.signer ?? null;
    if (signer) minerAddress = signer.userId;
    // Header v2 allows one block per cadence beat on top of the tip.
    const startedAt = networkNow();
    // Build on one parent throughout: if a peer block lands while we work,
    // the commit below sees the tip moved and drops this block.
    const parent = this.getLatestBlock();
    // Still catching up with the shared history: a block mined here would be thrown away.
    if (!holdsCheckpoint(this.chain, this.checkpoint)) return null;
    if (signer && !beatIsFree(parent, startedAt)) return null;
    // A block pays exactly one reward: its own. Rewards from other blocks
    // (orphaned or copied from a peer's chain) never ride along, and
    // self-issued mints stay on this device: peers can't check them.
    const lateForClaims = blockForbidsLegacyClaims({ timestamp: new Date(startedAt).toISOString() });
    const claimedOnChain = new Set(this.chain.flatMap((b) => b.transactions).filter(isLegacyRewardClaim).map((tx) => tx.from));
    const carried = this.pendingTransactions.filter((tx) => tx.type !== "mining_reward" && !isSelfIssuedSwarmMint(tx)
      && !(isLegacyRewardClaim(tx) && (lateForClaims || claimedOnChain.has(tx.from))));
    if (carried.length === 0 && !options.allowEmpty) {
      return null;
    }

    const resolvedChainId = chainId || CHAIN_ID;

    // The block's reward, Bitcoin-style: the miner's share plus the community
    // pool's share (the old 5% mining tax), together no more than the height allows.
    const total = this.rewardAtHeight(parent.index + 1) * (options.hollow ? HOLLOW_REWARD_SHARE : 1);
    const poolShare = total * POOL_REWARD_SHARE;
    const stamp = new Date(networkNow()).toISOString();
    const rewardId = `reward-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const rewardBase = {
      type: "mining_reward" as const, from: "system", timestamp: stamp, signature: "", publicKey: "",
      nonce: 0, fee: 0, chainId: resolvedChainId,
    };
    const rewardTransactions: SwarmTransaction[] = [
      { ...rewardBase, id: rewardId, to: minerAddress, amount: total - poolShare,
        meta: { reward: true, chainId: resolvedChainId, ...(options.hollow ? { hollow: true } : {}) } },
      { ...rewardBase, id: `${rewardId}-pool`, to: COMMUNITY_POOL, amount: poolShare,
        meta: { reward: true, chainId: resolvedChainId, poolTax: poolShare, marketVaultFunding: "swarm-mining" } },
    ];

    // Only carry payments peers will accept: one funded by a local-only mint
    // or an unripe reward stays pending instead of poisoning the block, and a
    // spend whose SWARM is already gone leaves pending for good.
    const draft = { index: parent.index + 1, timestamp: new Date(startedAt).toISOString() };
    const history = this.chain.slice(0, parent.index + 1);
    const mineable = blockRequiresProof(draft) ? await this.provenOnly(carried, minerAddress) : carried;
    const { kept, unfundable } = await this.planBlock(history, draft, [...mineable, ...rewardTransactions]);
    const transactions = kept;
    if (unfundable.length) this.dropRefusedSpends(unfundable);
    if (transactions.length === rewardTransactions.length && !options.allowEmpty) return null;
    // Record the agreements our parent collected (signed blocks only, from the cutoff on).
    const witnesses = signer && options.witnesses?.length && blockMayRecordWitnesses(draft)
      ? selectWitnesses(options.witnesses, parent, signer.userId, this.participationAt(parent))
      : [];
    const block: SwarmBlock = {
      index: draft.index,
      timestamp: draft.timestamp,
      transactions,
      previousHash: parent.hash,
      hash: "",
      nonce: 0,
      difficulty: this.difficulty,
      miner: minerAddress,
      merkleRoot: await calculateMerkleRoot(transactions),
      ...(signer ? headerFor(parent, startedAt, signer) : {}),
      ...(witnesses.length ? { witnesses, witnessRoot: await witnessRoot(witnesses) } : {}),
    };

    const minedBlock = await this.mineBlock(block);
    if (signer) minedBlock.producerSignature = await signer.sign(minedBlock.hash);
    if (signer) {
      try {
        const anchor = anchorFromBraid(selectAnchorBraid(getPeerBraids().map((e) => e.braid)));
        if (anchor) minedBlock.cromoAnchor = anchor;
      } catch { /* braids are optional */ }
    }
    return this.exclusive(async () => {
      // A peer's block may have landed while we were mining: ours no longer
      // extends the tip, so drop it and keep its transactions pending.
      if (this.getLatestBlock().hash !== minedBlock.previousHash) return null;
      this.chain.push(minedBlock);
      await saveBlock(minedBlock);

      // Notify the UQRC bridge so the smoothed tip pin advances.
      try { recordBlockAccepted(minedBlock); } catch { /* non-fatal */ }
      recordAcceptedCromo(minedBlock);

      // Clear the mined transactions (keep any that arrived while mining).
      const mined = new Set(minedBlock.transactions.map((tx) => tx.id));
      this.pendingTransactions = this.pendingTransactions.filter((tx) => !mined.has(tx.id) && tx.type !== "mining_reward");

      // Check for halving
      if (this.chain.length % SWARM_CONFIG.halvingInterval === 0) {
        this.miningReward = this.miningReward / 2;
      }

      await this.persistState();
      return minedBlock;
    });
  }

  private async mineBlock(block: SwarmBlock): Promise<SwarmBlock> {
    // Same nonce search as hashing each nonce in turn, without hogging the
    // main thread: mining starts when the first peer joins, and the old loop
    // made the whole page stall for seconds every block.
    const { nonce, hash } = await findProofOfWork(block);
    block.nonce = nonce;
    block.hash = hash;
    return block;
  }

  isValidTransaction(transaction: SwarmTransaction): boolean {
    // Basic validation
    if (!transaction.id || !transaction.type || !transaction.from || !transaction.to) {
      return false;
    }
    if (transaction.amount !== undefined && transaction.amount < 0) {
      return false;
    }
    // Additional validation would include signature verification
    return true;
  }

  async isChainValid(): Promise<boolean> {
    for (let i = 1; i < this.chain.length; i++) {
      const currentBlock = this.chain[i];
      const previousBlock = this.chain[i - 1];

      const recalculatedHash = await calculateHash(currentBlock);
      if (currentBlock.hash !== recalculatedHash) {
        return false;
      }

      if (currentBlock.previousHash !== previousBlock.hash) {
        return false;
      }

      const target = "0".repeat(currentBlock.difficulty);
      if (currentBlock.hash.substring(0, currentBlock.difficulty) !== target) {
        return false;
      }
    }
    return true;
  }

  /**
   * The pending entries a block may carry once every entry must be proven.
   * One nobody here can ever sign (another member's, unsigned) leaves pending;
   * our own stay, to be signed when the wallet is unlocked.
   */
  private async provenOnly(entries: SwarmTransaction[], owner: string): Promise<SwarmTransaction[]> {
    const proven: SwarmTransaction[] = [];
    const hopeless = new Set<string>();
    const ours = new Set(unsignedEntryIds());
    for (const tx of entries) {
      if (await isProvenEntry(tx)) proven.push(tx);
      else if (tx.from !== owner && tx.to !== owner && !ours.has(tx.id)) hopeless.add(tx.id);
    }
    if (hopeless.size > 0) {
      this.pendingTransactions = this.pendingTransactions.filter((tx) => !hopeless.has(tx.id));
      this._markDirtyAndScheduleFlush();
    }
    return proven;
  }

  /**
   * Types that actually move SWARM tokens and affect balance.
   */
  private static readonly BALANCE_AFFECTING_TYPES = new Set([
    "wallet_tip",
    "token_transfer",
    "token_mint",
    "token_burn",
    "mining_reward",
    "credit_lock",
    "coin_deploy",
    "pool_donate",
    "creator_token_deploy",
    "profile_token_deploy",
    "coin_market_list",
    "coin_market_settle",
    "coin_market_cancel",
    "cross_chain_swap",
    "coin_transfer",
  ]);

  private applyTransactionToBalance(tx: SwarmTransaction, address: string): number {
    // A legacy reward claim credits its member once; it moves nobody else's SWARM.
    if (isLegacyRewardClaim(tx)) return address === tx.to ? Number(tx.amount) || 0 : 0;
    if (isNativeMintMeTip(tx) || isNativeEthTip(tx) || isCustomTokenTip(tx)) return 0;
    if (tx.type === "wallet_tip" && (tx.tokenId || (tx.chainId && tx.chainId !== CHAIN_ID))) return 0;
    // SWARM moved between a native identity and its MetaMask-key-controlled ledger slot.
    const swarmExternal = (tx.type === "external_withdraw" || tx.type === "external_deposit")
      && (tx.meta as Record<string, unknown> | undefined)?.currency === "SWARM";
    if (!swarmExternal && !SwarmChain.BALANCE_AFFECTING_TYPES.has(tx.type)) return 0;
    if (movesTokenOnly(tx)) return 0;
    let delta = 0;
    if (tx.from === address && tx.amount) {
      delta -= tx.amount + tx.fee;
    }
    if (tx.to === address && tx.amount) {
      delta += tx.amount;
    }
    return delta;
  }

  getBalance(address: string): number {
    let balance = this.getConfirmedBalance(address);
    for (const tx of this.pendingTransactions) {
      balance += this.applyTransactionToBalance(tx, address);
    }
    return Math.max(0, balance);
  }

  /**
   * Balance from mined blocks alone, leaving out this device's unmined entries:
   * every peer on the same chain tip computes the same figure.
   */
  getConfirmedBalance(address: string): number {
    return this.confirmedBalances().settled.get(address) ?? 0;
  }

  /**
   * Every address's mined-block balance, kept keyed by the tip's hash and
   * resumed from there when blocks are appended rather than re-walked from
   * genesis. A fork (the cached tip is no longer in place) walks again.
   */
  private confirmedCache: ConfirmedBalances | null = null;

  private confirmedBalances(): ConfirmedBalances {
    const length = this.chain.length;
    const cached = this.confirmedCache;
    let walk: ConfirmedBalances;
    if (cached && length >= cached.length && cached.length > 0 && this.chain[cached.length - 1]?.hash === cached.tipHash) {
      if (length === cached.length) return cached;
      walk = { length: cached.length, tipHash: cached.tipHash, settled: new Map(cached.settled), maturing: cached.maturing.slice() };
    } else {
      walk = { length: 0, tipHash: "", settled: new Map(), maturing: [] };
    }
    const add = (address: string, amount: number) => {
      if (amount !== 0) walk.settled.set(address, (walk.settled.get(address) ?? 0) + amount);
    };
    for (let b = walk.length; b < length; b++) {
      const block = this.chain[b];
      for (const tx of block.transactions) {
        for (const address of new Set([tx.from, tx.to])) {
          const delta = this.applyTransactionToBalance(tx, address);
          // A reward is spendable only once enough blocks sit on top of it, so a
          // block that loses a fork takes its reward with it before anyone spends it.
          if (tx.type === "mining_reward") { if (delta !== 0) walk.maturing.push({ index: block.index, address, amount: delta }); }
          else add(address, delta);
        }
      }
    }
    walk.maturing = walk.maturing.filter((reward) => {
      if (!isRewardMature(reward.index, length)) return true;
      add(reward.address, reward.amount);
      return false;
    });
    walk.length = length;
    const tip = this.chain[length - 1];
    walk.tipHash = tip?.hash ?? "";
    if (walk.tipHash) this.confirmedCache = walk;
    return walk;
  }

  /**
   * Balance a signed payment may spend on the shared chain: leaves out
   * self-issued mints, which stay on this device and never reach a block.
   */
  getSpendableBalance(address: string): number {
    const local = this.pendingTransactions
      .filter((tx) => isSelfIssuedSwarmMint(tx))
      .reduce((sum, tx) => sum + this.applyTransactionToBalance(tx, address), 0);
    return Math.max(0, this.getBalance(address) - local);
  }

  /** SWARM this device issued to itself outside a block: shown apart, never spendable. */
  getDeviceOnlyBalance(address: string): number {
    return Math.max(0, this.getBalance(address) - this.getSpendableBalance(address));
  }

  /** Block rewards paid to `address` that are not yet spendable. */
  getImmatureRewards(address: string): number {
    let total = 0;
    for (const block of this.chain) {
      if (isRewardMature(block.index, this.chain.length)) continue;
      for (const tx of block.transactions) {
        if (tx.type === "mining_reward" && tx.to === address) total += Number(tx.amount) || 0;
      }
    }
    return total;
  }

  /**
   * Every block reward the shared chain pays `address`: what mining really
   * earned, spent or not. Kept for the last address asked about and resumed
   * from the tip's hash, like `confirmedBalances`.
   */
  getMinedRewards(address: string): MinedRewards {
    const length = this.chain.length;
    const cached = this.minedCache;
    const resumes = !!cached && cached.address === address && cached.length > 0 && length >= cached.length
      && this.chain[cached.length - 1]?.hash === cached.tipHash;
    const walk = resumes ? cached : { address, length: 0, tipHash: "", blocks: 0, net: 0, pool: 0, last: null, unripe: [] };
    for (let i = walk.length; i < length; i++) {
      const block = this.chain[i];
      const reward = block.transactions.find((tx) => tx.type === "mining_reward" && tx.to === address);
      if (!reward) continue;
      const amount = Number(reward.amount) || 0;
      const poolShare = block.transactions.find((tx) => tx.type === "mining_reward" && tx.to === COMMUNITY_POOL);
      walk.blocks += 1;
      walk.net += amount;
      walk.pool += Number(poolShare?.amount) || 0;
      walk.unripe.push({ index: block.index, amount });
      walk.last = { index: block.index, timestamp: block.timestamp, amount, hollow: reward.meta?.hollow === true };
    }
    walk.unripe = walk.unripe.filter((reward) => !isRewardMature(reward.index, length));
    walk.length = length;
    walk.tipHash = this.chain[length - 1]?.hash ?? "";
    this.minedCache = walk;
    const maturing = walk.unripe.reduce((sum, reward) => sum + reward.amount, 0);
    return { blocks: walk.blocks, net: walk.net, maturing, pool: walk.pool, last: walk.last };
  }

  private minedCache: (Omit<MinedRewards, "maturing"> & {
    address: string; length: number; tipHash: string; unripe: { index: number; amount: number }[];
  }) | null = null;

  /** What the next block pays its miner, after the community pool's share. */
  nextMinerReward(hollow: boolean): number {
    return this.rewardAtHeight(this.chain.length) * (hollow ? HOLLOW_REWARD_SHARE : 1) * (1 - POOL_REWARD_SHARE);
  }

  /** False while this device still lacks the shared history: it can't mine until it has caught up. */
  isCaughtUp(): boolean {
    return holdsCheckpoint(this.chain, this.checkpoint);
  }

  getTotalSupply(): number {
    let supply = 0;
    for (const block of this.chain) {
      for (const transaction of block.transactions) {
        if (transaction.type === "token_mint" || transaction.type === "mining_reward") {
          supply += transaction.amount || 0;
        }
        if (transaction.type === "token_burn") {
          supply -= transaction.amount || 0;
        }
      }
    }
    return supply;
  }

  private _buildState(): ChainState {
    const supply = this.getTotalSupply();
    return {
      chain: this.chain,
      pendingTransactions: this.pendingTransactions,
      difficulty: this.difficulty,
      miningReward: this.miningReward,
      totalSupply: supply,
      circulatingSupply: supply,
      lastBlockTime: this.getLatestBlock().timestamp,
      savedAt: Date.now(),
    };
  }

  /**
   * Save bookkeeping plus only the blocks that changed since the last save
   * (usually just the new tip), instead of cloning the whole chain into
   * IndexedDB after every block.
   */
  private persistState(): Promise<void> {
    const run = this._persistQueue.then(async () => {
      const state = this._buildState();
      const from = this.firstUnstoredIndex();
      const changed = this.chain.slice(from);
      const hashes = this.chain.map((block) => block.hash);
      const previousLength = Math.max(this._storedLength, this._storedHashes.length);
      await saveChainState(state, changed, previousLength);
      this._storedHashes = hashes;
      this._storedLength = hashes.length;
      this._dirty = false;
    });
    this._persistQueue = run.catch(() => { /* next save retries */ });
    return run;
  }

  getChain(): SwarmBlock[] {
    return this.chain;
  }

  getPendingTransactions(): SwarmTransaction[] {
    return this.pendingTransactions;
  }

  /**
   * Replace a still-unmined entry with a copy carrying the same id, e.g. once
   * its owner has signed it. Returns false when it is no longer pending.
   */
  replacePendingTransaction(transaction: SwarmTransaction): boolean {
    const index = this.pendingTransactions.findIndex((tx) => tx.id === transaction.id);
    if (index < 0) return false;
    this.pendingTransactions[index] = transaction;
    this._markDirtyAndScheduleFlush();
    for (const listener of this._txAddedListeners) {
      try { listener(transaction, true); } catch { /* listener errors never block the ledger */ }
    }
    return true;
  }

  /**
   * Replace the entire local chain (used by fork resolution).
   * Caller is expected to have validated `incoming` and decided via
   * `resolveFork()` that adoption is correct.
   */
  async replaceChain(incoming: SwarmBlock[]): Promise<void> {
    if (incoming.length === 0) return;
    if (!validCustomTokenDepositLedger(incoming.flatMap((block) => block.transactions))) throw new Error("Peer chain exceeds custom-token deposit limits");
    if (!await this.validateWalletTipLedger(incoming)) throw new Error("Invalid wallet tip in peer chain");
    this.chain = incoming;
    const included = new Set(incoming.flatMap(block => block.transactions.map(tx => tx.id)));
    this.pendingTransactions = this.pendingTransactions.filter(tx => !included.has(tx.id));
    this.pruneCustomTokenPending();
    await this.persistState();
    try { recordBlockAccepted(this.getLatestBlock()); } catch { /* non-fatal */ }
    for (const block of incoming) if (block.cromoAnchor) recordAcceptedCromo(block);
  }

  /**
   * No block may carry an entry tagged for another chain. SWARM blocks from
   * before the entry-proof fork are let through: older builds accepted them.
   */
  private carriesForeignEntry(block: SwarmBlock): boolean {
    return (!IS_SWARM || blockRequiresProof(block)) && (block.transactions ?? []).some((tx) => isForeignChainTag(tx.chainId));
  }

  /**
   * Whether a block did the work it claims, and claims enough. Blocks up to the
   * checkpoint are fixed by its hash, so only their own claim is checked; every
   * later block must meet the network's difficulty and carry a signed header.
   */
  private hasEnoughWork(block: SwarmBlock): boolean {
    const { difficulty, hash } = block;
    if (!Number.isInteger(difficulty) || difficulty < 0 || !hash.startsWith("0".repeat(Math.min(difficulty, 65)))) return false;
    if (!this.checkpoint) return difficulty >= SWARM_CONFIG.difficulty;
    return block.index <= this.checkpoint.height || (difficulty >= SWARM_CONFIG.difficulty && block.version !== undefined);
  }

  /** Check a peer's chain links up: same genesis, the checkpoint in its place, valid hashes, proof of work. */
  async isValidPeerChain(blocks: SwarmBlock[]): Promise<boolean> {
    if (contradictsCheckpoint(blocks, this.checkpoint)) return false;
    const genesis = this.chain[0];
    if (blocks.length === 0 || !genesis || blocks[0].hash !== genesis.hash) return false;
    // The hash is only a claim: recompute it so a forged genesis with extra
    // transactions under the canonical hash is rejected.
    if (await calculateHash(blocks[0]) !== genesis.hash) return false;
    const participation = new Participation();
    participation.add(blocks[0]);
    const breathe = createBreather();
    // What a peer adds to our own chain comes with our own blocks below it. Those
    // very objects were checked when they joined; a peer's copy never counts as one.
    const own = this.chain;
    let i = 1;
    while (i < blocks.length && blocks[i] === own[i]) participation.add(blocks[i++]);
    for (; i < blocks.length; i++) {
      await breathe();
      const block = blocks[i];
      const prev = blocks[i - 1];
      if (block.index !== prev.index + 1 || block.previousHash !== prev.hash) return false;
      if (await calculateHash(block) !== block.hash) return false;
      if (!this.hasEnoughWork(block)) return false;
      if (!this.hasValidRewards(block) || this.carriesForeignEntry(block)) return false;
      if (!await verifyBlockHeader(block, prev, SWARM_CONFIG.difficulty)) return false;
      if (!await verifyWitnesses(block, prev, participation)) return false;
      participation.add(block);
    }
    return true;
  }

  /** Who has taken part along our chain up to and including `tip` (cached for the current tip). */
  private participationCache: { hash: string; value: Participation } | null = null;
  private participationAt(tip: SwarmBlock): Participation {
    if (this.participationCache?.hash === tip.hash) return this.participationCache.value;
    const value = Participation.of(this.chain.slice(0, tip.index + 1));
    if (tip.hash === this.getLatestBlock().hash) this.participationCache = { hash: tip.hash, value };
    return value;
  }

  /** Accounts eligible to witness the next block on our chain. */
  getVoters(): Set<string> {
    return this.participationAt(this.getLatestBlock()).voters();
  }

  /** Height of our newest checkpoint (cached per tip); -1 when there is none. */
  private checkpointCache: { hash: string; height: number } | null = null;
  getLatestCheckpoint(): number {
    const tip = this.getLatestBlock();
    if (this.checkpointCache?.hash !== tip.hash) this.checkpointCache = { hash: tip.hash, height: latestCheckpoint(this.chain) };
    return this.checkpointCache.height;
  }

  /** Reward allowed for a block at this height (halves every halvingInterval blocks). */
  private rewardAtHeight(index: number): number {
    return SWARM_CONFIG.miningReward / Math.pow(2, Math.floor(index / SWARM_CONFIG.halvingInterval));
  }

  /**
   * A peer block may pay at most one mining reward, from "system", no larger
   * than the reward for its height. Without this a peer could mine a block
   * that credits itself any amount.
   */
  private hasValidRewards(block: SwarmBlock): boolean {
    // New coins come only from the block reward: no self-issued mints.
    if (blockForbidsSelfMints(block) && block.transactions.some(isSelfIssuedSwarmMint)) return false;
    // Legacy reward claims: before the deadline only, one per member per block.
    const claims = block.transactions.filter(isLegacyRewardClaim);
    if (claims.length > 0 && blockForbidsLegacyClaims(block)) return false;
    if (new Set(claims.map((tx) => tx.from)).size !== claims.length) return false;
    // One reward per block: the miner's share, plus at most one share to the community pool.
    const rewards = block.transactions.filter((tx) => tx.type === "mining_reward");
    if (rewards.length > 2) return false;
    if (rewards.length === 2 && rewards.filter((tx) => tx.to === COMMUNITY_POOL).length !== 1) return false;
    let paid = 0;
    for (const reward of rewards) {
      if (reward.from !== "system") return false;
      const amount = Number(reward.amount ?? 0);
      if (!Number.isFinite(amount) || amount < 0) return false;
      paid += amount;
    }
    // Under the new issuance rules the pool's share is part of every reward.
    if (paid > 0 && blockForbidsSelfMints(block)) {
      const pool = rewards.find((tx) => tx.to === COMMUNITY_POOL && rewards.length === 2);
      if (!pool || Number(pool.amount) < paid * POOL_REWARD_SHARE - 1e-9) return false;
    }
    return paid <= this.rewardAtHeight(block.index) + 1e-9;
  }

  /**
   * Fit `transactions` into a block on top of `history`: take out each entry
   * the ledger refuses, one at a time, until the rest check out. Spends that
   * can never be funded are reported separately so the caller can let go of them.
   */
  private async planBlock(
    history: SwarmBlock[],
    draft: { index: number; timestamp: string },
    transactions: SwarmTransaction[],
  ): Promise<{ kept: SwarmTransaction[]; unfundable: SwarmTransaction[] }> {
    const kept = transactions.slice();
    const unfundable: SwarmTransaction[] = [];
    for (;;) {
      const problem = await this.ledgerProblem([...history, { ...draft, transactions: kept } as SwarmBlock]);
      if (!problem || problem.blockIndex !== draft.index) break;
      const at = kept.indexOf(problem.tx);
      if (at < 0 || problem.tx.type === "mining_reward") break;
      kept.splice(at, 1);
      if (isCommunityShare(problem.tx)) continue;
      // A payout that has to wait keeps the rest of its trade waiting with it.
      const operation = isKeylessPayout(problem.tx) ? problem.tx.meta?.operationId : null;
      if (typeof operation === "string" && operation) {
        for (let i = kept.length - 1; i >= 0; i--) if (kept[i].meta?.operationId === operation) kept.splice(i, 1);
      }
      // A creator token's deployment and its price wait, or go, together: never one mined without the other. So do a purchase and its payment.
      const deployment = problem.tx.meta?.operationId;
      if (typeof deployment === "string" && (deployment.startsWith("creator-deploy:") || deployment.startsWith(CREATOR_PURCHASE_ID))) {
        for (let i = kept.length - 1; i >= 0; i--) {
          const mate = kept[i];
          if (mate.meta?.operationId === deployment && (mate.from === problem.tx.from || mate.from === COMMUNITY_POOL || isCommunityShare(mate))) kept.splice(i, 1);
        }
      }
      // A vault trade the vault can't honour (its coins or the price moved on) is called off whole.
      if (isNativeVaultPayment(problem.tx) || isNativeVaultPayout(problem.tx)) { unfundable.push(problem.tx); continue; }
      // So is a sell-back to a creator vault that another trade came before: its price is gone.
      if (isCreatorSellBack(problem.tx) && blockRequiresProof(draft)) { unfundable.push(problem.tx); continue; }
      // And a closing payout or a purchase past the token's maximum supply: neither can stand later as signed.
      if (blockRequiresProof(draft) && (isMarketCloseDissolve(problem.tx) || (isCreatorPurchase(problem.tx) && !problem.unfundable))) { unfundable.push(problem.tx); continue; }
      // A sealed coin or its price that may no longer leave: the other side took theirs back first.
      if (blockRequiresProof(draft) && isSealedCoinExit(problem.tx)) { unfundable.push(problem.tx); continue; }
      // An entry or answers for a Quantum Quiz that has ended, or a topic somebody else chose first.
      if (blockRequiresProof(draft) && quizEntryIsLate(problem.tx, Date.parse(draft.timestamp))) { unfundable.push(problem.tx); continue; }
      if (!problem.unfundable || !isCheckedSwarmSpend(problem.tx)) continue;
      // A payment to the spender that waits in pending (left out of this
      // block for now) may still fund it later: only let go when it can't.
      const spender = problem.tx.from;
      const waiting = transactions.filter((tx) => !kept.includes(tx) && tx.from !== spender)
        .reduce((sum, tx) => sum + Math.max(0, this.applyTransactionToBalance(tx, spender)), 0);
      if (problem.shortfall > waiting + 1e-9) {
        unfundable.push(problem.tx);
      }
    }
    return { kept, unfundable };
  }

  /**
   * Let go of pending SWARM spends the mined ledger can never fund (the SWARM
   * was spent elsewhere first, say on another device), together with the
   * other legs of the same order, so they stop being offered to peers, stop
   * counting against the local balance, and leave the local tab.
   */
  private dropRefusedSpends(refused: SwarmTransaction[]): SwarmTransaction[] {
    const ids = new Set(refused.map((tx) => tx.id));
    const operations = new Set(refused.map((tx) => tx.meta?.operationId).filter((op): op is string => typeof op === "string" && !!op));
    const dropped = this.pendingTransactions.filter((tx) => ids.has(tx.id)
      || (typeof tx.meta?.operationId === "string" && operations.has(tx.meta.operationId)));
    if (dropped.length === 0) return [];
    const gone = new Set(dropped.map((tx) => tx.id));
    this.pendingTransactions = this.pendingTransactions.filter((tx) => !gone.has(tx.id));
    this._markDirtyAndScheduleFlush();
    console.warn(`[Chain] Dropped ${dropped.length} pending entr${dropped.length === 1 ? "y" : "ies"} whose SWARM was already spent: ${[...gone].join(", ")}`);
    if (typeof window !== "undefined") {
      try { window.dispatchEvent(new CustomEvent("swarm-spend-refused", { detail: { transactions: dropped } })); } catch { /* non-fatal */ }
    }
    return dropped;
  }

  /**
   * Check this device's pending SWARM spends against the mined chain as it
   * stands now, and drop the ones it can never fund. Runs after the chain
   * moves (a peer block or a peer chain), so a spend refused by peers doesn't
   * stay queued and get offered again forever.
   */
  private async sweepRefusedSpends(): Promise<number> {
    if (!this.pendingTransactions.some((tx) => isCheckedSwarmSpend(tx) || isNativeVaultPayment(tx) || isSealedCoinExit(tx))) return 0;
    const tip = this.getLatestBlock();
    const timestamp = new Date(Math.max(networkNow(), Date.parse(tip.timestamp) || 0)).toISOString();
    if (!blockChecksSpends({ timestamp })) return 0;
    let candidates = this.pendingTransactions.filter((tx) => tx.type !== "mining_reward" && !isSelfIssuedSwarmMint(tx));
    if (blockRequiresProof({ timestamp })) {
      const proven = await Promise.all(candidates.map(isProvenEntry));
      candidates = candidates.filter((_, i) => proven[i]);
    }
    const { unfundable } = await this.planBlock(this.chain, { index: tip.index + 1, timestamp }, candidates);
    return this.dropRefusedSpends(unfundable).length;
  }

  /** A member's SWARM transfer learned from a peer's branch (or re-admitted after a fork): signed, and funded here. */
  async acceptSwarmTransfer(transaction: SwarmTransaction): Promise<boolean> {
    await this.whenReady();
    if (this.hasTransaction(transaction.id)) return false;
    if (isMemberAddress(transaction.from) && !await verifySwarmTransfer(transaction)) return false;
    const need = (transaction.amount ?? 0) + (transaction.fee ?? 0);
    if (this.getSpendableBalance(transaction.from) + 1e-9 < need) return false;
    if (isNativeVaultSale(transaction)) {
      const ledger = [...this.chain.flatMap((b) => b.transactions), ...this.pendingTransactions];
      if (!await this.vaultTradeStands(transaction, ledger, this.getConfirmedBalance(COMMUNITY_POOL))) return false;
    }
    this.addTransaction(transaction);
    return this.hasTransaction(transaction.id);
  }

  /** Re-admit a transaction from a dropped block through the same checks a new one passes. */
  private async readmitTransaction(tx: SwarmTransaction): Promise<boolean> {
    try {
      if (this.hasTransaction(tx.id)) return false;
      // A dropped block's reward dies with the block; the next block pays its own.
      if (tx.type === "mining_reward") return false;
      // A self-issued mint can never be mined into a shared block: don't revive it.
      if (isSelfIssuedSwarmMint(tx)) return false;
      if (tx.type === "wallet_tip") return await this.acceptWalletTip(tx);
      if (isLegacyRewardClaim(tx)) return await this.acceptLegacyRewardClaim(tx);
      if (isNativeMintMeDeposit(tx)) return await this.acceptNativeMintMeDeposit(tx);
      if (isNativeEthCustody(tx)) return await this.acceptNativeEthCustody(tx);
      if (isCustomTokenSync(tx)) return await this.acceptCustomTokenDeposit(tx);
      // A dropped spend must still be signed and funded on the adopted ledger:
      // the new chain may already carry the same SWARM spent from another device.
      if (tx.type === "pool_donate" && tx.from !== "system") return await this.acceptPoolDonation(tx);
      if (tx.type === "token_transfer" && tx.from !== "system") return await this.acceptSwarmTransfer(tx);
      this.addTransaction(tx);
      return this.hasTransaction(tx.id);
    } catch {
      return false;
    }
  }

  /**
   * Ledger entries a peer offers as history (an account merge sends the
   * retiring account's, so this device can settle its transfers). The peer
   * gains from what it offers, so only entries this device can verify on
   * its own come in, each through its verified acceptance path: signed
   * wallet tips, legacy reward claims, custody records, and members' signed
   * SWARM transfers and vault donations, all funded here. Anything that
   * would need a block's provenance (mining rewards, system or vault
   * entries, unsigned transfers) is refused. Entries that depend on a later
   * one get another pass. Returns the entries this ledger did not hold
   * before and now does.
   */
  async acceptPeerHistory(txs: readonly SwarmTransaction[]): Promise<SwarmTransaction[]> {
    return this.exclusive(async () => {
      const accepted: SwarmTransaction[] = [];
      let waiting = txs.filter((tx) => !!tx && typeof tx.id === "string" && typeof tx.type === "string");
      for (let pass = 0; pass < 3 && waiting.length > 0; pass++) {
        const retry: SwarmTransaction[] = [];
        for (const tx of waiting) {
          if (this.hasTransaction(tx.id)) continue;
          if (await this.acceptVerifiedHistoryEntry(tx)) accepted.push(tx);
          else retry.push(tx);
        }
        if (retry.length === waiting.length) break;
        waiting = retry;
      }
      return accepted;
    });
  }

  /** One history entry, only through a path that verifies it without a block. */
  private async acceptVerifiedHistoryEntry(tx: SwarmTransaction): Promise<boolean> {
    try {
      if (tx.type === "mining_reward" || isSelfIssuedSwarmMint(tx)) return false;
      if (tx.type === "wallet_tip") return await this.acceptWalletTip(tx);
      if (isLegacyRewardClaim(tx)) return await this.acceptLegacyRewardClaim(tx);
      if (isNativeMintMeDeposit(tx)) return await this.acceptNativeMintMeDeposit(tx);
      if (isNativeEthCustody(tx)) return await this.acceptNativeEthCustody(tx);
      if (isCustomTokenSync(tx)) return await this.acceptCustomTokenDeposit(tx);
      // Members' spends carry their signature; vault and system accounts have
      // no key, so their entries are trusted only inside a block.
      if (!isMemberAddress(tx.from)) return false;
      if (tx.type === "pool_donate") return await this.acceptPoolDonation(tx);
      if (tx.type === "token_transfer") return await this.acceptSwarmTransfer(tx);
      return false;
    } catch {
      return false;
    }
  }

  /** Run chain mutations one at a time, so concurrent appends can't interleave. */
  private mutation: Promise<unknown> = Promise.resolve();
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutation.then(fn, fn);
    this.mutation = run.catch(() => undefined);
    return run;
  }

  /**
   * Shared chain: switch to a peer's chain when the fork choice prefers it.
   * Our transactions from dropped blocks that the new chain lacks go back to
   * pending, so they're mined into the shared chain and nothing is lost.
   */
  async adoptPeerChain(incoming: SwarmBlock[]): Promise<"adopted" | "kept" | "invalid"> {
    return this.exclusive(async () => {
      if (!await this.isValidPeerChain(incoming)) return "invalid";
      // Keep our own trusted genesis object rather than the peer's copy.
      const candidate = [this.chain[0], ...incoming.slice(1)];
      // The network's checkpoint outranks every other rule: a chain that holds it
      // replaces one that doesn't, and a chain that lacks it is never adopted.
      const oursHolds = holdsCheckpoint(this.chain, this.checkpoint);
      const theirsHolds = holdsCheckpoint(candidate, this.checkpoint);
      const rescue = theirsHolds && !oursHolds;
      const plan = planAdoption(this.chain, candidate, resolveFork, Date.now(), rescue);
      // A block most voters signed is final: never switch to a chain that drops it.
      if (!plan.replace || !theirsHolds || (!rescue && plan.forkPoint <= this.getLatestCheckpoint())) {
        const salvaged = await this.salvagePeerBranch(candidate.slice(Math.max(1, plan.forkPoint)));
        if (salvaged > 0) {
          await this.persistState();
          console.log(`[Chain] Kept our chain; took ${salvaged} signed gift(s) from the peer's branch`);
        }
        return "kept";
      }
      try {
        await this.replaceChain(candidate);
      } catch (err) {
        console.warn("[Chain] Peer chain rejected:", err);
        return "invalid";
      }
      // Our dropped transactions go back through full validation against the
      // adopted ledger; a tip the new chain already spent is left out.
      let readmitted = 0;
      for (const tx of plan.requeue) if (await this.readmitTransaction(tx)) readmitted++;
      this.pruneCustomTokenPending();
      await this.sweepRefusedSpends();
      await this.persistState();
      console.log(`[Chain] Adopted peer chain (${candidate.length} blocks, fork at #${plan.forkPoint}, ${readmitted}/${plan.requeue.length} tx re-queued)`);
      return "adopted";
    });
  }

  /**
   * Append a single peer-supplied block if it extends our tip.
   * Returns true on append, false otherwise (caller may then trigger fork
   * resolution against a full chain).
   */
  async appendPeerBlock(block: SwarmBlock): Promise<boolean> {
    return this.exclusive(() => this.appendPeerBlockNow(block));
  }

  private async appendPeerBlockNow(block: SwarmBlock): Promise<boolean> {
    if (!this.hasValidRewards(block) || this.carriesForeignEntry(block)) return false;
    const tip = this.getLatestBlock();
    if (!tip) return false;
    if (block.index !== tip.index + 1) return false;
    if (block.previousHash !== tip.hash) return false;
    const recalculated = await calculateHash(block);
    if (recalculated !== block.hash) return false;
    if (!this.hasEnoughWork(block)) return false;
    if (this.checkpoint?.height === block.index && block.hash !== this.checkpoint.hash) return false;
    if (!await verifyBlockHeader(block, tip, SWARM_CONFIG.difficulty)) return false;
    if (!await verifyWitnesses(block, tip, this.participationAt(tip))) return false;

    if (!await this.validateWalletTipLedger([...this.chain, block])) return false;
    if (!validCustomTokenDepositLedger([...this.chain, block].flatMap((entry) => entry.transactions))) return false;

    this.chain.push(block);
    const included = new Set(block.transactions.map(tx => tx.id));
    this.pendingTransactions = this.pendingTransactions.filter(tx => !included.has(tx.id));
    this.pruneCustomTokenPending();
    await this.sweepRefusedSpends();
    await saveBlock(block);
    await this.persistState();
    try { recordBlockAccepted(block); } catch { /* non-fatal */ }
    recordAcceptedCromo(block);
    return true;
  }

  private pruneCustomTokenPending(): void {
    const accepted = this.chain.flatMap((block) => block.transactions);
    this.pendingTransactions = this.pendingTransactions.filter((tx) => {
      if (!validCustomTokenDepositLedger([...accepted, tx])) return false;
      accepted.push(tx);
      return true;
    });
  }

  /**
   * Ledger state after validating a prefix of blocks, keyed by the last
   * block's hash. Block hashes cover their transactions, so a later call
   * whose blocks share that prefix can resume from here instead of
   * re-walking (and re-verifying every signed tip in) the whole chain.
   */
  private ledgerCache: { length: number; tipHash: string; state: LedgerWalk } | null = null;

  /** Whether a MINTME or ETH vault trade is signed, covered and fairly priced on `ledger`. */
  private async vaultTradeStands(tx: SwarmTransaction, ledger: readonly SwarmTransaction[], poolBalance: number): Promise<boolean> {
    // Read the pool as the quote does: the smaller of its recorded flows and its balance.
    const pool = () => Math.min(vaultPool(vaultTotalsOf(ledger)), poolBalance);
    if (isNativeVaultPayout(tx)) return payoutMatchesPayment(ledger, tx, pool());
    const move = nativeVaultMove(tx);
    if (!move || !await verifyLedgerSignature(tx)) return false;
    if (isNativeVaultPayment(tx)) {
      const held = move.coin === "MINTME" ? nativeMintMeBalanceUnits(ledger, tx.from) : nativeEthBalanceUnits(ledger, tx.from);
      return held >= move.units;
    }
    if (saleFitsVault(ledger, tx, pool())) return true;
    return move.coin === "MINTME" && communityVaultCovers(ledger, (community) => saleFitsVault(ledger, tx, pool(), community));
  }

  private async validateWalletTipLedger(blocks: SwarmBlock[]): Promise<boolean> {
    return (await this.ledgerProblem(blocks)) === null;
  }

  /**
   * Walk `blocks` and return the first transaction the ledger can't accept,
   * or null when every one checks out. `unfundable` marks a SWARM spend whose
   * spender couldn't cover it even once every maturing reward ripens and every
   * later payment in the same block lands: the SWARM went elsewhere (spent
   * twice, say from another device), so waiting won't help.
   */
  private async ledgerProblem(blocks: SwarmBlock[]): Promise<LedgerProblem | null> {
    let start = 0;
    let walk: LedgerWalk;
    const cache = this.ledgerCache;
    if (cache && blocks.length > cache.length && blocks[cache.length - 1]?.hash === cache.tipHash) {
      walk = cloneLedgerWalk(cache.state);
      start = cache.length;
    } else {
      walk = { balances: new Map(), seen: new Set(), accepted: [], nonces: new Set(), maturing: [], creditReleases: [] };
    }
    const { balances, seen, accepted, nonces, maturing } = walk;
    let block!: SwarmBlock;
    const fail = (tx: SwarmTransaction): LedgerProblem => ({ tx, blockIndex: block.index, unfundable: false, shortfall: 0 });
    const breathe = createBreather();
    // Rewards from blocks under the new issuance rules wait to mature before they can be spent.
    for (let b = start; b < blocks.length; b++) {
      await breathe();
      block = blocks[b];
      for (let i = maturing.length - 1; i >= 0; i--) {
        if (!isRewardMature(maturing[i].index, block.index)) continue;
        const { to, amount } = maturing[i];
        balances.set(to, (balances.get(to) ?? 0) + amount);
        maturing.splice(i, 1);
      }
      const holdRewards = blockForbidsSelfMints(block);
      const checkSpends = blockChecksSpends(block);
      const checkEntries = blockRequiresProof(block);
      for (const tx of block.transactions) {
        if (checkEntries && (seen.has(tx.id) || !await isProvenEntry(tx) || !tokenIsThere(accepted, tx) || isStaleCreatorTrade(tx))) return fail(tx);
        if (checkEntries && isCreatorPurchase(tx) && !purchaseFitsSupply(accepted, tx)) return fail(tx);
        if (checkEntries && isKitty(tx.to) && !kittyTakes(tx, { ledger: accepted, at: Date.parse(block.timestamp) })) return fail(tx);
        if (checkEntries && isKeylessPayout(tx)) {
          const balance = balances.get(COMMUNITY_POOL) ?? 0;
          const terms = {
            ledger: accepted, signer: await ledgerSigner(tx) ?? "", at: Date.parse(block.timestamp),
            pool: Math.min(vaultPool(vaultTotalsOf(accepted)), balance),
            balance: balances.get(tx.from) ?? 0, creditReleases: walk.creditReleases,
          };
          if (!payoutStands(tx, terms)) return fail(tx);
        }
        if (isNativeMintMeDeposit(tx) && (seen.has(tx.id) || !await verifyNativeMintMeDeposit(tx, accepted))) return fail(tx);
        if (isCustomTokenSync(tx) && (seen.has(tx.id) || !await verifyCustomTokenSync(tx, accepted))) return fail(tx);
        if (isNativeEthCustody(tx)) {
          if (seen.has(tx.id) || !await verifyNativeEthCustody(tx, accepted)) return fail(tx);
          const units = nativeEthUnits(tx);
          if (isNativeEthWithdraw(tx) && (units === null || nativeEthBalanceUnits(accepted, tx.from) < units)) return fail(tx);
        }
        if (isLegacyRewardClaim(tx)) {
          if (seen.has(tx.id) || !await verifyLegacyRewardClaim(tx)) return fail(tx);
          if (accepted.some((prior) => isLegacyRewardClaim(prior) && prior.from === tx.from)) return fail(tx);
        }
        if (tx.type === "wallet_tip") {
          if (seen.has(tx.id) || !await verifyWalletTip(tx)) return fail(tx);
          const nonceKey = `${tx.from}:${tx.meta?.assetId}:${tx.nonce}`;
          if (nonces.has(nonceKey)) return fail(tx);
          nonces.add(nonceKey);
          if (isNativeMintMeTip(tx)) {
            const units = nativeMintMeUnits(tx);
            if (units === null || nativeMintMeBalanceUnits(accepted, tx.from) < units) return fail(tx);
          } else if (isNativeEthTip(tx)) {
            const units = nativeEthUnits(tx);
            if (units === null || nativeEthBalanceUnits(accepted, tx.from) < units) return fail(tx);
          } else if (isCustomTokenTip(tx)) {
            if (!canSettleCustomTokenTip(accepted, tx)) return fail(tx);
          } else if (isCreatorTokenTip(tx)) {
            if (!canSettleCreatorTokenTip(accepted, tx)) return fail(tx);
          } else if ((balances.get(tx.from) ?? 0) < (tx.amount ?? 0)) return fail(tx);
        }
        if (checkSpends && isCheckedSwarmSpend(tx)) {
          if (seen.has(tx.id)) return fail(tx);
          if (tx.type === "pool_donate" ? !await verifyPoolDonation(tx) : (isMemberAddress(tx.from) && !await verifySwarmTransfer(tx))) return fail(tx);
        }
        if ((checkSpends && isCheckedSwarmSpend(tx)) || (checkEntries && tx.type !== "mining_reward" && tx.type !== "wallet_tip" && !isLegacyRewardClaim(tx))) {
          const need = -this.applyTransactionToBalance(tx, tx.from);
          const have = balances.get(tx.from) ?? 0;
          // An entry that takes nothing needs nothing: old history left some accounts below zero.
          if (need !== 0 && (!(need >= 0) || have + 1e-9 < need)) {
            const ripening = maturing.reduce((sum, m) => sum + (m.to === tx.from ? m.amount : 0), 0);
            const arriving = block.transactions.slice(block.transactions.indexOf(tx) + 1)
              .reduce((sum, later) => sum + Math.max(0, later.from === tx.from ? 0 : this.applyTransactionToBalance(later, tx.from)), 0);
            const shortfall = need - (have + ripening + arriving);
            return { tx, blockIndex: block.index, unfundable: need >= 0 && shortfall > 1e-9, shortfall: need >= 0 ? shortfall : Infinity };
          }
        }
        if (isNativeVaultPayment(tx) || isNativeVaultPayout(tx) || isNativeVaultSale(tx)) {
          if (seen.has(tx.id)) return fail(tx);
          if (!await this.vaultTradeStands(tx, accepted, balances.get(COMMUNITY_POOL) ?? 0)) {
            return { tx, blockIndex: block.index, unfundable: true, shortfall: Infinity };
          }
        }
        seen.add(tx.id);
        accepted.push(tx);
        if (isCreditRelease(tx)) {
          const at = Date.parse(block.timestamp);
          walk.creditReleases = [...recentReleases(walk.creditReleases, at), { at, amount: Number(tx.amount) || 0 }];
        }
        if (holdRewards && tx.type === "mining_reward") {
          maturing.push({ index: block.index, to: tx.to, amount: this.applyTransactionToBalance(tx, tx.to) });
          continue;
        }
        for (const address of new Set([tx.from, tx.to])) {
          balances.set(address, (balances.get(address) ?? 0) + this.applyTransactionToBalance(tx, address));
        }
      }
      // Remember the state at the last block with a hash (a draft block being
      // mined has none yet, and never becomes a resume point).
      if (b === blocks.length - 1 || (b === blocks.length - 2 && !blocks[b + 1]?.hash)) {
        if (typeof block.hash === "string" && block.hash) {
          this.ledgerCache = { length: b + 1, tipHash: block.hash, state: cloneLedgerWalk(walk) };
        }
      }
    }
    return null;
  }
}

/** Mined-block balances up to a tip, with rewards still waiting to mature. */
interface ConfirmedBalances {
  length: number;
  tipHash: string;
  settled: Map<string, number>;
  maturing: { index: number; address: string; amount: number }[];
}

/** The first transaction a ledger walk refused, and whether it can never be funded. */
interface LedgerProblem {
  tx: SwarmTransaction;
  blockIndex: number;
  unfundable: boolean;
  /** For an unfundable spend: how much SWARM the spender is short by. */
  shortfall: number;
}

/** Running state of a wallet-ledger walk over blocks. */
interface LedgerWalk {
  balances: Map<string, number>;
  seen: Set<string>;
  accepted: SwarmTransaction[];
  nonces: Set<string>;
  maturing: { index: number; to: string; amount: number }[];
  /** SWARM the Market Vault released for Credits in the last day. */
  creditReleases: CreditRelease[];
}

function cloneLedgerWalk(w: LedgerWalk): LedgerWalk {
  return {
    balances: new Map(w.balances),
    seen: new Set(w.seen),
    accepted: w.accepted.slice(),
    nonces: new Set(w.nonces),
    maturing: w.maturing.map((m) => ({ ...m })),
    creditReleases: w.creditReleases.slice(),
  };
}

let chainInstance: SwarmChain | null = null;

export function getSwarmChain(): SwarmChain {
  if (!chainInstance) {
    chainInstance = new SwarmChain(NETWORK_CHECKPOINT);
  }
  return chainInstance;
}
