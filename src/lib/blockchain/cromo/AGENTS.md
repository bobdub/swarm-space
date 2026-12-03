# Cromo lineage guidance

- A signed locally mined block may carry an advisory, unhashed anchor from a locally held healthy or mutated in-phase braid (healthy first; unhealthy or out-of-phase refused).
- Locally mined, appended and adopted blocks advance the persisted epoch only when their anchor matches a braid this device built itself; a new braid advances the coin generation.
- Hollow coins created afterwards carry `{cromoId, epoch, health, generation, blockIndex}` as labels only, never changing balances, custody, supply or fork choice.
- Node Dashboard → Chain Braids shows the current coin lineage and refreshes on `CROMO_LINEAGE_EVENT`.
