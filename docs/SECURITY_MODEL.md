# Imagination Network – Security Model

_Version 3.0 | Last Updated: 2026-03-28_

## Security Principles

1. **Zero-Knowledge Architecture**: No server ever sees plaintext user data
2. **Client-Side Encryption**: All encryption/decryption happens on user device
3. **Key Sovereignty**: Private keys never leave device unless explicitly exported
4. **Content Authenticity**: Ed25519 signatures prove content origin
5. **Defense in Depth**: Multiple encryption layers for different scopes

---

## Threat Model

### Assets
- **User Identity**: Ed25519 private keys, ECDH keypairs
- **Content**: Posts, files, projects, tasks
- **Social Graph**: Peer connections, follow relationships
- **Credits**: Internal economy tokens

### Adversaries
1. **Passive Observer**: Network-level eavesdropper (ISP, VPN, etc.)
2. **Active Manipulator**: Malicious peer attempting to inject/modify content
3. **Compromised Infrastructure**: Malicious rendezvous beacon or signaling server
4. **Malicious Client**: Rogue peer attempting to disrupt mesh or spam

### Attack Surfaces
- **Network Transport**: WebRTC data channels, signaling messages
- **Storage**: IndexedDB, localStorage
- **Identity**: Key generation, storage, backup/recovery
- **P2P Mesh**: Peer discovery, gossip protocol, chunk exchange

---

## Encryption Architecture

### Layer 1: Identity Keys (User)

**Algorithm**: ECDH (P-256) + AES-256-GCM

**Purpose**: Wrap user's long-term private keys

**Flow**:
1. User creates account with password
2. Derive wrapping key from password using PBKDF2 (200K iterations)
3. Generate ECDH keypair (P-256)
4. Encrypt private key with wrapping key
5. Store encrypted private key + salt in IndexedDB

**Threats Mitigated**:
- ✅ Storage compromise: Private key is encrypted at rest
- ✅ Network interception: Keys never transmitted
- ❌ Weak password: User responsibility (min 8 chars enforced)
- ❌ Device theft: Encrypted, but vulnerable to keylogger/memory dump

**Implementation**: `src/lib/auth.ts`, `src/lib/crypto.ts`

---

### Layer 1b: Sovereign Recovery Vault

**Algorithm**: PBKDF2-SHA-256 (250K iterations, random salt) + AES-256-GCM, envelope signed with the identity key (ECDSA P-256)

**Purpose**: Cross-device account recovery where peers hold your backup but can never read it

**Two keyholes, never the same lock**:
1. **Local account password** — wraps the identity key on this device only (`meta:wrappedKey:<id>`). It never leaves the browser.
2. **Outer shell** — seals a vault envelope that peers may hold. The shell is sealed with either the account password (the genesis default, which follows local password changes) or a separate **Recovery Passphrase**. The chosen mode is recorded in the signed envelope.

**Flow — Seal**:
1. Derive the shell key: `PBKDF2(passphrase, salt, 250K, SHA-256)` → AES-256-GCM key
2. Encrypt the payload (identity private key + profile); the GCM additional data binds `userId` + `version`
3. Sign the envelope with the identity key; `version` is monotonic (v1, v2, …)
4. Broadcast on the `recovery-vault` mesh channel; peers that store it reply with an `ack`

**Peer custody rules** (`vaultCustody.ts`):
- A peer stores an envelope only if `verifyRecoveryVault` passes (the signer's key hashes to the vault's `userId`) and the version is strictly higher than the one it holds
- Custody is capped at 256 held vaults per device, and envelopes over 16 KB are refused
- Anyone may query by `userId`: the answer is ciphertext only the passphrase opens

**Flow — Recovery** (`/recover?id=<userId>&v=<version>`):

The Recovery Link is account-bound: it names the identity and the active shell version, never a peer, so it stays the same whichever custodians hold the vault or are online. Settings → Security shows custodians only as read-only status.

1. Boot a guest transport and ask every connected peer for the highest signed envelope for `id`
2. Optionally, the person pastes a peer ID or invite link of a friend or custodian who is not auto-discovered; that peer is dialled (manual path) and asked first. Older links with `&peer=` still work, and that peer is treated as the same kind of hint
3. Open the shell locally with the passphrase; nothing typed is sent to a peer
4. Rehydrate the identity under a new local password

**Security Properties**:
- ✅ Peer compromise: peers hold only AES-256-GCM ciphertext
- ✅ Stale or forged envelopes: only the owner can sign a new version, and higher versions replace older ones everywhere
- ✅ Version replay: GCM additional data binds `userId` + `version`
- ❌ Weak passphrase: offline brute force is slowed (250K iterations) but not prevented

**Account Merge**: `src/lib/p2p/mergeProtocol.ts` merges two accounts over a direct mesh link (channel `account-merge`). The one-time code never crosses the wire; each side proves knowledge of it with an HMAC over the session, its identity and a fresh nonce. Three wrong codes or three minutes end the session. When a merge completes, both devices leave any call at once and load the page again (`src/lib/session/refreshAfterMerge.ts`), because live call connections keep the account they were opened with.

**Implementation**: `src/lib/backup/recoveryVault.ts`, `src/lib/backup/vaultCustody.ts`, `src/lib/backup/vaultCustodyMesh.ts`, `src/pages/Recover.tsx`, `src/components/settings/SovereignSecurityPanel.tsx`

---

### Layer 1c: In-Memory Vault

**Algorithm**: AES-256-GCM (session-ephemeral, non-exportable CryptoKey)

**Purpose**: Protect sensitive in-memory values (private keys, decrypted content) from browser extension scraping

**Flow**:
1. On app boot, generate a non-exportable AES-256-GCM `CryptoKey` via `crypto.subtle.generateKey({extractable: false})`
2. When private keys are unlocked (login, signup, recovery), immediately encrypt them with `vault.seal()` → returns `{ciphertext, iv}`
3. Module-level variables hold only sealed blobs, never plaintext
4. `vault.unseal()` decrypts on demand; caller uses the value and discards it
5. Browser extensions with page access see only an opaque `CryptoKey` handle and base64 ciphertext — they cannot extract raw key bytes

**Threats Mitigated**:
- ✅ Extension scraping: `CryptoKey{extractable: false}` is not readable via JS
- ✅ Heap inspection: No plaintext secrets in module-level variables
- ✅ sessionStorage exposure: Private keys no longer stored in sessionStorage
- ❌ Determined malware: Keyloggers or memory forensics tools with OS-level access

**Implementation**: `src/lib/crypto/memoryVault.ts`, `src/lib/auth.ts`

---

### Layer 1d: Signaling Envelope Encryption

**Algorithm**: ECDH P-256 + HKDF-SHA256 + AES-256-GCM

**Purpose**: Encrypt WebRTC signaling payloads so relay servers (PeerJS Cloud) cannot inspect SDP contents, IP addresses, or DTLS fingerprints

**Flow**:
1. Each peer generates an ephemeral ECDH P-256 keypair on session start
2. Public key is included in `announce` messages (non-sensitive metadata)
3. On receiving a peer's public key, derive a shared AES-256-GCM key via `ECDH deriveBits → HKDF`
4. All `offer`, `answer`, and `ice` payloads are encrypted before sending through the relay
5. Receiving peer decrypts using the same derived key
6. Falls back to plaintext for legacy peers that don't include a public key

**Threats Mitigated**:
- ✅ Relay inspection: PeerJS Cloud sees only `{__encrypted: true, ciphertext, iv}`
- ✅ SDP leakage: IP addresses and DTLS fingerprints are encrypted
- ✅ MITM at relay: Attacker at relay cannot forge or read signaling
- ❌ First-announce interception: Initial public key exchange is visible (no PKI; acceptable for peer mesh)

**Implementation**: `src/lib/p2p/signalingEncryption.ts`, `src/lib/p2p/signaling.ts`

---

**Algorithm**: Ed25519 signing

**Purpose**: Sign presence tickets, posts, and manifests for authenticity

**Flow**:
1. Generate Ed25519 keypair on first boot
2. Store in localStorage (`p2p-rendezvous-ed25519`)
3. Use private key to sign:
   - Presence tickets (P2P discovery)
   - Post content (author verification)
   - File manifests (integrity)
4. Peers verify signatures using public key

**Threats Mitigated**:
- ✅ Content tampering: Signature mismatch detected
- ✅ Impersonation: Attacker cannot forge signature without private key
- ✅ Replay attacks: Nonces + timestamps in signed payloads
- ❌ Key loss: Rendezvous keys are device-local; account identity is recovered through the Sovereign Recovery Vault (Layer 1b)

**Implementation**: `src/lib/p2p/rendezvousIdentity.ts`, `src/lib/p2p/presenceTicket.ts`

---

### Layer 3: File Encryption

**Algorithm**: AES-256-GCM per-file, SHA-256 content addressing

**Purpose**: Encrypt files before storage and P2P sharing

**Flow**:
1. Generate random 256-bit AES key per file
2. Chunk file into 64KB blocks
3. For each chunk:
   - Generate random 12-byte IV
   - Encrypt chunk with AES-256-GCM (key + IV)
   - Hash ciphertext with SHA-256 → chunk reference
   - Store `{ ref, ciphertext, IV, seq }` in IndexedDB
4. Create manifest: `{ fileId, chunkRefs[], mimeType, size }`
5. Sign manifest with Ed25519 rendezvous key
6. Store manifest in IndexedDB

**Threats Mitigated**:
- ✅ Eavesdropping: Ciphertext unreadable without key
- ✅ Tampering: SHA-256 mismatch if chunk modified
- ✅ Replay: Chunk refs are deterministic from ciphertext
- ✅ Deduplication: Same content → same hash
- ❌ Metadata leakage: File size, chunk count visible to observers

**Implementation**: `src/lib/fileEncryption.ts`

---

### Layer 4: Project Keys (Shared Encryption)

**Status**: 🔐 Planned (Phase 4)

**Algorithm**: AES-256-GCM project key + per-member wrapping

**Purpose**: Encrypt shared project content (posts, files, tasks)

**Planned Flow**:
1. Project creator generates random 256-bit project key
2. For each member:
   - Derive shared secret using ECDH (creator ↔ member)
   - Wrap project key with shared secret (AES-GCM)
   - Store wrapped key in project metadata
3. Project content encrypted with project key
4. Key rotation on member join/leave

**Threats Mitigated**:
- ✅ Unauthorized access: Non-members cannot decrypt
- ✅ Member removal: Key rotation invalidates old keys
- ❌ Insider threat: Members see all project content
- ❌ Key distribution: Requires online coordination

---

## Content Authenticity

### Signing Pipeline

#### Posts
**Signed Fields**:
```json
{
  "author": "<user-id>",
  "content": "<post-text>",
  "manifestIds": ["<file-manifest-id>"],
  "projectId": "<project-id-optional>",
  "createdAt": "<timestamp>",
  "tags": ["<tag>"]
}
```

**Signature**: Ed25519 over canonical JSON (excluding signature field)

**Verification**:
- Posts, comments and projects also carry the author's or owner's identity-key signature (`authorProof`, `src/lib/p2p/authorProof.ts`); a signature that doesn't match is refused, and only the author's newer signature changes what they wrote
- Items without one are shown as Unverified; from 5 January 2027 new ones are refused
- Replication orchestrator refuses tampered posts

#### Manifests
**Signed Fields**:
```json
{
  "fileId": "<uuid>",
  "chunkRefs": ["<sha256-hash>"],
  "mimeType": "image/png",
  "totalSize": 123456,
  "createdAt": "<timestamp>"
}
```

**Signature**: Ed25519 over canonical JSON

**Verification**:
- Chunk protocol rejects invalid manifests
- Replication refuses unsigned manifests
- UI shows file authenticity status

---

## Identity Recovery

### Sovereign Recovery Vault (live)

Identity recovery runs through the Sovereign Recovery Vault described in [Layer 1b](#layer-1b-sovereign-recovery-vault): a signed, monotonic AES-256-GCM envelope held by mesh peers and opened locally with the outer-shell passphrase, plus the HMAC-based Sovereign Account Merge.

### Shamir's Secret Sharing (not wired into the UI)

A Shamir's Secret Sharing library over GF(256) (`IDR1-<base64>` shares) still exists in `src/lib/crypto/identityRecovery.ts`, with a panel in `src/components/p2p/settings/IdentityRecoveryPanel.tsx`, but no page mounts that panel. It is not a live recovery method.

---

## P2P Security

### Connection Security

**Transport**: WebRTC data channels with DTLS encryption

**Threat**: Man-in-the-middle during signaling

**Mitigation**:
- DTLS provides end-to-end encryption over WebRTC
- Presence tickets signed with Ed25519 (identity binding)
- Peer fingerprint verification (future: manual verification flow)

---

### Gossip Protocol Security

**Threat**: Malicious peer injects false messages

**Mitigation**:
- All posts signed with Ed25519
- Signature verification before accepting message
- Nonces prevent replay attacks
- TTL limits message propagation

**Threat**: Flood attack (spam mesh with messages)

**Mitigation**:
- Rate limiting (planned)
- Peer reputation system (planned)
- Block/ignore peer functionality

---

### Chunk Exchange Security

**Threat**: Attacker serves corrupted chunks

**Mitigation**:
- SHA-256 content addressing
- Hash mismatch → chunk rejected
- Request retried from different peer

**Threat**: Chunk request tracking (privacy leak)

**Mitigation**:
- No correlation between chunk requests
- Encrypted transport (WebRTC DTLS)
- Future: PIR (Private Information Retrieval)

---

## Alternate Transports Threat Model

### WebTorrent DHT (retired)
_The Integrated/WebTorrent DHT transport was retired in April 2026 and is off by default; file swarming now runs over the mesh's own DataChannels. Kept for reference._

**Attack Surface**: BroadcastChannel metadata exposure

**Mitigation**:
- Mandatory signature checks on all messages
- Telemetry alerts on verification failures
- Rate limiting per peer

### GUN.js Overlay
**Attack Surface**: Gossip message authenticity

**Mitigation**:
- Optional message signing (planned)
- Timestamp freshness checks
- Peer reputation tracking

---

## Storage Security

### IndexedDB
**Threat**: Local storage compromise (malware, physical access)

**Mitigation**:
- Private keys encrypted with user password (PBKDF2)
- File chunks encrypted with per-file keys
- Ed25519 rendezvous key in localStorage (encrypted future)

**Threat**: Storage quota exhaustion (DoS)

**Mitigation**:
- Quota monitoring (planned)
- User warnings at 80% capacity
- Chunk garbage collection

### External Device Storage

**Threat**: Physical access to external storage device

**Mitigation**:
- All data written to external devices is encrypted with AES-256-GCM using keys derived from the user's private key (PBKDF2, 100K iterations)
- HMAC integrity tags accompany every record; tampered data is rejected on read
- Key material never leaves browser IndexedDB — the external device stores only ciphertext
- Periodic scrub job (every 6 hours) verifies HMAC integrity and reports corruption
- Atomic writes (temp file + overwrite) prevent partial-write corruption on disconnect

**Threat**: Permission revocation / device removal

**Mitigation**:
- Provider health checks detect revoked permissions and surface recovery UI
- Critical metadata (identity, sessions, keys) always stays in browser IndexedDB
- Data can be rebuilt from mesh peers if external copy is lost

**Implementation**: `src/lib/storage/providers/externalDeviceProvider.ts`, `src/lib/storage/providers/scrubJob.ts`

---

## Authentication & Authorization

### Handle System
**Claim Schema**:
```json
{
  "username": "<handle>",
  "owner_public_key": "<ed25519-pubkey>",
  "timestamp": "<ms-since-epoch>",
  "nonce": "<monotonic-integer>",
  "signature": "<base64url-signature>"
}
```

**Security Properties**:
- **Replay Protection**: Nonces must strictly increase
- **Uniqueness**: Public key binding prevents impersonation
- **Portability**: Handle moves with private key

**Threat**: Nonce desync across peers

**Mitigation**:
- Validators persist highest observed nonce per handle
- Reject lower nonces
- Gossip nonce updates

---

## Network Security

### Signaling Server
**Trust Model**: Semi-trusted (metadata only)

**What Signaling Sees**:
- Peer IDs (ephemeral)
- Connection timing
- Approximate peer count

**What Signaling Does NOT See**:
- Post content (encrypted in WebRTC)
- File chunks (end-to-end encrypted)
- Identity keys (never transmitted)

**Mitigation for Malicious Signaling**:
- DTLS over WebRTC prevents signaling MITM
- Presence tickets signed (identity binding)
- Self-hostable signaling servers

---

### Rendezvous Beacons
**Trust Model**: Untrusted (can be malicious)

**What Beacons See**:
- Public keys in presence tickets
- Approximate peer locations
- Connection timing

**What Beacons Do NOT See**:
- Post content
- File chunks
- Private keys

**Mitigation**:
- Presence tickets signed (authenticity)
- Multiple beacons for redundancy
- Self-hostable beacons

---

## Streaming Security

### WebRTC Media Streams
**Encryption**: DTLS-SRTP (WebRTC default)

**Threat**: Eavesdropping on media

**Mitigation**:
- End-to-end DTLS encryption
- No server-side decryption (pure P2P mesh)
- TURN relays only see encrypted packets

**Threat**: Unauthorized room access

**Mitigation**:
- Invitation tokens (short-lived)
- Host approval for private rooms
- Ban/unban controls

---

## Monitoring & Alerts

### Security Events (Logged)
- Failed signature verifications
- Chunk hash mismatches
- Invalid presence tickets
- Peer connection failures
- Storage quota warnings

### Future: Automated Alerts
- Webhook notifications for anomalies
- Dashboard for security events
- Rate limit violations

---

## Compliance & Privacy

### GDPR
- **Right to Access**: Export account functionality
- **Right to Erasure**: Local deletion of all user data
- **Data Portability**: JSON export of all content
- **Consent**: Explicit P2P opt-in

### Zero-Knowledge Compliance
- No server sees plaintext (GDPR "processing")
- User controls all keys (Data Controller)
- Optional relay services are end-to-end encrypted

---

## Security Roadmap

### Immediate (Phase 5)
- ✅ Ed25519 signatures on posts/manifests
- ✅ Sovereign Recovery Vault (signed, peer-held recovery envelopes)
- 🚧 Connection approval flow
- 🚧 Peer blocklist persistence

### Near-Term (Phase 6)
- Rate limiting + reputation system
- Peer fingerprint verification UI
- Storage quota monitoring
- Backup reminders

### Long-Term
- Post-quantum cryptography migration
- PIR for chunk requests
- HSM support for key storage
- Formal security audit

---

## Security Best Practices (Users)

1. **Strong Password**: Use 16+ character passphrase for account encryption
2. **Backup Identity**: Export account backup and store securely
3. **Seal a Recovery Vault**: Settings → Security → Sovereign Identity, ideally with a separate Recovery Passphrase, and keep your recovery link
4. **Verify Peers**: Manually verify fingerprints for high-trust connections (future)
5. **Update Regularly**: Keep browser/app updated for security patches

---

## Security Contact

**Vulnerability Disclosure**: If you discover a security issue, please report it responsibly:
- Open a GitHub issue (if not critical)
- Email: [security contact needed]
- PGP key: [to be added]

Do not publicly disclose critical vulnerabilities before coordinated disclosure.

---

## Related Documentation
- [PROJECT_SPEC.md](./PROJECT_SPEC.md) - Technical specifications
- [GOALS_VISION.md](./GOALS_VISION.md) - Project goals
- [ROADMAP_PROJECTION.md](./ROADMAP_PROJECTION.md) - Development roadmap
- [security/content-authenticity.md](./security/content-authenticity.md) - Detailed signing guide
- [security/alternate-transports-threat-model.md](./security/alternate-transports-threat-model.md) - Transport security
