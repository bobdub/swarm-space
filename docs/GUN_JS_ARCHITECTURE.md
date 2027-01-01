# Gun.js in the Swarm Mesh

Gun.js is a coordination graph, not a store for media (`localStorage: false`, `radisk: false`). It runs beside WebRTC/PeerJS. Newcomer discovery also has a path that never needs Gun: the PeerJS lobby.

```text
Application (Brain, Chat, Feeds, Calls, Profiles)
        |                               |
 Direct P2P data + media        Discovery + fallback setup
        |                               |
 WebRTC / PeerJS mesh            Gun.js graph overlay
 - data channels                 - Global Cell presence, knocks, listings
 - audio/video (RTP)             - room graph adjacency + setup inbox
 - ledger sync                   - stalled-dial relay inbox
 - PeerJS lobby (discovery)      - torrent fallback (own sockets)
```

## Sockets and ownership

A Gun root owns the relay WebSockets; a graph subscription only selects messages. `src/lib/p2p/transports/gunPool.ts` keeps one root per tab for each relay list and traffic class:

| Traffic class | Consumers | Sockets with the 3 default relays |
| --- | --- | --- |
| `coordination` | Global Cell, stalled-dial inbox, room presence, room inbox | 3 |
| `torrent` | TorrentSwarm's Gun fallback | 3 |

- Each `GunAdapter` keeps its own graph key, inbox targeting, TTL, filters, deduplication, BroadcastChannel and status. Only the root is shared.
- Subscriptions are reference counted per graph key. A key is detached only when its last subscriber leaves; there is never a root-wide `off()`.
- `GunAdapter.start` is single-flight and `stop` is idempotent. A start that `stop()` (or a newer start) overtakes releases only what it leased and never sets status, opens the BroadcastChannel or sends queued data. After `stop()` the subscription and lease end `GUN_RELEASE_FLUSH_MS` (1 s) later, so a last write such as a room leave completes.
- When the last lease ends, `disposeGunRoot` (`gunRoot.ts`) closes the sockets. The locked Gun build (0.2020.1241) has no `root.close()`, `off()` leaves sockets open, a closed socket leaves the peer table while its retry is pending, and a retry in a hidden tab re-arms itself with an untracked timer. Disposal therefore stops every peer the root has had: it removes it from the table, clears its retry timer, clears its URL (so a stray timer opens nothing) and closes its socket with the handlers detached. Nothing global is patched and the live WebSocket is never wrapped.
- TorrentSwarm stays on its own sockets because a failed mesh send (`sendWithFallback`, used by the piece outbox) hands the whole message, piece bytes included, to the Gun relay. Merge it into `coordination` only after a concurrent transfer-and-call test shows acceptable latency and delivery.

Check: `node scripts/gun-sockets/check.mjs` counts accepted and live sockets at three local relays while the real consumers start, stall, join rooms, reconnect and stop (public relays are blocked in the test). `node scripts/gun-sockets/delivery.mjs` checks delivery between two tabs.

## 1. Auto-connect beacons for new users

`src/lib/p2p/globalCell.ts`, `src/lib/p2p/transports/gunAdapter.ts`, `src/lib/p2p/lobbyBeacon.ts`

- Registry slots are written directly: `graph.get(slot).put(envelope)`. That reaches live `map().on()` subscribers and late joiners (PR #551). Writing a separate soul and linking it into the slot lost first writes; do not go back to it.
- Invite knocks use their own slot (`inviteKnockSlot(from, to)`) so presence heartbeats never overwrite them. Knocks and registry writes wait until the adapter can accept a local submission (`canSubmit()`); a `false` result is not success. One knock per target is held, with its original 30 s expiry.
- The Global Cell's Gun starts with the mesh (the loading chain starts it early only while the mesh is enabled), is released when the mesh is disabled, and starts again when it is enabled; listing and synapse consumers stay registered across that.
- Knock-back: a node that sees an unknown peer in `recordPresence` pulses its own beacon at once. Helpers on duty (`isHelperOnDuty`) dial isolated newcomers after a short grace.
- PeerJS lobby (PR #594): online nodes hold fixed lobby ids on the signaling server; nodes with few links probe all of them while Auto-connect is on and dial the holders and some of their peers through `dialViaBus`, while those are told to dial back; slots change hands about every minute, longest holder first. `dialViaBus` also sends a Gun invite knock, so both paths work at the same time. It runs beside the Global Cell with no Gun health check switching it, so discovery works whether or not Gun relays answer.
- Lobby slots whose holders never answer hide nobody (January 2027): the next row of slots is asked and held instead, and a holder also hears a newcomer through the signaling server alone.
- Presence beacons and invite knocks are written as JSON text. Gun stores an object payload as a separate node and the receiver gets only a link (`{"#": ".../payload"}`), so until December 31, 2026 they never arrived. `readGunBeacon` reads a beacon field by field and drops one older than 75 s, because a relay replays the beacons of everyone who was ever here. Releases from before this change neither send nor read the text form, so they still meet newcomers only through the lobby.

## 2. Router hairpinning between devices on the same network

`src/lib/p2p/meshRelayLink.ts`, `meshRelayPolicy.ts`, `stalledDials.ts`

- Many routers do not loop traffic back to their own public IP, and browsers hide LAN host candidates, so two devices on one Wi-Fi can fail to connect directly.
- A new dial stalled for `DIAL_STALL_MS` (8 s) gets a per-peer Gun relay at `swarm-space/mesh-relay/<targetPeerId>`. One inbox serves every stalled route and is released when the last route ends, answered or not; watches on other pending dials stay.
- Only lightweight traffic (chat, presence, profiles, post announcements) uses it. The direct dial keeps trying and the relay drops once a data channel opens. Open connections are never touched.
- Audio and video never cross Gun.

## 3. Audio/video room graph (no "out of loop" users)

`src/lib/streaming/roomGraph.ts`

- Four users need six direct links. If peers form a line (A-B-C-D), an edge user can miss call setup.
- Members heartbeat `swarm-space/rooms/<roomId>/peers/<peerId>` (30 s TTL), so everyone sees the full room. Private project rooms never join this graph.
- The lower mesh ID dials any member it has no call with, avoiding glare.
- A pair with no open data channel also sends setup strings (offer, answer, candidate, with `mid`) to `swarm-space/rooms/<roomId>/inbox/<peerId>`. Media then flows directly over WebRTC or TURN.
- Joining or switching rooms adds subscriptions, not sockets.
- Tests inject a mock transport via `setRoomGraphTransportFactory`.

## 4. Torrent fallback

`src/lib/p2p/torrentSwarm.standalone.ts`, `swarmMesh.standalone.ts`

- TorrentSwarm attaches a Gun relay on `swarm-space/torrent` for announcements, interest, recovery polling and as the fallback when a direct mesh send fails. That fallback can carry piece messages, including their bytes.
- The mesh creates this relay and owns it: it is released exactly once on replacement, explicit stop, hard loss, failed start or a start that completes too late. In-place PeerJS signaling recovery keeps it.
- Torrent messages are still objects, which Gun delivers only as a link (see section 1), so they do not arrive over Gun. Writing them as text would put piece bytes on public relays; decide that on purpose.

## 5. What the relay evidence does and does not show

- Dec 2026: browsers sent Gun traffic and received none. `relay.peer.ooo` returned a Cloudflare block page, the other two relays timed out (PR #594). That is an observation; the cause of the block is unknown. Before this change one tab could open 15 relay sockets in steady use and leak more on every room join and reconnect, but there is no evidence that this caused the block.
- Datacenter probes (curl, CI, sandboxes) are often challenged by Cloudflare. Never prune `relay.peer.ooo` from the relay list on the strength of such a probe.
- `GunAdapter` must use the browser's native `WebSocket`. Wrapping it in backoff proxies broke Gun's wire loop and silenced beacons.

## Boundaries

- Gun carries discovery, presence, setup strings and the torrent fallback, never call media.
- Manual and bus dials follow the existing backoff and dial-budget rules in `src/lib/p2p/AGENTS.md`.
- Builder mode and the legacy manager transports build their own adapters without a traffic class (a private root each) and are outside these counts.
