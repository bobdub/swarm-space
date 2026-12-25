---
name: blockchain-uqrc-coupling
description: SWARM blockchain bridges to UQRC field via chainHealthBridge — smoothed tip pin on axis 2, block-only fork resolution, observable reorgs
type: feature
---
The SWARM blockchain couples to the UQRC field engine through a single seam:
`src/lib/blockchain/chainHealthBridge.ts`. All chain↔field interaction goes
through this bridge — no other blockchain file may call `fieldEngine.inject`
or `pinSite` directly.

**Axis:** Reward axis (μ=2) — long-memory of rewarded events.

**Behavior:**
- `recordBlockAccepted(block)` — called from `chain.ts` after append. Injects
  `{reward: 0.4 + 0.6 * txWeight, axis: 2}` and EWMA-smooths the tip pin
  (factor 0.25) toward the new block-hash site on the lattice ring.
- `resolveFork(local, candidate)` — most proof of work after the split, then the
  lowest tip hash. Never read the field here: each device has its own field, so
  devices would disagree. The field only feels the outcome. Reorg depth is
  bounded by checkpoints (`checkpoint.ts`, `witnesses.ts`).
- `bootstrapChainBridge(tip)` — called once from `main.tsx` at boot.

**Observability:** `useChainBridgeStatus()` exposes `smoothedTipSite`,
`pinAgeMs`, `acceptedBlocks`, `acceptedForks`, `rejectedForks`, and
`lastReorg` ({fromHash, toHash, depth, deltaQ}). Surfaced in `AppHealthBadge`.

**Why:** Replaces "hidden weight" longest-chain with observable physics.
Transient reorgs no longer whip the lattice (smoothing). Aligns blockchain
with PROJECT_SOURCE_OF_TRUTH §3 axis-2 contract.
