# SwarmScan and token pages

SwarmScan (`/SwarmScan`, old `/explorer` links redirect) shows the SWARM ledger
as this device holds it. It is public, for guests as well as members, and opens
at `https://swarm-space.lovable.app/SwarmScan` and, in Swarm Browser, at
`swarm://home/SwarmScan`. There is a link at the bottom of the Wallet page.

- **Search** takes a block height or hash, a transaction ID, or a token contract
  (`swarm://<tokenId>` or the bare id). Each block and transaction has its own
  address: `/SwarmScan/block/<height>` and `/SwarmScan/tx/<id>`.
- **Network** gives the values MetaMask asks for and checks whether the public
  RPC answers, is down, or serves another chain.

A creator token's page is `/token/<tokenId>`. The contract written as
`swarm://<tokenId>` works there too when it is URL-encoded. It shows the token,
its creator market when this device has the vault, and its latest entries.

## What the pages can and can't say

- They read only this device's ledger and token store, and change nothing:
  no repair, no new vault, no question to a peer. Two devices can differ.
- A token's owner comes from its deployment on the ledger. A stored record that
  claims the same contract for someone else is ignored, and until the deployment
  arrives the owner is shown as not confirmed.
- Times are real time with the zone named, as in the wallet, not world time.
- Another deployment is its own chain, so its links keep its own address.
- A token known only from its deployment shows its opening supply.
- Adding SWARM to MetaMask still needs a public `https://` RPC that answers with
  chain ID 74747 (`docs/runbooks/swarm-public-rpc.md`). These pages are not one.

Code: `src/lib/blockchain/swarmScan.ts`, `src/pages/SwarmScan.tsx`,
`src/pages/TokenPage.tsx`, `src/components/scan/`. Addresses come from
`swarmPageLinks` in `src/lib/blockchain/wallets/swarmEvmNetwork.ts`.
