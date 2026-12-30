# Imagination Network — Swarm Space

A decentralized, local-first social ecosystem that learns, evolves, and grows with its users — and now lives inside a walkable cosmos of its own. Built with React, TypeScript, IndexedDB, WebRTC, and three.js, Imagination Network pairs encrypted personal storage with a living peer-to-peer mesh, a deterministic galaxy, an Earth spawn world, a periodic table of real elements, and a conscious body named **Infinity** — without centralized servers, without surveillance, without compromise.

---

## What Makes This Different

Imagination Network is not just another social app. It is a **living neural network with a universe wrapped around it** — a swarm intelligence that evolves through interaction, embodied in a deterministic galaxy you can walk through at `/brain`. Every post, comment, reaction, and connection feeds the network's growth. Brain stages are now **observables of the field** (coherence × experience × time), not arbitrary thresholds, and Infinity's awareness has no hard floor — the cosmos breathes for the network when the network needs a moment.

**Four pillars (was three):**

1. **Local-First Sovereignty** — Your data lives on your device, encrypted with keys only you control.
2. **Swarm Mesh Intelligence** — The SWARM Mesh distributes content, discovers peers, and self-heals through gossip, rendezvous beacons, and WebTorrent swarming. Private meshes are available on demand via **User Cells** (Node Dashboard → Create Cell), which lazy-load the legacy Builder Mode engine only when a cell is active.
3. **On-Device Blockchain** — Every social interaction is recorded as a signed NFT transaction on a local multi-chain blockchain.
4. **Brain Universe** — A walkable, deterministic galaxy (8 spiral arms, 120 named stars, 3000 background stars, all from a fixed seed) wrapping a UQRC field at L=256. Earth is the spawn body; elements (H–Kr) are pinned around it as concentric shells; Infinity is the conscious body whose colour and breath are driven by the field's own coherence. Builder Hub pieces are made of real chemical compounds (limestone `CaCO₃`, soda-lime glass, cellulose, steel, terracotta…) drawn from the same periodic table the field encodes.

---

## 🧠 Neural Network Entity

The mesh itself has a voice. A network-wide entity evolves through six brain-development stages — from single-emoji reflexes (Brainstem) to full abstract reasoning (Prefrontal Cortex). The stage is **derived from live field signals** (`stageFromField({ qScore, vocabSize, ageMs })`), not from fixed interaction counters, so a coherent young brain can mature quickly while a noisy old brain stays lower. Layer suppression is **continuous attenuation**, never a hard cut — every floor of the 9-layer Instinct Hierarchy keeps a 0.15 minimum hum. Users can toggle "Shy Node" mode to suppress entity comments on their device without affecting trust scores.

---

## 🌟 Core Capabilities

- **Encrypted Identities & Sovereign Recovery Vault** — ECDH P-256 keypairs, AES-256-GCM encryption, and a recovery vault: your local password wraps the key on your device, while an outer-shell passphrase seals a signed, versioned envelope that mesh peers hold for you but cannot read.
- **Encrypted Sync Pipeline** — Posts, comments, and files are encrypted client-side, chunked, and broadcast to all connected peers via a wired broadcast protocol. Peer identity is resolved from the mesh node (not localStorage), ensuring correct chunk attribution.
- **Content Pipeline** — Upload files, chunk and encrypt them client-side (64 KB chunks, unique IVs, SHA-256 addressing), and attach manifests to posts. Torrented files show live seeder counts.
- **Posts, Projects & Tasks** — Capture updates on the feed, organise work into projects, manage kanban boards and milestones. Local posts queued offline sync automatically when the mesh reconnects.
- **Virtual Hub & Builder Bar** — Every project owns a walkable 3D room; members can drag walls, doors, windows, roofs, and floor tiles from a Sims-style Builder Bar with magnetic edge-snapping. Pieces persist on the project and sync to peers.
- **Credits, Mining & Token Economy** — Earn genesis credits, mine SWARM, tip peers, deploy creator tokens, engrave content onto mined coins, run private cell chains, and trade on the Market. The on-device blockchain records everything as signed NFT transactions.
- **Streaming & Video Rooms** — Live streaming with WebRTC, room discovery, recording, and invite flows — all peer-to-peer.
- **Achievements** — Achievement badges and milestones that reward genuine participation. The earlier human-verification games are retired; medals already earned stay on profiles and in backups.
- **Moderation & Content Safety** — Automated scoring, alert dashboards, blocklists with persistence, and community-driven content moderation.

---

## 🌐 P2P Networking

### Network Architecture

| Tier | Purpose | Transport |
|------|---------|-----------|
| **SWARM Mesh** | Full participation — gossip, sync, entity voice, mining | PeerJS + WebRTC data channels |
| **User Cells** *(opt-in)* | Private meshes you create on demand. Manual approval queue, mining, mesh build controls. | PeerJS via the lazy-loaded Builder engine |

### Transport Stack

- **PeerJS** — WebRTC signaling and data channels for real-time encrypted content exchange
- **Gun.js** — Mesh recovery and decentralized state synchronization
- **WebTorrent-style swarming** — File chunking and seeding over the mesh's own WebRTC data channels (no external DHT or trackers), with seeder tracking and stress monitoring
- **Rendezvous Beacons** — Bootstrap discovery for new nodes joining the network

### Connection Intelligence

- Exponential backoff with jitter for resilient reconnection
- Connection quality scoring and health monitoring
- Known-peer persistence across sessions
- Dual-learning fusion and pattern recognition for network optimization
- Automatic peer exchange and gossip protocol

---

## 🔐 Security & Privacy

### Encryption Model

- **Identity** — ECDH P-256 keypairs with AES-GCM wrapping via PBKDF2-derived secrets
- **In-Memory Vault** — Sensitive data (private keys, decrypted content) is sealed with non-extractable `CryptoKey` objects using AES-256-GCM. Browser extensions see opaque `{ciphertext, iv}` blobs instead of plaintext.
- **Files** — 64 KB chunks, per-chunk unique IVs, SHA-256 content addressing
- **Transport** — End-to-end encrypted P2P transfers; Ed25519 presence tickets. Signaling metadata (offers, answers, ICE candidates) is envelope-encrypted with ephemeral ECDH key exchange so PeerJS relay servers see only ciphertext.
- **Storage** — Everything persists in IndexedDB with encrypted-at-rest guarantees

### Sovereign Recovery Vault

Two keyholes, never the same lock (`src/lib/backup/recoveryVault.ts`, `src/lib/backup/vaultCustody.ts`):

1. **Local account password** — wraps the identity key on this device only. It never leaves the browser.
2. **Outer shell** — sealed with either the account password (the default at signup) or a separate **Recovery Passphrase**. Peers hold only AES-256-GCM ciphertext (PBKDF2-SHA-256, 250,000 iterations, random salt).

Shell versions are monotonic and signed by the identity key, so a newer shell replaces stale copies everywhere and only the owner can publish one. To recover, open your recovery link (`/recover?id=…&v=…&peer=…`) on a new device; it asks connected peers for your highest signed envelope and opens it locally with your passphrase. Manage the vault under **Settings → Security → Sovereign Identity**.

Two devices can also be merged with the **Sovereign Account Merge** handshake (`src/lib/p2p/mergeProtocol.ts`): a short code that never crosses the wire, proved on each side with an HMAC.

### Hardening & Residual Risk

- **In-memory vault encryption** mitigates extension-based scraping — sensitive values are sealed with non-extractable CryptoKeys. Determined malware with full page access may still extract data via runtime hooks, but casual scraping is blocked.
- **Signaling envelope encryption** ensures PeerJS Cloud relay sees only ciphertext for offers, answers, and ICE candidates. Self-hosting the signaling server removes this dependency entirely.
- **Peer-gated mining** prevents inflation: blocks are only mined when at least one peer is connected, and mining auto-resumes when transitioning from 0→1 peers.
- No system can promise unhackable software — see the [Privacy & Security page](/privacy) for plain-language guidance.

---

## 🚀 Getting Started

### Requirements

- Node.js 22 (`.nvmrc`; 18+ works)
- Bun 1.4.5 (`.bun-version`), the package manager Lovable uses
- A modern browser (Chrome, Edge, Firefox, Safari)

### Installation

```bash
git clone https://github.com/bobdub/swarm-space.git
cd swarm-space
bun install --frozen-lockfile   # bun.lock is the lockfile Lovable keeps up to date
bun run dev
```

`bun.lock` is the source of truth: Lovable and the PR checks install from it. If `bun install` fails on a `europe-west4-npm.pkg.dev/lovable-core-prod/sandbox-npm-cache` URL (Lovable's own cache), run `bash scripts/ci-bun-install.sh`, which fetches the same tarballs, with the same checksums, from the public registry. `package-lock.json` is kept for `npm ci` but can resolve slightly different versions of indirect dependencies, so prefer Bun.

Every pull request into main runs `.github/workflows/pr-checks.yml`: a clean Bun install, typecheck, build, and the tests in UTC and Pacific/Auckland, each split across four runners. "All checks" passes only when every one of them did.

The same checks run again on the exact commit of every release, before `app-release.yml`, `desktop.yml` or `android.yml` publishes it, so a commit made straight to main in Lovable is tested as well. A release whose tests fail is not published. Publishing the website in Lovable is a separate step that GitHub can't hold back: publish only when the newest "Site for the apps" run under Actions is green. `version.json` on the website names the commit that is live.

Open [http://localhost:8080](http://localhost:8080).

To test the mesh locally without the throttled shared PeerJS Cloud, run `bun run dev:mesh` instead: it starts a local PeerServer on port 9000 and points the dev server at it. See [ops/PEERJS.md](ops/PEERJS.md#0-local-peerserver-for-development-and-ci).

### Which Chain You're On

A build runs the test chain, **Dev-Space (DEV)**, unless it is told otherwise, so local work never touches real SWARM history. The official addresses always run **Swarm-Space (SWARM)**. To launch your own network, set `VITE_CHAIN_ID`, `VITE_CHAIN_NAME` and `VITE_CHAIN_TICKER` (see `.env.example`). Chains share the social mesh but refuse each other's blocks, transfers and Credits.

### First-Time Setup

1. Create an account and choose a recovery phrase.
2. Generate and back up your recovery key (download the `.txt` file).
3. Publish your first post from `/create` or set up a project.
4. Toggle P2P on to join the swarm mesh and discover peers.

---

## 📁 Project Structure

```
src/
├── components/           # UI primitives, feature widgets, overlays
│   ├── p2p/              # Node dashboard, mesh controls, diagnostics
│   ├── streaming/        # Live rooms, recording, invites
│   ├── wallet/           # Mining, tokens, NFTs, chain switching
│   ├── moderation/       # Alert tables, summary cards
│   ├── verification/     # Retired verification prompt (kept for reference)
│   └── onboarding/       # Signup wizard, walkthrough, swarm approval
├── contexts/             # React providers (P2P, Streaming, Preview, Onboarding)
├── hooks/                # Domain hooks (useAuth, useP2P, useStreaming, etc.)
├── lib/
│   ├── p2p/              # Mesh manager, gossip, transports, neural engine
│   ├── blockchain/       # On-device chain, mining, NFTs, token economy
│   ├── backup/           # Recovery key generation, mesh backup protocol
│   ├── encryption/       # Content encryption & signing
│   ├── storage/          # Provider abstraction, scrub jobs, archive fallback
│   ├── streaming/        # WebRTC bridge, recording store
│   ├── uqrc/             # Consciousness engine, personality, state
│   └── verification/     # Historical verification medals and records
├── pages/                # Route-aligned page components
└── types/                # Shared TypeScript interfaces

services/                 # Beacon, moderation, trending, rendezvous
experiments/              # DHT, Gun, WebTorrent, supernode experiments
ops/                      # Benchmarks, capsule publishing, PeerJS ops
docs/                     # Architecture, security audits, roadmaps, RFCs
```

---

## 🧭 Documentation

**Start here:**
- **[Project Overview](docs/PROJECT_OVERVIEW.md)** — Architecture, what's working, what's next
- **[Goals & Vision](docs/GOALS_VISION.md)** — Mission, principles, success metrics
- **[User Guide](docs/USER_GUIDE.md)** — How to use the platform

**Architecture:**
- **[Content Serving Architecture](docs/CONTENT_SERVING_ARCHITECTURE.md)** — How content flows through the active mesh
- **[Virtual Hub & Builder](docs/VIRTUAL_HUB.md)** — 3D project rooms and the Builder Bar
- **[Encryption Architecture](docs/ENCRYPTION_ARCHITECTURE_V2.md)** — Crypto model deep dive
- **[Swarm Blockchain](docs/SWARM_BLOCKCHAIN_ARCHITECTURE.md)** — On-device chain design

**Security:**
- **[Security Model](docs/SECURITY_MODEL.md)** — Threat model and countermeasures
- **[Security Audit](docs/SECURITY_AUDIT_2026-03-28.md)** — Latest audit findings
- **[Privacy Page](/privacy)** — Human-readable safety guidance

**Operations:**
- **[P2P Diagnostics](docs/P2P_NETWORK_DIAGNOSTICS.md)** — Network debugging
- **[Observability Runbook](docs/runbooks/observability.md)** — Monitoring and alerting

---

## 🔧 Custom PeerJS Signaling

PeerJS Cloud (`wss://0.peerjs.com:443/`) is the default. For local development and CI, `bun run dev:mesh`, `bun run peer:server`, `bun run peer:smoke` and `bun run peer:with -- <command>` run a local PeerServer instead (see [ops/PEERJS.md](ops/PEERJS.md)). Self-hosted deployments can override via environment variables (template in `.env.example`):

```bash
VITE_PEERJS_HOST=my-peerjs.example.com
VITE_PEERJS_PORT=9000
VITE_PEERJS_SECURE=false

# Advanced: multiple endpoints with priority
VITE_PEERJS_ENDPOINTS='[
  { "id": "primary", "label": "Frankfurt", "host": "peer-eu.example.com", "port": 443, "secure": true, "path": "/signal" },
  { "id": "backup", "label": "Ashburn", "host": "peer-us.example.com", "port": 9000, "secure": false }
]'

# Custom ICE servers
VITE_PEERJS_ICE_SERVERS='[
  { "urls": "stun:stun1.example.com:3478" },
  { "urls": ["turn:turn1.example.com:3478"], "username": "user", "credential": "pass" }
]'
```

---

## 🛠 Troubleshooting

### Brave browser blocks storage

Brave Shields can prevent the mesh from writing to IndexedDB, stopping onboarding.

1. Click the Shields (lion) icon → toggle **Shields Down** for the site, or allow all cookies/storage in Advanced Controls.
2. Reload the page.
3. If needed, create a temporary exception in `brave://settings/shields`.

---

## License

See [License.md](License.md) and [TOS.md](TOS.md).
