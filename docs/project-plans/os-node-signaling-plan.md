# SWARM software networking: local bridge, OS node and public signaling

Requested by Mike on December 31, 2026.

Status: steps 1 and 3 are built (31 December 2026, [Swarm Browser](../features/swarm-browser.md#signaling-several-doors-at-once), [SwarmOS](../features/swarmos.md)) and not yet tried between real devices. Step 2 is built too ([SwarmOS](../features/swarmos.md), *The node*). This document describes the plan, not a deployed network.

How step 2 was settled: the node is Swarm Browser's own engine started by SwarmOS without a window, because the mesh runs only there and it leaves one identity. The set-up's password stays in SwarmOS and the browser's own program, which gives the page only derived keys. The page still makes and holds the identity's key, as on every other system, so "never raw private keys to a page" below is not met to the letter. Accounts from before are never merged or replaced: they keep the offer to link.

On 1 January 2027 bobdub chose the other way round: SwarmOS runs SWARM and the browser is only its window ([swarmos-runs-swarm.md](swarmos-runs-swarm.md)). The mesh has since been shown to run outside the browser, so the reason above no longer holds.

Settled by bobdub on 31 December 2026: public signaling is anonymous with basic rate limits, which replaces the line below against rate limiting. It starts only once the person accepts it in the welcome. Existing SwarmOS users keep the `swarm-account` link prompt as their way.

## Goal

Make Swarm Browser and SwarmOS less dependent on a single public signaling service. SwarmOS should be a node in its own right: setting up the computer should set up its SWARM account, without waiting for a browser window or a second signup. Public SWARM servers should be usable for connection signaling without requiring the user to opt into data storage.

Signaling introduces peers and carries connection setup. It is not the audio/video call itself, a storage service, or a guarantee of connectivity through every router. Keep Gun available alongside the other paths; neither rely solely on it nor strip it out.

## Existing foundation checked for this document

- `desktop/src/mintmeBridge.cjs` brokers the miner to a mounted local Personal Server. It provides a temporary loopback address, checks the page's origin and secret path, and keeps the Personal Server password outside the page.
- `desktop/src/connection.cjs` provides the existing `?mintme-bridge` request. The logical `swarm://local/mintme-bridge` name is not currently a new address-bar navigation command.
- `desktop/src/nearby/server.cjs` supplies PeerJS-compatible local signaling and relays it between nearby browsers. Its current documented use is fallback when internet signaling does not answer; it is not an independent OS node.
- `os/files/usr/lib/swarmos/setup` handles computer setup before opening the browser. `swarm-account` links a browser account afterward; that linking is not the proposed unified account creation.
- `os/files/usr/lib/swarmos/personal-server-run` serves encrypted pieces and a password-protected, local-only MintMe bridge. This document does not claim it already has the proposed signaling-only service.

Related references: [Swarm Browser](../features/swarm-browser.md), [SwarmOS](../features/swarmos.md).

## Step 1 — Browser-mediated swarm:// local services

Extend the existing native broker pattern to an explicit allowlist of services: MintMe and local/custom signaling. The browser mediates access; the page cannot supply an arbitrary host, port, path or command.

- Keep the miner restricted to its existing pool, `pool.webchain.network:2222`.
- Add a signaling-only service with validated peer identifiers and bounded connection-setup messages. Start from the existing `OFFER`, `ANSWER`, `CANDIDATE`, `LEAVE` and `EXPIRE` vocabulary; define registration and heartbeat behavior explicitly too.
- Keep passwords and signing keys outside the page. Reject other origins, guessed/stale capabilities, redirects to unapproved destinations and malformed messages.
- Do not grant ordinary page `ws://` or `wss://` calls general access to localhost, loopback, private-network services or the Personal Server. The existing temporary broker socket is an explicit exception, not unrestricted local access.
- Keep nearby/LAN signaling available alongside public signaling rather than waiting exclusively for a public service to fail. Preserve compatible desktop/Android protocol behavior.
- A signaling service grants no storage access, miner access or permission to turn on a microphone, camera or shared screen.

Finish this step only after tests exercise allowed and refused access, broker restart, local discovery, reciprocal connection setup and public-service failure. Existing miner behavior must remain unchanged.

## Step 2 — SwarmOS becomes the node

Create a user-owned background node whose lifecycle belongs to SwarmOS, not to the browser page.

- First setup creates the computer account and SWARM identity through one setup experience, with protected keys and recoverable account state. Never hand the setup password or raw private keys to a page.
- The browser attaches to the OS-owned node through the approved broker rather than registering a competing node identity.
- Preserve the existing account origin, stored accounts, balances, recovery links and signed history. An OS node must not silently replace a real account with a guest.
- Keep other platforms' browser-managed identities working. Define behavior for a regular website opened on the same OS so it cannot impersonate or take over the OS node.
- Background availability is not permission to keep recording: closing the interface must not silently leave microphone, camera or screen capture active.
- Keep the service unprivileged. Preserve the setup-password/sudo/disk-unlock boundaries and signed software update rules.

Before migration code, settle how existing users with different computer and SWARM accounts adopt the node. Do not auto-merge accounts, delete them or move funds. Define node transport, browser attachment and account ownership before implementation; the current browser mesh cannot simply be moved into a Python service unchanged.

Finish this step only after fresh setup, existing-account migration, restart, browser-close, duplicate-node prevention, guest refusal and recovery checks pass. Test both native SwarmOS and its windowed edition where supported.

## Step 3 — Optional SWARM public-server signaling

Allow the user to choose a configured SWARM public or Personal Server for signaling through the native broker.

- Connection-only permission must remain separate from encrypted data storage, file sync and any other server capability.
- Define server admission before deployment: public signaling or explicitly invited peers, with caller verification appropriate to that choice. A storage password is not an anonymous signaling credential.
- Only approved configured endpoints are reachable through the broker. No arbitrary web-page proxy to local or public services.
- Validate setup messages and bound message size, queues, lifetime and concurrent connections. Do not introduce a new backend rate-limiting system as part of this milestone.
- Preserve PeerJS-compatible negotiation and Gun's complementary discovery/knock paths. Public PeerJS remains available for ordinary web users and interoperability.
- Switching introduction paths must not tear down healthy direct connections. All paths share deduplication, backoff, block rules, Auto-connect and explicit-disconnect intent.

The desired network offers local OS/LAN, chosen SWARM signaling servers, and existing public fallbacks without making any one path the sole doorway. The exact routing and endpoint selection require compatibility checks before implementation.

## Connectivity limits

A local signaling server can introduce devices it can reach; it does not make two devices behind different routers reachable by itself. Internet signaling requires a reachable endpoint. Some NAT/firewall combinations still need STUN/TURN or another supported relay for media. LAN guest isolation and virtual-machine NAT can also prevent local discovery. Do not label an introduced peer as an established call or promise server-free connectivity everywhere.

## Verification matrix

- Browser ↔ Browser and Browser ↔ SwarmOS on the same router.
- Published website ↔ SwarmOS, and Android ↔ desktop local signaling.
- Peers on different routers; direct and relay-required network conditions.
- Public signaling unavailable, local service restarted, and server changes during an active call.
- Four-person calls: reciprocal setup, all participants connected, refresh/rejoin and no duplicate dials.
- Auto-connect off and manual disconnect remain respected across every signaling path.
- Ordinary websites, member sites and unapproved origins cannot reach the broker or OS account.
- Signaling-only enrollment does not enable storage, mining, camera, microphone or screen capture.
- Existing account migration retains identity and assets, without accidental guest fallback.

Keep focused protocol and lifecycle tests; real-device checks remain required before calling the networking milestone complete.

## Decisions still open

1. Settled: existing accounts stay as they are, with the offer to link them.
2. Settled: anonymous, with basic rate limits, after the person's yes.
3. Settled for the image, on a stick, a disk and in `SwarmOS.exe`. `SwarmOS.deb`, `SwarmOS.rpm` and the overlay have no node of their own.

These are implementation gates, not reasons to delay recording this roadmap. No runtime behavior changes with this document.
