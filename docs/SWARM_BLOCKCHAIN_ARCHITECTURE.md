# SWARM Blockchain Architecture

## Executive Summary

SWARM (Swarm-Space) is a custom proof-of-work blockchain built for decentralized social networking and content monetization. It integrates mining, NFT minting, profile tokens, cross-chain bridges, and a deflationary token economy—all distributed via a peer-to-peer mesh network for true decentralization.

**Chain Name:** Swarm-Space  
**Native Token:** SWARM  
**Consensus:** SHA-256 Proof of Work on 30 s beats, with v2 signed headers, golden-ratio mining spots, signed endorsements/checkpoints, and UQRC-scored fork choice (see [Current Consensus & Execution](#current-consensus--execution-2026))  
**Distribution:** P2P Mesh Network  
**Storage:** Local-first IndexedDB  
**Genesis Block:** Dynamic (per user node)

---

## Table of Contents

1. [Core Architecture](#core-architecture)
2. [Blockchain Fundamentals](#blockchain-fundamentals)
3. [Transaction Types](#transaction-types)
4. [Mining System](#mining-system)
5. [Token Economics](#token-economics)
6. [NFT System](#nft-system)
7. [Profile Token System](#profile-token-system)
8. [Burn Mechanisms](#burn-mechanisms)
9. [Cross-Chain Bridges](#cross-chain-bridges)
10. [P2P Distribution](#p2p-distribution)
11. [Storage Layer](#storage-layer)
12. [Security Model](#security-model)
13. [API Reference](#api-reference)
14. [Performance & Scalability](#performance--scalability)
15. [Future Roadmap](#future-roadmap)

---

## Core Architecture

### System Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     SWARM Blockchain                        │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │   Mining     │  │     NFT      │  │   Profile    │    │
│  │   Engine     │  │   System     │  │   Tokens     │    │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘    │
│         │                  │                  │            │
│         └──────────────────┼──────────────────┘            │
│                            │                               │
│                   ┌────────▼────────┐                      │
│                   │  SwarmChain     │                      │
│                   │  Core Engine    │                      │
│                   └────────┬────────┘                      │
│                            │                               │
│         ┌──────────────────┼──────────────────┐           │
│         │                  │                  │           │
│  ┌──────▼───────┐  ┌──────▼───────┐  ┌──────▼───────┐   │
│  │  Transaction │  │    Block     │  │   Merkle     │   │
│  │  Validation  │  │   Mining     │  │    Tree      │   │
│  └──────────────┘  └──────────────┘  └──────────────┘   │
│                                                           │
└───────────────────────┬───────────────────────────────────┘
                        │
        ┌───────────────┼───────────────┐
        │               │               │
┌───────▼──────┐ ┌─────▼──────┐ ┌─────▼──────┐
│   IndexedDB  │ │  P2P Mesh  │ │   Credit   │
│   Storage    │ │  Network   │ │   System   │
└──────────────┘ └────────────┘ └────────────┘
```

### Technology Stack

**Frontend:**
- React 18 + TypeScript
- IndexedDB for local chain storage
- Web Crypto API for hashing

**Blockchain:**
- Custom PoW implementation
- SHA-256 hashing
- Merkle tree verification
- Dynamic difficulty adjustment

**Networking:**
- PeerJS for WebRTC connections
- GUN.js for data synchronization
- Custom gossip protocol

**Integration:**
- Credit system ↔ SWARM tokens (1:1 mapping)
- Achievements ↔ NFT wrapping
- Profile tokens ↔ NFT post locking

---

## Blockchain Fundamentals

### Block Structure

```typescript
interface SwarmBlock {
  index: number;                    // Sequential block number
  timestamp: string;                // ISO 8601 timestamp
  transactions: SwarmTransaction[]; // Included transactions
  previousHash: string;             // Link to previous block
  hash: string;                     // Block hash (PoW validated)
  nonce: number;                    // Mining nonce
  difficulty: number;               // Mining difficulty (leading zeros)
  miner?: string;                   // Miner's address (userId)
  merkleRoot: string;               // Transaction Merkle root
}
```

### Transaction Structure

```typescript
interface SwarmTransaction {
  id: string;                       // Unique transaction ID
  type: TransactionType;            // Transaction type (see below)
  from: string;                     // Sender address
  to: string;                       // Recipient address
  amount?: number;                  // SWARM amount (optional)
  tokenId?: string;                 // NFT/Token ID (optional)
  nftData?: NFTMetadata;            // NFT metadata (optional)
  timestamp: string;                // ISO 8601 timestamp
  signature: string;                // Cryptographic signature
  publicKey: string;                // Sender's public key
  nonce: number;                    // Transaction nonce
  fee: number;                      // Transaction fee in SWARM
  meta?: Record<string, unknown>;   // Additional metadata
}
```

### Genesis Block

Each node creates its own genesis block on first initialization:

```typescript
const genesisBlock: SwarmBlock = {
  index: 0,
  timestamp: SWARM_CONFIG.genesisTimestamp,
  transactions: [],
  previousHash: "0",
  hash: calculateHash(genesisBlock),
  nonce: 0,
  difficulty: 4,
  merkleRoot: calculateMerkleRoot([]),
};
```

### Chain Validation

**Hash Validation:**
```typescript
currentBlock.hash === calculateHash(currentBlock)
```

**Chain Linkage:**
```typescript
currentBlock.previousHash === previousBlock.hash
```

**Proof of Work:**
```typescript
currentBlock.hash.substring(0, difficulty) === "0".repeat(difficulty)
```

**Merkle Root:**
```typescript
currentBlock.merkleRoot === calculateMerkleRoot(currentBlock.transactions)
```

---

## Transaction Types

### Supported Transaction Types

```typescript
type TransactionType = 
  | "token_transfer"        // SWARM transfers between users
  | "token_mint"            // New SWARM creation (mining rewards)
  | "token_burn"            // SWARM destruction (deflationary)
  | "nft_mint"              // NFT creation
  | "nft_transfer"          // NFT ownership transfer
  | "nft_burn"              // NFT destruction
  | "achievement_wrap"      // Achievement → NFT conversion
  | "badge_wrap"            // Badge → NFT conversion
  | "reward_claim"          // Claim accumulated rewards
  | "mining_reward"         // Block mining reward
  | "profile_token_deploy"  // Profile token deployment
  | "credit_sync"           // Credit system synchronization
```

### Transaction Lifecycle

1. **Creation:** Transaction object created with required fields
2. **Validation:** `isValidTransaction()` checks structure and balances
3. **Pending Pool:** Added to `pendingTransactions` array
4. **Block Inclusion:** Miner includes in next block
5. **Mining:** Block mined with PoW validation
6. **Confirmation:** Block added to chain
7. **Finality:** Transaction considered confirmed

---

## Mining System

### Mining Configuration

```typescript
const SWARM_CONFIG = {
  name: "Swarm-Space",
  ticker: "SWARM",
  decimals: 18,
  blockTime: 30000,           // 30 seconds target
  difficulty: 4,              // 4 leading zeros
  miningReward: 50,           // 50 SWARM per block
  halvingInterval: 210000,    // Halving every 210k blocks
  maxSupply: 21000000,        // 21M SWARM total
};
```

### Current Consensus & Execution (2026)

The `SWARM_CONFIG` values above are still live (`src/lib/blockchain/types.ts`): SHA-256 PoW at difficulty 4, a 50 SWARM reward halving every 210,000 blocks, 21M max supply. The classic loop described below is the core, but the chain now layers several rules on top:

- **30-second beats** — one counted block per `CADENCE_SPACING_MS = 30_000` (`chainCatchup.ts`).
- **v2 signed block headers** (`blockHeader.ts`) — version, epoch, tick, producer, clock session and difficulty are hashed with the block, and the producer signs the finished hash with the identity key from their vault. Required from the new-rules cutoff.
- **Golden-ratio manifold scheduling** (`manifold.ts`) — each miner gets a spot on a Fibonacci lattice within the first 80% of a beat and starts work when the beat reaches it, so miners don't all race at the beat's first moment. Spots shift by one step each beat. They decide when an honest miner starts, not what is valid.
- **Bitcoin-style issuance** (`issuance.ts`) — the single `mining_reward` in each block is the only way new SWARM enters the chain; 95% goes to the miner and 5% (`POOL_REWARD_SHARE`) to the community pool, and rewards mature after 20 blocks.
- **Endorsements, witnesses and checkpoints** (`endorsements.ts`, `witnesses.ts`) — peers sign at most one block per height; a block whose child records agreements from a majority of eligible voters becomes a checkpoint that peers never abandon.
- **Checkpoint** (`checkpoint.ts`) — one block of the live SWARM history is written into the app; every chain must contain it, and every later block must meet the full difficulty with a signed header.
- **Entry proof** (`ledgerRules.ts`) — in blocks stamped from 5 January 2027, only entry kinds listed there are allowed, each signed by the member it belongs to and moving only SWARM that is there.
- **Payout terms** (`payoutRules.ts`) — from the same date, what leaves the Market Vault, a creator vault, a sale escrow, a pub table or a Trading Stand must match an entry already on the ledger: who it goes to, what it answers, how much, once. SWARM the Market Vault releases for Credits is limited to 10% of its liquid SWARM a day, for everyone together. Who won a pub game, and where goods sold to a stand were gathered, are not on the ledger and are not checked by it.
- **Fork choice** — `chain.ts` calls `resolveFork()` from `chainHealthBridge.ts` (most proof of work after the split, then the lowest tip hash), and `chainCatchup.ts` sends returning peers only the blocks they lack.
- **Multi-chain** (`multiChainManager.ts`, `coinDeployment.ts`) — users can deploy their own coin (sub-chain) and switch the active chain; mining targets only the active chain.
- **Private cell chains** (`src/lib/blockchain/cellChain/`) — every User Cell is its own chain with its own coin, mined only by members on the cell's signed roster under the shared chain's rules (same PoW difficulty, 30 s beats, v2 headers, reward size and halving, 95/5 split, 20-block maturity). Mining a cell never creates SWARM.
- **MintMe worker mining** (`src/lib/blockchain/mintmeMiner/`) — a separate, opt-in miner (switched on from the Node Dashboard) that hashes MintMe's Lyra2v2-Webchain in a client worker using a bundled C→WASM engine (`public/wasm/lyra2v2.wasm`, fetched only after the hydrated mining service starts it) over a stratum bridge. Most of the work is mined for the owner of the server it runs through, with small shares for the peer mining and the community pool (`miningSplit.ts`). It does not produce SWARM blocks.

### Mining Process

**1. Start Mining:**
```typescript
await startMining(userId);
```

**2. Mining Loop:**
```typescript
while (status === "active") {
  const block = await chain.minePendingTransactions(minerAddress);
  if (block) {
    session.blocksFound++;
    session.totalReward += miningReward;
    emitMiningEvent(block);
  }
  await throttle(100ms); // Prevent browser freeze
}
```

**3. Proof of Work:**
```typescript
const target = "0".repeat(difficulty);
while (hash.substring(0, difficulty) !== target) {
  block.nonce++;
  block.hash = calculateHash(block);
  
  // Async breathing room every 1000 attempts
  if (block.nonce % 1000 === 0) {
    await sleep(0);
  }
}
```

**4. Block Reward:**
```typescript
const rewardTx: SwarmTransaction = {
  id: generateTransactionId(),
  type: "mining_reward",
  from: "system",
  to: minerAddress,
  amount: miningReward,
  fee: 0,
  meta: { reward: true }
};
```

### Mining Session Management

**Session States:**
- `active` - Mining in progress
- `paused` - Mining stopped, can be resumed
- `completed` - Mining ended

**Operations:**
```typescript
await startMining(userId);    // Begin mining
await pauseMining(userId);    // Temporarily stop
await resumeMining(userId);   // Continue from pause
await stopMining(userId);     // End session
```

### Hash Rate Calculation

```typescript
hashRate = totalHashes / elapsedSeconds
```

### Halving Mechanism

```typescript
if (blockIndex % halvingInterval === 0) {
  miningReward = miningReward / 2;
}
```

**Halving Schedule:**
- Block 0-210,000: 50 SWARM/block
- Block 210,001-420,000: 25 SWARM/block
- Block 420,001-630,000: 12.5 SWARM/block
- ...continues until max supply reached

---

## Token Economics

### Supply Dynamics

**Total Supply Formula:**
```typescript
totalSupply = Σ(mining_rewards) + Σ(token_mints) - Σ(token_burns)
```

**Circulating Supply:**
```typescript
circulatingSupply = totalSupply - lockedTokens - burnedTokens
```

### Credits vs. SWARM

Credits and SWARM are separate balances. Credits balances are kept on each member's own device, not on the chain; a transfer carries its sender's signature (`src/lib/p2p/creditProof.ts`), and from 5 January 2027 an unsigned one is refused. Credits are earned for activity (posts, comments, achievements) and spent on things like hype and creator-token deployment. New SWARM only enters the chain through block `mining_reward`s (`issuance.ts`); self-issued `token_mint`s are not accepted from other devices. Mining screens show SWARM from those rewards alone (`useMinedSwarm`, `getMinedRewards`); relays, heartbeats and other mesh counters are activity and are never shown as SWARM. The legacy credit-wrap queue in `creditWrapping.ts` (100 credits → 1 SWARM) has no UI entry point.
- Burning credits → Token burn

### Deflationary Mechanisms

**1. Daily Quantum Burn:**
```typescript
const DAILY_BURN = 0.3; // SWARM per user per day
```
- Processed once per day per user
- Protects against negative balances
- Creates scarcity over time

**2. Hype Burn:**
```typescript
const HYPE_COST = 5;              // SWARM
const HYPE_BURN_PERCENTAGE = 0.2; // 20% burned
const burned = HYPE_COST * 0.2;   // 1 SWARM
const toCreator = HYPE_COST * 0.8; // 4 SWARM
```

**3. Profile Token Lock Burn:**
- Tokens locked in NFT posts are permanently removed
- No recovery mechanism
- Creates profile token scarcity

### Balance Calculation

```typescript
balance = Σ(credits_earned) 
        - Σ(credits_spent) 
        - Σ(credits_burned)
        + Σ(mining_rewards)
```

**On-Chain Verification:**
```typescript
getBalance(address): number {
  let balance = 0;
  for (const block of chain) {
    for (const tx of block.transactions) {
      if (tx.from === address) balance -= tx.amount + tx.fee;
      if (tx.to === address) balance += tx.amount;
    }
  }
  return balance;
}
```

---

## NFT System

### NFT Structure

```typescript
interface NFTMetadata {
  tokenId: string;                  // Unique NFT identifier
  name: string;                     // NFT title
  description: string;              // NFT description
  image?: string;                   // Image URL/reference
  attributes: NFTAttribute[];       // Trait metadata
  achievementId?: string;           // Source achievement (if wrapped)
  badgeId?: string;                 // Source badge (if wrapped)
  rarity?: string;                  // common|uncommon|rare|epic|legendary
  mintedAt: string;                 // ISO 8601 timestamp
  minter: string;                   // Creator address
}
```

### NFT Attribute Types

```typescript
interface NFTAttribute {
  trait_type: string;
  value: string | number;
  display_type?: "number" | "boost_number" | "boost_percentage" | "date";
}
```

**Example Attributes:**
```json
[
  { "trait_type": "Category", "value": "node" },
  { "trait_type": "Rarity", "value": "epic" },
  { "trait_type": "Credit Reward", "value": 100, "display_type": "number" },
  { "trait_type": "Unlocked At", "value": "2025-01-15T10:30:00Z", "display_type": "date" }
]
```

### Achievement → NFT Wrapping

```typescript
const { nft, transaction } = await wrapAchievementAsNFT({
  achievement: AchievementDefinition,
  progress: AchievementProgressRecord,
  owner: userId
});
```

**Blockchain Transaction:**
- Type: `nft_mint`
- From: `system`
- To: `owner`
- Fee: 0 SWARM
- Includes full NFT metadata

### Badge → NFT Wrapping

```typescript
const { nft, transaction } = await wrapBadgeAsNFT({
  badgeId: string,
  badgeTitle: string,
  badgeDescription: string,
  badgeCategory: string,
  owner: string,
  rarity?: string,
  imageUrl?: string
});
```

### NFT Transfers

```typescript
const transaction = await transferNFT({
  tokenId: string,
  from: string,
  to: string,
  fee?: number // Optional transfer fee
});
```

**Transfer Validation:**
- Ownership verification
- NFT existence check
- Balance check for fees

### NFT Burning

```typescript
const transaction = await burnNFT({
  tokenId: string,
  owner: string,
  reason: string
});
```

**Burn Effects:**
- NFT permanently destroyed
- On-chain record preserved
- Cannot be recovered

### NFT Queries

```typescript
// Get all NFTs for an address
const nfts = await getUserNFTs(address);

// Get specific NFT metadata
const nft = await getNFTMetadata(tokenId);
```

---

## Profile Token System

See [`PROFILE_TOKEN_SYSTEM.md`](./PROFILE_TOKEN_SYSTEM.md) for comprehensive documentation.

**Quick Reference:**
- Deployment cost: 25 credits + 5 SWARM at baseline (scales with the community pool; see `deployPricing.ts`)
- Initial supply: 4,000 tokens (40% of max)
- Max supply: 10,000 tokens
- Unlock rate: 0.1 tokens per credit earned (100 per 1,000 credits)
- Redeployment: Allowed only if never used (charges the deployment price again)
- Monetization: walled posts priced in the creator token

---

## Burn Mechanisms

### 1. Daily Quantum Burn

**Purpose:** Create deflationary pressure and reward active users

**Implementation:**
```typescript
async function processDailyBurn(userId: string) {
  const today = new Date().toISOString().split("T")[0];
  const lastBurn = getLastBurnDate();
  
  if (lastBurn === today) return; // Already burned
  
  const balance = await getCreditBalance(userId);
  if (balance <= 0) return; // Protect from negative
  
  const burnAmount = Math.min(DAILY_BURN, balance);
  
  await burnSwarm({
    from: userId,
    amount: burnAmount,
    reason: "Daily quantum metrics computation"
  });
  
  setLastBurnDate(today);
}
```

**Trigger:** 
- On app startup
- Hourly background check

**Burn Transaction:**
```typescript
{
  type: "token_burn",
  from: userId,
  to: "0x0",
  amount: 0.3,
  meta: { reason: "Daily quantum metrics computation" }
}
```

### 2. Hype Burn

**Triggered on:** NFT post "hype" action

**Flow:**
1. User pays 5 SWARM to hype post
2. 1 SWARM (20%) burned
3. 4 SWARM (80%) to post creator
4. User receives +1 profile token reward

### 3. Profile Token Lock Burn

**Triggered on:** NFT post creation with token lock

**Flow:**
1. User creates NFT post
2. Locks 1-100 profile tokens
3. Tokens burned from supply
4. Supply permanently reduced
5. NFT post becomes tradeable

---

## Cross-Chain Bridges

### Bridge Architecture

```typescript
interface CrossChainBridge {
  id: string;
  sourceChain: ChainType;
  targetChain: ChainType;
  tokenAddress?: string;          // External chain contract
  bridgeContract?: string;        // Bridge smart contract
  status: "active" | "pending" | "completed" | "failed";
  amount: number;
  fee: number;
  timestamp: string;
}

type ChainType = "swarm-space" | "ethereum" | "polygon" | "bsc" | "custom";
```

### Bridge Operations

**Lock & Mint (SWARM → External):**
1. Lock SWARM tokens on SWARM chain
2. Emit bridge event
3. Bridge oracle detects lock
4. Mint wrapped SWARM on target chain

**Burn & Release (External → SWARM):**
1. Burn wrapped SWARM on external chain
2. Emit burn event
3. Bridge oracle detects burn
4. Release locked SWARM on SWARM chain

### Supported Chains (Planned)

- **Ethereum:** ERC-20 wrapped SWARM
- **Polygon:** Low-fee L2 transfers
- **BSC:** Binance Smart Chain compatibility
- **Custom:** Private/enterprise chains

### Bridge Security

**Multi-Signature Validation:**
- Requires 3/5 oracle signatures
- Time-locked withdrawals (24hr)
- Maximum bridge amount limits

**Oracle Network:**
- Decentralized validator nodes
- Stake requirements for oracles
- Slashing for malicious behavior

---

## P2P Distribution

### Network Architecture

```
User Node A ←→ Peer Node B
     ↕              ↕
Peer Node C ←→ Peer Node D
     ↕              ↕
User Node E ←→ Peer Node F
```

### Chain Synchronization

**Gossip Protocol:**
1. Node mines new block
2. Broadcast to connected peers
3. Peers validate block
4. Peers re-broadcast to their peers
5. Full network convergence

**Conflict Resolution (UQRC-Aware — 2026-04):**
- `chainCatchup.ts → planAdoption()` weighs paced history first; on a tie
  `chainHealthBridge.ts → resolveFork()` takes the chain with more proof of
  work after the split, then the lower tip hash. Only the blocks decide, so
  every device makes the same choice. (Until December 2026 each device's own
  field curvature decided, which could differ from device to device.)
- A chain must hold the network's checkpoint (`checkpoint.ts`, SWARM block
  8,758). One that holds it replaces one that doesn't; one that lacks it is
  never adopted. Witness checkpoints settle later blocks.
- Accepted blocks inject positive reward bumps on axis 2 (reward axis);
  rejected forks inject a small negative bump — observable as `lastReorg`
  and `deltaQ` in `useChainBridgeStatus`.

**Smoothed Tip Pin:**
- The active tip is pinned on axis 2 at a site that is an EWMA (factor 0.25)
  of recent block-hash projections. This low-pass filter prevents transient
  reorgs from whipping the lattice while still tracking the chain's center
  of mass.

### Transaction Propagation

```typescript
// Transaction added to pending pool
chain.addTransaction(transaction);

// P2P broadcast
p2pNetwork.broadcast({
  type: "new-transaction",
  payload: transaction
});

// Peers receive and validate
peer.on("new-transaction", (tx) => {
  if (chain.isValidTransaction(tx)) {
    chain.addTransaction(tx);
  }
});
```

### Block Propagation

```typescript
// Block mined
const block = await chain.minePendingTransactions(minerAddress);

// P2P broadcast
p2pNetwork.broadcast({
  type: "new-block",
  payload: block
});

// Peers receive and validate
peer.on("new-block", (block) => {
  if (chain.isValidBlock(block)) {
    chain.addBlock(block);
  }
});
```

### Known Peer IDs

**Auto-Connect Peers:**
- `peer-c99d22420d76-mhjpqwnr-9n02yin`
- `peer-fc6ea1c770f8-mhjpq7fc-trrbbig`

**Bootstrap Process:**
1. Connect to known peers on startup
2. Exchange peer lists
3. Expand connection pool
4. Maintain 3-8 active connections

---

## Storage Layer

### IndexedDB Schema

**Blockchain Stores:**
```typescript
"blockchain"         // Chain state
"tokenBalances"      // User balances
"nfts"               // NFT metadata
"bridges"            // Bridge transactions
"miningSessions"     // Mining history
"profileTokens"      // Profile token deployments
"profileTokenHoldings" // Token ownership
"tokenUnlockStates"  // Unlock progress
```

**Transaction Stores:**
```typescript
"creditTransactions" // Credit history
"creditBalances"     // User balances
```

### Data Persistence

**Chain State:**
```typescript
interface ChainState {
  chain: SwarmBlock[];
  pendingTransactions: SwarmTransaction[];
  difficulty: number;
  miningReward: number;
  totalSupply: number;
  circulatingSupply: number;
  lastBlockTime: string;
}
```

**Auto-Save Triggers:**
- New transaction added
- Block mined
- Balance updated
- Token transferred

### Data Integrity

**Merkle Tree Verification:**
```typescript
function calculateMerkleRoot(transactions: SwarmTransaction[]): string {
  if (transactions.length === 0) return "";
  
  let hashes = transactions.map(tx => calculateHash(tx));
  
  while (hashes.length > 1) {
    const newLevel = [];
    for (let i = 0; i < hashes.length; i += 2) {
      const combined = hashes[i] + (hashes[i + 1] || hashes[i]);
      newLevel.push(sha256(combined));
    }
    hashes = newLevel;
  }
  
  return hashes[0];
}
```

---

## Security Model

### Cryptographic Primitives

**Hashing:** SHA-256  
**Signatures:** Ed25519 (planned)  
**Encryption:** AES-256-GCM (for P2P)

### Transaction Validation

```typescript
isValidTransaction(tx: SwarmTransaction): boolean {
  // Structure validation
  if (!tx.id || !tx.type || !tx.from || !tx.to) return false;
  
  // Amount validation
  if (tx.amount !== undefined && tx.amount < 0) return false;
  
  // Balance check
  const balance = getBalance(tx.from);
  if (balance < tx.amount + tx.fee) return false;
  
  // Signature verification (planned)
  // if (!verifySignature(tx.signature, tx.publicKey)) return false;
  
  return true;
}
```

### Block Validation

```typescript
isValidBlock(block: SwarmBlock): boolean {
  // Hash validation
  if (block.hash !== calculateHash(block)) return false;
  
  // Previous hash linkage
  if (block.previousHash !== previousBlock.hash) return false;
  
  // Proof of work
  const target = "0".repeat(block.difficulty);
  if (!block.hash.startsWith(target)) return false;
  
  // Merkle root validation
  if (block.merkleRoot !== calculateMerkleRoot(block.transactions)) {
    return false;
  }
  
  return true;
}
```

### Double-Spend Prevention

**UTXO Model (Future):**
- Track unspent transaction outputs
- Prevent spending same UTXO twice

**Current Model:**
- Balance checks before transaction
- Sequential transaction ordering
- Nonce-based replay protection

### 51% Attack Resistance

**Mitigation Strategies:**
- Distributed mining across P2P network
- Checkpoint blocks signed by core nodes
- Social consensus for chain forks

---

## API Reference

### Chain Operations

```typescript
// Get chain instance
const chain = getSwarmChain();

// Get latest block
const block = chain.getLatestBlock();

// Add transaction
chain.addTransaction(transaction);

// Mine pending transactions
const block = await chain.minePendingTransactions(minerAddress);

// Validate chain
const isValid = chain.isChainValid();

// Get balance
const balance = chain.getBalance(address);

// Get total supply
const supply = chain.getTotalSupply();
```

### Mining API

```typescript
// Start mining
const session = await startMining(userId);

// Pause mining
await pauseMining(userId);

// Resume mining
await resumeMining(userId);

// Stop mining
await stopMining(userId);

// Get mining stats
const stats = await getMiningStats(userId);
```

### NFT API

```typescript
// Wrap achievement as NFT
const { nft, transaction } = await wrapAchievementAsNFT({
  achievement, progress, owner
});

// Wrap badge as NFT
const { nft, transaction } = await wrapBadgeAsNFT({
  badgeId, badgeTitle, badgeDescription, badgeCategory, owner
});

// Transfer NFT
const transaction = await transferNFT({ tokenId, from, to });

// Burn NFT
const transaction = await burnNFT({ tokenId, owner, reason });

// Get user NFTs
const nfts = await getUserNFTs(address);
```

### Token API

```typescript
// Deploy profile token
const { token, transaction } = await deployProfileToken({
  userId, name, ticker, description, image
});

// Mint profile tokens
const transaction = await mintProfileToken({
  userId, amount, recipient
});

// Get profile token
const token = await getUserProfileToken(userId);

// Check unlock progress
const progress = await getTokenUnlockProgress(userId);
```

### Bridge API (Planned)

```typescript
// Initiate bridge transfer
const bridge = await initiateBridge({
  sourceChain: "swarm-space",
  targetChain: "ethereum",
  amount: 1000,
  recipient: "0x..."
});

// Check bridge status
const status = await getBridgeStatus(bridgeId);

// Complete bridge transfer
await completeBridge(bridgeId);
```

---

## Performance & Scalability

### Current Limitations

**Block Time:** 30 seconds target  
**Transactions per Block:** Unlimited (limited by mining time)  
**Chain Storage:** Local IndexedDB (browser storage limits)  
**Mining Performance:** Single-threaded JavaScript

### Optimization Strategies

**1. Web Workers for Mining:**
```typescript
const miningWorker = new Worker("mining-worker.js");
miningWorker.postMessage({ block, difficulty });
miningWorker.onmessage = (e) => {
  const minedBlock = e.data;
  chain.addBlock(minedBlock);
};
```

**2. Bloom Filters for Transaction Lookup:**
- Reduce IndexedDB queries
- Fast membership testing
- Minimal false positives

**3. Sharded Chain Storage:**
- Archive old blocks
- Keep recent blocks in memory
- On-demand block loading

**4. Pruned Nodes:**
- Store only recent blocks
- Rely on full nodes for history
- Reduced storage footprint

### Scalability Projections

**Current Capacity:**
- ~100 transactions per block
- ~120 blocks per hour
- ~12,000 transactions per hour

**Optimized Capacity (Phase 2):**
- ~1,000 transactions per block
- ~120 blocks per hour
- ~120,000 transactions per hour

**Sharded Capacity (Phase 3):**
- Multiple parallel chains
- Cross-shard communication
- ~1M+ transactions per hour

---

## Future Roadmap

### Phase 1: Signature Implementation (Q1 2025)
- Ed25519 signature generation
- Transaction signature verification
- Public/private key management
- Secure key storage in browser

### Phase 2: Smart Contracts (Q2 2025)
- WASM-based contract execution
- Contract deployment transactions
- State storage and retrieval
- Gas metering system

### Phase 3: Cross-Chain Bridges (Q2 2025)
- Ethereum bridge contracts
- Polygon L2 integration
- BSC compatibility
- Oracle network deployment

### Phase 4: Layer 2 Solutions (Q3 2025)
- Payment channels
- State channels for instant transactions
- Optimistic rollups
- ZK-rollups for privacy

### Phase 5: Sharding (Q4 2025)
- Multiple parallel chains
- Beacon chain coordination
- Cross-shard messaging
- Dynamic shard rebalancing

### Phase 6: Enterprise Features (2026)
- Private chain deployment
- Permissioned nodes
- KYC/AML compliance
- Regulatory reporting tools

---

## UQRC Field Coupling (Implemented 2026-04)

The blockchain is no longer decoupled from the project's physics engine.
A single seam — `src/lib/blockchain/chainHealthBridge.ts` — bridges chain
events to the UQRC field on the **reward axis (μ=2)**:

| Event                        | Field effect                                     |
|------------------------------|--------------------------------------------------|
| Block accepted (mined/adopted) | `inject({reward: +, axis: 2})` scaled by tx count |
| Fork rejected                | `inject({reward: -0.3, axis: 2})` (small bump)   |
| Tip update                   | EWMA-smoothed `pinSite()` on axis 2              |

**Reads from field (decisions made by physics):**
- None today. `resolveFork()` decides from the blocks alone; the field only
  feels the outcome.
- Future: mempool ordering via `selectByMinCurvature` (planned, not yet wired).

**Observability:**
- `useChainBridgeStatus()` exposes `smoothedTipSite`, `pinAgeMs`,
  `acceptedBlocks`, `acceptedForks`, `rejectedForks`, and `lastReorg`
  (`fromHash`, `toHash`, `depth`, `deltaQ`).
- Surfaced in `AppHealthBadge` and available to `NodeDashboard`.

**Wiring:**
- `chain.ts` → calls `recordBlockAccepted()` after successful append.
- `chain.ts` → calls `resolveFork()` when paced history ties.
- (`hybridOrchestrator.ts` used to forward adopted peer blocks here; it was
  retired with the hybrid P2P layer in 2026-04.)
- `main.tsx` → calls `bootstrapChainBridge(getSwarmChain().getLatestBlock())`
  at boot to pin the existing tip.

See [`PROJECT_SOURCE_OF_TRUTH.md`](PROJECT_SOURCE_OF_TRUTH.md) §3 for the
axis-2 reward-axis contract.

---

## Development Guidelines

### Adding New Transaction Types

1. Define type in `src/lib/blockchain/types.ts`
2. Add validation in `SwarmChain.isValidTransaction()`
3. Implement transaction creator function
4. Add P2P broadcast logic
5. Update UI components

### Implementing New Features

1. Design transaction structure
2. Write tests for validation
3. Implement core logic
4. Add UI integration
5. Document in this file

### Testing Checklist

- [ ] Transaction validation
- [ ] Block validation
- [ ] Chain integrity
- [ ] P2P synchronization
- [ ] Balance calculations
- [ ] Burn mechanisms
- [ ] NFT operations
- [ ] Profile token flows

---

## Troubleshooting

### Chain Not Syncing

**Symptoms:** Transactions not appearing, blocks not propagating

**Solutions:**
1. Check P2P connections: `p2pNetwork.getConnectedPeers()`
2. Verify known peer IDs are reachable
3. Clear IndexedDB and resync from peers
4. Check browser console for errors

### Mining Not Working

**Symptoms:** No blocks found, low hash rate

**Solutions:**
1. Check if mining session is active
2. Verify pending transactions exist
3. Lower difficulty for testing
4. Check CPU throttling in DevTools

### Balance Discrepancies

**Symptoms:** Balance doesn't match expected value

**Solutions:**
1. Verify all transactions on-chain
2. Check for pending transactions
3. Recalculate balance from genesis
4. Validate chain integrity with `isChainValid()`

### NFT Not Appearing

**Symptoms:** NFT minted but not visible in wallet

**Solutions:**
1. Check NFT storage in IndexedDB
2. Verify minting transaction on-chain
3. Refresh NFT query from storage
4. Check ownership address matches

---

## Glossary

**SWARM:** Native token of the Swarm-Space blockchain  
**PoW:** Proof of Work consensus mechanism  
**NFT:** Non-Fungible Token  
**Merkle Root:** Hash of all transactions in a block  
**Nonce:** Number used once (mining iteration counter)  
**UTXO:** Unspent Transaction Output  
**Halving:** Reduction of mining reward by 50%  
**Genesis Block:** First block in the chain  
**Orphan Block:** Valid block not included in main chain  
**Double Spend:** Spending the same tokens twice (prevented)

---

## Conclusion

The SWARM blockchain provides a complete decentralized infrastructure for social networking, content monetization, and digital asset management. By integrating mining, NFTs, profile tokens, and cross-chain bridges—all distributed via P2P—it creates a self-sustaining ecosystem where users own their data, content, and reputation.

The system is designed to scale from individual creators to enterprise deployments, with a clear roadmap for smart contracts, L2 solutions, and sharding to support millions of users.

---

**Document Version:** 1.0  
**Last Updated:** 2025-11-23  
**Chain Version:** Genesis  
**Status:** Production Ready
