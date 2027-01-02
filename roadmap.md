# Roadmap

Status cleanup: December 19, 2026. Checked items below record completed implementation and historical checks, not a guarantee of real-device behavior. No application behavior changed in this cleanup.

Roadmap update: December 20, 2026. Added the next world-building tasks and the dragon field check; no application behavior changed.

## Next build roadmap

### Priority 1 — SWARM software networking

Design reference: [Local bridge, OS node and public signaling](docs/project-plans/os-node-signaling-plan.md). Added December 31, 2026; the local bridge and signal-only servers (steps 1 and 3) and the OS node (step 2) are built, not yet tried between real devices.

- [x] Document the three-step direction, existing foundation, security boundaries, migration decisions and verification matrix.
- [x] **Step 1: Browser-mediated `swarm://` local bridge** — add allowlisted local/custom signaling alongside the existing MintMe broker; keep ordinary web sockets from unrestricted localhost access, keep Gun and public signaling available, and verify nearby desktop/Android compatibility.
- [x] **Step 2: SwarmOS as its own node** — one computer/SWARM account setup and an unprivileged background node independent of the browser; define safe existing-account adoption and attachment before changing identities or stored data.
- [x] **Step 3: Optional SWARM public-server signaling** — connection-only enrollment separate from data sharing; define server admission, preserve reciprocal setup and healthy calls, and honor disconnect/Auto-connect rules across all paths.
- [ ] **Verify the milestone** — focused broker/protocol/account tests plus real-device Browser/OS/web/Android connections, same-router and cross-router trials, four-person calls, service outages and migration/recovery checks. Real-device completion awaits coordinated testing; migration/admission/runtime choices remain open in the document.

### Following — World building

- [ ] **NPC rendering and animation** — add velocity-driven walking with alternating legs, counter-swinging arms and speed-scaled stride; breathing, horizontal sleep, work swings and hearth-side eating poses; earthen clothing, varied hair/head shapes and subtle silhouette differences. Preserve the shared clock and needs-driven UQRC decisions.
- [ ] **Jetty enlargement** — widen the single-plank jetty into staggered timber decking with reinforced pilings. Align the walkable deck with the visible boards so players and NPCs can pass, step ashore and board without narrow edges.
- [ ] **Village fishing pier** — extend an angled pier or T-head toward shelf water and coastal fish schools, using the existing deck/support and fishing systems. Add moorings and edge perches for villagers and players.
- [ ] **NPC civilization: light plotting, harvesting and building** — mark communal gardens, a timber yard beside the shared workshop and future east-quarter homes with lightweight stakes and rope rather than heavy colliders. Add small resource caches that reflect real harvested materials, and let surveyed plots support village growth without replacing needs-driven behavior.

## User testing

### Dragon expedition

- [ ] Open the map and follow the **🐉 Dragon roost** landmark to find both dragons.
- **Compass heading from the village:** **180° S (due south)**.
- **Village Q / Earth-local coordinates:** `[0.538, 0.693, 0.480]`.
- **Roost Q / Earth-local coordinates:** `[0.000, -1.000, 0.000]` (South Pole).
- **Great-circle distance:** approximately **3,973 m (4.0 km)**.
- Check the icy roost, dragon appearance, shared-clock flight/resting and map/compass guidance; report phone and desktop results separately.

### Sunlight on water and land
- [ ] By day, stand by the jetty or a boat: its shadow should fall on the water and the ground on the side away from the Sun, and the Sun's glint should vanish inside it.
- [ ] Check a deck, a hut interior and a person: shadows should fall on them too, and interiors should be dimmer than before.
- [ ] Watch smoothness on a phone; shadows rest by themselves after eight seconds of sustained strain.

### Current unlanded

- [ ] Live two-device anchored-block mining — awaits coordinated user devices; automated adoption and lineage checks cover the local flow.
- [ ] Live three-participant guest/member contact verification — awaits coordinated user testing; audio, camera and weather remain outside this isolated fix.
- [ ] Enable live MintMe testing/payouts — blocked by a deployed community WSS bridge, configured community receiving address, actual confirmed pool receipt, custody authorization and verified network-wide membership feed. Signed native MINTME transfer and community batch entry points exist; automatic live pool ingestion/distribution and real accepted shares remain unverified.
- [ ] Live two-device Q Encryption trial — awaits two real devices entangling a conversation; only simulated links have been checked.
- [ ] Real-device Peer Vault review — View/Download/Support/Burn and the Burn Vault list have automated coverage; the dashboard has not been checked with real held files.
- [ ] Live Media Coin relay — verify receipt, acknowledged onward relay/return and Support Coin provenance between devices. New Media Coins remain separate from torrent distribution.
- [ ] Live four-person audio/video and peer-join performance — automated room mapping and recovery checks exist; verify every person hears everyone, including after refresh, and check Firefox responsiveness.

## Completion boundaries

- Q Encryption is wired into direct messages as an opt-in outer shell over Base Encryption. Its timing model is experimental; simulated checks are not independent security validation.
- Burn is permanent media removal on this device; no undo is planned. Holding incoming files is free; supporting them is optional and uses a free mined coin.
- MintMe deposit success is user-confirmed. Keep the existing manual deposit controls and automatic checks unchanged. Deposits do not prove community mining/payout readiness.
- The live MintMe prerequisites above come from the existing roadmap; this cleanup did not inspect an external bridge deployment or funded service.
- Older files under `docs/project-plans/` remain design references, not the active task queue. Their individual checkboxes were not exhaustively reconciled in this cleanup.

## Completed implementation

- [x] Water reflections, phase 1: the sea mirrors the live scene near the viewer (`sea/waterMirror.ts`, `WaterMirrorPass.tsx`), traced along each fragment's reflected ray with the sky as fallback; half resolution or lower, paused with no water in view, underground, from high up and under strain. Checked in a software-rendered Brain; frame rate on real phones and Firefox is for user review.
- [x] Water reflections, phase 2: water's measured refraction, absorption and scattering live in the chemistry catalog; the surface only reflects, and the seabed and submerged bodies carry the water's colour and the shadows (`sea/waterOptics.ts`). Checked in a software-rendered Brain by day, by night and from orbit; look and frame rate on real devices are for user review.
- [x] The village pond is real: carved bed with shallows and 2.1 m in the middle, the catalog's water with its optics, reflections and shadows, swimmable; its fish swim between surface and bed on the shared clock (`nature/pondCarve.ts`, `nature/pondFish.ts`). Checked in a software-rendered Brain; look and frame rate on real devices are for user review.
- [x] Pond fish breed and are the second stage of evolution, after the cell: genomes descended from the base cell, two parents each, growth, food, age, new species, and caught fish replaced by a fry at the next spawning for everyone (`evolution/pondFishLife.ts`, `evolution/stages.ts`, `nature/pondShoal.ts`). Buckets no longer catch pond fish; fishing rods are still to come (`recordFishCaught` is ready for them). A readout beside the pond names the stage, species and generation. The pace, readout and look on real devices are for user review.
- [x] Water and sunlight by physics: the sea reflects only the sky by Fresnel's law (`sea/waterReflection.ts`, medium descriptor kept for other liquids); the hand-made boat, jetty and people shapes were removed. The Sun's light now casts real shadows from one traced record (`sunShadow.ts`, `SunLight.tsx`) onto water, ground and every lit body, resting at night, from orbit and under sustained strain. Hills do not shade each other yet, and objects are not mirrored in the water. 12 focused checks pass and an isolated render showed the shadows; the live Brain is for user review.
- [x] Rebuild the NPC village: homes moved to an east quarter away from the bar, enlarged to walk-in size with solid walls and an open doorway, one shared roofed workshop that is put back when missing, and villager routes that bend round homes, the workshop and the bar. 363 village/world/nature checks pass; look and feel in the live Brain remain for user review.

- [x] Add player life metrics (Health, Hunger, Stamina) with ghost phase and rebirth, Brain Bar and Life & Biology card, from the Brain developer's design. Device-local only. Live Brain feel, phone layout and dragon fairness left for review. Home-guarding villagers and peers seeing a ghost are follow-up work.
- [x] Add polar dragons: both share the farthest-pole icy roost (South), two-life cap, 100-game-year stored fertilization, lone-survivor egg succession, shared-clock flight and map landmark. 31 placement/lifecycle/evolution checks pass; actual geometry renders in isolation at six animal draw calls. Procedural appearance and real-device flight remain for user review; no live Brain opened.

- [x] Finish Cromo lineage: persisted anchors/coins, epoch and generation on Chain Braids, blockchain guidance and Memory Garden are present; focused lineage regressions pass. Live two-device mining remains separate above.
- [x] Fix Brain remote-boat dropout/recovery and stale helm handoff rejection; focused dropout/recovery checks and all 95 sea/boat tests pass, preview build clean, sailing physics unchanged.
- [x] Persist up to 32 validated Cromo braid observations locally and restore them after reload without changing chain state.
- [x] Rebuild and deduplicate braids on both devices from the existing bidirectional chain exchange, without trusting copied health flags; converged chains remove stale braids.
- [x] Verify braid persistence, peer exchange and blockchain regressions (81 checks; preview build clean); live multi-device viewing remains with the user.
- [x] Recognize connective tissue locally and allow bounded learned-clause mixing for creative tasks only.
- [x] Enable grounded autonomous reflection posts and single-human chat initiative through the existing agent.
- [x] Verify semantic, privacy, initiative and posting regressions with automated checks; reflection, connective-tissue and agent-posting checks rerun successfully. Live Brain testing remains with the user.
- [x] Consolidate expected peer-discovery failures into five-second Swarming telemetry without changing dialing or cooldown behavior.
- [x] Create the shared AudioContext only after a user gesture, preserving call audio and existing consumers.
- [x] Run focused logging/audio regressions plus synapse crypto checks (78 passed); preview build clean and live Brain testing left with the user.
- [x] Offer Creator deployment for 10,000 Credits or 100 SWARM, retain market custody and refund failed Credit backing; 42 automated checks pass, live wallet flow unverified.
- [x] Slice peer-join background work cooperatively without pausing sync; idle neural persistence and avatar shader warmup are wired into the live paths.
- [x] Run focused join/storage/render regressions; previously verified automated coverage, with neural-state checks rerun during this audit. Live peer-join performance remains with the user.
- [x] Add identity-scoped Guest Name to Brain avatar selection without avatar/name leakage.
- [x] Present signup on guest Profile and restrict Wallet, mining and posting.
- [x] Verify guest naming, avatar changes and signup/access boundaries (14 checks; desktop/mobile browser flow).
- [x] Allow direct Brain guest entry with avatar/name selection and preserve member-only actions.
- [x] Verify direct guest entry, roaming and signup boundaries (29 focused checks; browser lobby/chat, Explore, Nodes, Settings and signup prompts; live peer delivery unverified).
- [x] Native wallet dual-class actions: MintMe tokens Deposit + Transfer/Withdraw (Send to MintMe); native assets peer list + address send (24 checks; build clean; live two-device transfer unverified).
- [x] Default guest Infinity to text only and add one-time disconnected-chat manual peer prompt (13 checks passed; browser verified learned reply, text-only default, manual request and dismissal; live peer handshake unverified).
- [x] Add copyable Brain join links beneath online peers, host-first dialing and honest chat-panel connection status (9 focused tests; browser guest entry, copied URL and retry indicator verified; real two-device handshake unverified).
- [x] Isolated stability Step 1: retain exchanged contact identity, reconcile library-only updates and keep panel edits in the live map; 46 focused checks passed; preview build clean. No audio/scene changes.
- [x] Audit account-free MintMe distribution: existing mining votes check positive block height, not MintMe funds or global membership; community-login payout code cannot satisfy the requested authority model.
- [x] Automatic mesh-agreed MINTME payouts: nodes read the community vault, majority (min. two) signed votes pay 95% equally to SWARM wallets and keep 5%; numbered rounds prevent double payment. Removed the extra checkpoint/custody/backend layers. 6 new + 42 existing automated checks pass; live payout left to user testing.
- [x] Wire signed native MINTME transfers, receipt-verified custody deposits and atomic community batch entry point; remove obsolete native-transfer warning and unbacked migration. 20 focused checks pass; live funded wallet and network-wide distribution remain unverified.
- [x] Correct MintMe pool custody, remove wallet unlock gate and user-supplied hashing fields; 14 focused Vitest checks pass and preview build clean; real pool flow not exercised.
- [x] Replace MintMe 80/15/5 share attribution with a 25 MINTME community payout policy: 5% retained, 95% evenly distributed among connected peers; 36 focused checks pass and preview build clean. Real wallet distribution remains blocked by verified funds, authoritative recipient membership and authorized payout service.
- [x] Step 2: bundle pinned Lyra2v2-Webchain WASM with native-reference self-tests, wire full-target pool jobs/eight-byte nonces/shares, reject stale work and preserve submitted difficulty; 34 focused checks pass and preview compiles. Brain/native mining untouched; no browser sessions opened.
- [x] Add Gun.js community mining bridge discovery, mesh-only lifecycle and quiet Node dashboard connection details; 25 focused checks pass, preview build clean. Live external bridge, hashing and payout flow remain blocked by the existing prerequisites above.

- [x] Infinity as network steward: keyless vaults (mintme/donations/market) with fixed addresses, unsigned payout actions, 30-min heartbeat, mesh tie-break, 95% members / 5% to market. 48 automated checks pass; live payout left to user testing.
- [x] Donate to Infinity from native wallets: native recipient resolution supports Infinity aliases and the donations vault; focused address checks pass.
- [x] Finish obsolete MetaMask wallet cleanup: native custom-token actions no longer connect external wallets; removed unused bridge/connect/companion screens and legacy deposit/import writers. Historical records and active external donation/RPC integrations retained.
- [x] Fix test runner and crypto fixture errors: 131 configured test files / 712 checks pass, including 158 wallet checks. Preview build clean. UQRC scan reports 19 unrelated form/storage/audio findings; no changed-file contradictions. Live transfers left to user testing.
- [x] Simplify wallet: top shared slim network selector, compact asset actions, remove duplicate metrics and asset dropdown; 159 automated wallet checks pass, preview build clean; live testing left to users.

- [x] Wire Market Vault payout receipts and mining, creator top-up, and Swap donation funding; retain pool identity, transfer top-up community custody, remove donation double debit. Automated verification only; live peer settlement and historical receipt reconstruction unverified.

- [x] Wallet cleanup: retired credit wrapping panel, moved donations to Market tab (Support the Vault above Network Activity), renamed Credits to Labor, removed MetaMask Swarm Cell from Nodes
- [x] Add idle engraving tiers, backward-compatible seal metadata, and Labor manual sealing from 1 MB; automated tests cover bounds, settling, capacity, ownership, duplicates and concurrent appends. Live testing left to users.
- [x] Wire exchanged peer identities into online wallet picks and native address resolution in SWARM and Builder; preserve existing accounts and signing checks. 169 wallet + 43 peer/dashboard automated checks pass; live transfers left to users.
- [x] Define stable namespace anchors and local connection affinity without claiming hash uniqueness or measured UQRC consciousness.
- [x] Isolate Brain status sampling, limit support rewrites to lattice crossings, memoize sea geometry and scope camera rescue to active booms; baked ground drives block placement/water drag. 289 Brain/building/pub automated checks pass; live movement and device frame rate left to users.
- [x] Sync native MINTME and imported MintMe token deposits with manual Check deposit controls and custody records; Mike confirms both deposit flows work. Focused native/custom deposit and manual-button checks pass. Existing manual controls and automatic checks are retained as-is per Mike's latest confirmation.
- [x] Confirm deposit-check behavior: Mike chose to keep the current manual buttons and recurring checks unchanged; no polling follow-up required.
- [x] Preserve duplicate handles in account skins and retain owner-scoped known connection time.
- [x] Bind @tag selections/defaults to canonical identities through posts, comments, notifications and rendering; defer URL changes.
- [x] Run focused automated identity, connection and mention checks; leave live peer testing to users. Relayed #discriminators now re-derive locally, malformed @tag bindings and stored connection history are rejected; 31 identity/connection/mention checks and the full 831-test suite pass.
- [x] Correct co-rotating avatar tracking, per-frame self pose, camera basis lag and mobile render cost; 297 automated checks pass, with 15 interpolation checks rerun after final ordering edits. Live movement remains for user testing.
- [x] Repair stale received tracks, negotiation/glare retries and disruptive media health recovery; preserve incoming answer-transceiver audio fix. 262 automated Brain/call checks pass; live calls left to users.
- [x] Add room-peer bus dialing, encrypted bounded mesh voice fallback, explicit screen renegotiation and recovery ownership guards; 443 expanded automated checks pass. Live multi-user voice and video remain for user testing; mesh fallback carries voice only.
- [x] Save targeted connection attempts before readiness checks, reconnect saved friends with normal backoff regardless of presence age, and remove failing Gun/TURN entries; 298 automated checks pass and preview compilation is clean. Encrypted voice fallback remains intact; live calls left to users, and strict-NAT direct media requires configured working TURN.
- [x] Restore invite/call connectivity (no stacked dials, TURN fallback, bounded friend redials, no call-audio fallback muting) and re-add Test Connect with mesh comparison in Settings
- [x] Add local-solar-elevation sunsets, twilight and dark starry skies while preserving Moon phases and the existing pose clock; 107 focused automated checks pass and preview compilation is clean. Live Brain viewing remains for users.
- [x] Compact mobile sailing readout, sail rocker and station-release control; preserve desktop arrangement and hold actions. 40 focused automated checks pass and preview compilation is clean; live mobile appearance left to user testing.
- [x] Correct volcano normals, basalt detail, terrain-aligned lava and buoyant wind-driven ash; 62 focused automated checks pass. Live Brain viewing remains with the user; effects approximate physics rather than solve full fluid dynamics.
- [x] Unify reciprocal peer-library handoff across app connections, persist guest contacts, share ten-day sightings and correct disconnected chat guidance; 236 automated checks pass and preview compilation is clean. Live mobile/desktop reconnection remains for user testing.
- [x] Combine boat readings with compact Brain status; stack wheel, actions, compass and release on the right without control hints. 37 focused checks pass and preview compiles; live appearance left to user testing.
- [x] Tighten boarding reach to 2 m, suppress aboard/rail prompts, bound offer grace by nearby action and move approach controls to the right; 24 boat checks pass and preview compiles. Live Brain appearance remains for user testing.
- [x] Preserve mesh departure reasons, allow 60-second room silence and 20-second ICE grace, keep bounded recovery after silent eviction, and prevent unknown/listen-only microphone renegotiation; 94 automated checks pass and preview compiles. Live two-device calls remain for user testing.
- [x] Hold the current app version; offer identity/deployment-deduplicated Bell updates outside Brain and namespace-addressed local system notices inside Brain. Automated update/delivery/namespace checks pass; live play remains undisturbed and multi-device delivery remains for user testing.
- [x] Connect Cognitive DNA to Infinity's existing Dual learning/realization path without UI; held-coin recall, bounded resonance, restoration and silence/creative regressions verified with 119 automated checks. Preview build clean; live conversations remain with the user.
- [x] Retire OpenTimestamps fully: the Cell chain panel shows the chain's own member-endorsed checkpoint; the outside-timestamp engine, its startup hook and tests are removed.
- [x] Prevent blank screens on Brain exit: app-screen and Settings-tab boundaries, simplified Security link and denied-gamepad guard are present; focused boundary/gamepad checks pass. No live Brain session opened.

- [x] Four-way WebRTC repair and Gun.js room graph: room mapping and four-node simulation checks pass; real multi-device audio/video remains for user verification.
- [x] Q Encryption (Custom Secure Q) wraps live direct messages as an opt-in outer shell over Base Encryption: Entangle / Un-entangle in Messenger, 3-loop calibration on the shared network clock, accept / hold / discard gate; 22 focused checks pass (December 19, 2026).

- [x] Burn Vault and older Peer Vault files: Held status, View/Download/Support/Burn, burned files refused (torrent announcements included); focused checks pass. Not opened on a device with real held files. A burn has no undo by design: burning is removal of media.
- [x] Media Coin distribution: collapsed namespaces, per-carrier confirmed relay stages, preview/download/retirement and support provenance; 15 focused checks pass. Live device relay remains for user testing.

- [x] Cellular evolution: one base cell in eight open-ocean nurseries (one 120 m off the village berth), continuous genomes, feeding, fission, death, dormancy, lineages and species on the shared clock; known life as landmark coordinates only; nothing sent or stored; calls, hidden tabs and device strain pause only this device's drawing. 29 focused checks pass and the cell shader compiles in a plain test canvas (December 20, 2026). Not opened in a live Brain: how the cells look and move at sea, the size of the magnification and the readout's place on a phone are for user review. Enclosed-water exclusion is checked only against the real terrain, which has no lake to test it on.

## Current verification

December 19, 2026: 16 focused test files / 109 tests passed for Q Encryption, Burn Vault, older-file controls, Media Coin lifecycle/runtime, Cromo braids/lineage, room graph/four-node calls and account merge/status. The current typecheck passed and the latest preview build entry reports build OK. No live device trial or full-suite run was performed in this cleanup.

## Historical audit

Roadmap audit (December 13, 2026): 15 focused test files / 87 checks passed. Deposit success is also user-confirmed; no app behavior changed. Remaining live mining/payout and guest-contact tasks above are not implied complete by deposit verification.

## Digging
- [x] Dig and fill only on claimed land, real holes with Climb out, salt marks, tool by depth.
- [ ] Inside of holes looks very dark in a private test view.
- [ ] Check holes, Climb out and salt marks in the Brain on a real device.

