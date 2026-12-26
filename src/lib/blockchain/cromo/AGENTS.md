# Cromo lineage guidance

- A signed locally mined block may carry an advisory, unhashed anchor from a locally held healthy or mutated in-phase braid (healthy first; unhealthy or out-of-phase refused).
- Locally mined, appended and adopted blocks advance the persisted epoch only when their anchor matches a braid this device built itself; a new braid advances the coin generation.
- Hollow coins created afterwards carry `{cromoId, epoch, health, generation, blockIndex}` as labels only, never changing balances, custody, supply or fork choice.
- Node Dashboard → Chain Braids shows the current coin lineage and refreshes on `CROMO_LINEAGE_EVENT`.
- Two chains (`crossChainLink.ts`, `crossChainOrigin.ts`, `docs/features/cross-chain-braids.md`): same-chain braids keep the rolling 32-block window; only SWARM and one other chain braid forward from an origin block. An origin is kept once per connected chain id and never replaced or evicted: go through `settleOrigin`. Keep cross-chain braids out of `getPeerBraids`, so they never label mined blocks or coins, and never let a `cross-chain` message reach a ledger. It is the one chain message without `networkScoped`, because both chains must hear it.
