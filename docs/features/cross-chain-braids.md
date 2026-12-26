# Cross-chain braids

SWARM and any other deployment keep separate ledgers, storage and ledger messages. Their peers can still meet on the mesh. When they do, this feature records where the two chains first met and braids them forward from there. It is a read-only view, on Node Dashboard, Chain Braids.

## The origin block

- While a SWARM peer and a peer on another chain are connected, the first block that either of the two mines becomes the origin for that chain.
- Each device keeps one origin per connected chain id, and never moves it. A SWARM device can hold several, and any other chain holds one, for SWARM.
- The record carries the block and the other chain's genesis, so every device checks it alone: hash, proof of work, producer signature, and the chain id in the block's reward.
- A block larger than 32 KB (one full of engraved files) can't be an origin. The next one is.
- If both peers mine at the same moment, both pick the earlier block, then the lower hash.
- Two other chains never link to each other, only to SWARM.

## Counting forward

- On the chain the origin was mined on, the strand is the origin block and everything after it. On the other chain, it is every block stamped at or after the origin.
- Peers send a short report with each new block: tip, count and up to 32 recent producers with their signatures. Signatures are checked here. The count is on the peer's word.
- Braids within one chain are unchanged: they still compare the last 32 blocks of each side.

## Limits

- There is no shared ledger between two chains, so "first" is what the connected devices saw. A device that joins later takes the origin its peers already keep, and a new origin is passed on to every connected peer at once, and along each chain from peer to peer. Two groups that never heard of each other can settle on different origins; each then keeps its own, and those devices don't braid with each other.
- If fork choice later drops the origin block from its chain, the origin still stands and the count goes on from its height.
- Clearing the browser's storage clears the record. The device takes the origin again from the next peer that has it.
- Chain ids are self-declared. A different genesis under a known id is refused.
- Nothing here changes blocks, balances, custody, fork choice or coin lineage.
