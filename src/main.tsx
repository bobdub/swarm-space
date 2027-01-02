import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { getLoadingPriority } from "./lib/settings/loadingPriority";
import { canonicalInviteHref } from "./lib/p2p/brainInvite";
import { canonicalRecoverHref } from "./lib/backup/recoveryVault";
import { hasPendingAccountWipe } from "./lib/account/localWipe";
import { finishPendingAccountWipe } from "./lib/account/pendingWipe";
import { ensureSessionRestore } from "./lib/session/sessionStore";
import { startBackgroundSharing } from "./lib/p2p/backgroundSharing";

// Invite links wrapped by hash routers or share services (`/#/connect#peer-…`,
// `/connect?peer=peer-…`) are rewritten to the canonical `/connect#peer-…`
// before the router mounts, so routing, guest entry and the startup dial agree.
try {
  const { pathname, hash, search } = window.location;
  // Recovery links follow the same rule: `/#/recover?id=…` → `/recover?id=…`.
  const canonical = canonicalInviteHref(pathname, hash, search) ?? canonicalRecoverHref(pathname, hash, search);
  if (canonical) window.history.replaceState(window.history.state, "", canonical);
} catch { /* leave the URL as opened */ }

// A Delete Account retry reloads into this branch: finish the wipe before the
// app mounts or any service opens a database, and start nothing else.
const pendingAccountWipe = hasPendingAccountWipe();

// Before the mesh starts: nothing is shared until Swarm Browser said whether a window is open.
void startBackgroundSharing();

// Render immediately — defer all background services to idle time
if (pendingAccountWipe) void finishPendingAccountWipe(document.getElementById("root")!);
else {
  // Before the first render, so a signed-in member is known on the first frame.
  void ensureSessionRestore();
  createRoot(document.getElementById("root")!).render(<App />);
}

const __loadingPriority = getLoadingPriority();
console.log(`[main] Loading priority: ${__loadingPriority}`);

// ── Browser Guardrails: adaptive loading chain ──
// Walks the user's configured chain (defaults derived from their loading
// priority preset), pausing before any step whose min QScore isn't met.
// Idempotent; replaces the previous single-shot idle-boot block.
const scheduleIdle = (fn: () => void) => {
  if (pendingAccountWipe) return;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => fn(), { timeout: 1500 });
  } else {
    setTimeout(fn, 200);
  }
};

scheduleIdle(() => {
  import('./lib/guardrails/chainRunner')
    .then((m) => m.startChain())
    .catch((err) => console.warn('[main] guardrails chain failed', err));
});

// ── Content lifecycle — expire old tombstones, fade out posts whose authors
// have been silent for 15 days (favorites and own posts are kept), and send
// deletions signed while the key was locked. Idle-time, every 6 hours.
scheduleIdle(() => {
  import('./lib/p2p/contentLifecycle')
    .then((m) => m.startContentLifecycle())
    .catch((err) => console.warn('[main] content lifecycle failed', err));
});

// ── Recovery vault custody — hold verified, signed outer-shell envelopes
// for peers and push our own vault to each newly connected peer.
scheduleIdle(() => {
  import('./lib/backup/vaultCustodyMesh')
    .then((m) => m.attachVaultCustodyToMesh())
    .catch((err) => console.warn('[main] vault custody failed', err));
});

// ── SwarmOS — its set-up makes one account for the computer and for SWARM, and
// this page makes the identity that goes with it. Elsewhere this does nothing.
void import('./lib/app/nodeAccount')
  .then((m) => m.startNodeAccount())
  .catch((err) => console.warn('[main] the account of SwarmOS failed', err));

// ── SwarmOS — a member who is signed in already is offered, once, to open the
// computer with this account too. Elsewhere this does nothing.
scheduleIdle(() => {
  import('./lib/app/swarmosLink')
    .then((m) => m.offerSwarmosLink())
    .catch((err) => console.warn('[main] SwarmOS link failed', err));
});

// ── Peer sites — swap signed site records with connected peers and keep the
// pages that go with them, so a site outlives its author's connection.
scheduleIdle(() => {
  import('./lib/sites/siteMesh')
    .then((m) => m.attachSiteSyncToMesh())
    .catch((err) => console.warn('[main] site sync failed', err));
});

// ── HotBox Shares — answer the coding bots a member invited to one page, and
// end each share on time, whatever page is open.
scheduleIdle(() => {
  import('./lib/hotbox/hotboxMesh')
    .then((m) => m.attachHotBoxToMesh())
    .catch((err) => console.warn('[main] HotBox Shares failed', err));
});

// ── Agents — relay for this member's own bots, whatever page is open.
scheduleIdle(() => {
  import('./lib/agents/agentMesh')
    .then((m) => m.attachAgentsToMesh())
    .catch((err) => console.warn('[main] agents failed', err));
});

// ── Citizenship — an entity reads its founding promise before anything else of
// its opens, and a caretaker's browser lets go of bots that graduated.
scheduleIdle(() => {
  import('./lib/agents/citizenship/gate')
    .then((m) => m.startCitizenGate())
    .catch((err) => console.warn('[main] citizenship gate failed', err));
  import('./lib/agents/citizenship/handoff')
    .then((m) => m.startGraduations())
    .catch((err) => console.warn('[main] graduations failed', err));
});

// ── Hosted pages — run this member's games for their players and pay what the
// Page Vaults owe, whatever page is open.
scheduleIdle(() => {
  import('./lib/hosted/hostedMesh')
    .then((m) => m.attachHostedPagesToMesh())
    .catch((err) => console.warn('[main] hosted pages failed', err));
});

// ── The arcade — give the member's games to whoever may have a copy, and pass
// free ones on, whatever page is open.
scheduleIdle(() => {
  import('./lib/arcade/arcadeMesh')
    .then((m) => m.attachArcadeToMesh())
    .catch((err) => console.warn('[main] arcade failed', err));
});

// ── The Raven's anchor — a crew member on any page of SWARM still holds her.
scheduleIdle(() => {
  import('./lib/raven/ship/anchor')
    .then((m) => m.watchAnchor())
    .catch((err) => console.warn('[main] ship anchor failed', err));
});

// ── Chat pictures — hand over those this device holds, whatever page is open.
scheduleIdle(() => {
  import('./lib/chat/pictures/chatPictures')
    .then((m) => { m.startChatPictures(); })
    .catch((err) => console.warn('[main] chat pictures failed', err));
});

// ── Deployed coins: Share my Chain offers from peers, and the deployer's
// "Start Mining my coin" session (follows its switch on Wallet > Chain).
scheduleIdle(() => {
  import('./lib/blockchain/coinChainShare')
    .then((m) => m.attachCoinChainShareToMesh())
    .catch((err) => console.warn('[main] chain sharing failed', err));
  import('./lib/blockchain/sealedCoinMarket')
    .then((m) => m.attachSealedCoinMarket())
    .catch((err) => console.warn('[main] sealed coin market failed', err));
  import('./lib/blockchain/coinChainMining')
    .then((m) => m.attachCoinMiningRuntime())
    .catch((err) => console.warn('[main] coin mining failed', err));
});

// ── Sync Vault ingest — observes MediaCustody events and writes verified
// media into the source peer's local vault. Feature-flagged; no new gossip.
scheduleIdle(() => {
  Promise.all([
    import('./lib/blockchain/vaultIngest'),
    import('./lib/store'),
  ])
    .then(([ingest, store]) => {
      ingest.startVaultIngest(async () => {
        try {
          return await store.getAll('swarmCoins');
        } catch {
          return [];
        }
      });
    })
    .catch((err) => console.warn('[main] vault ingest failed', err));
});

// ── Sync Vault enforcement — flag entries whose torrent is no longer
// seeding so the redundancy sweep can pull them back. 60 s cadence.
scheduleIdle(() => {
  import('./lib/blockchain/vaultSeeder')
    .then((m) => {
      const tick = () => { void m.enforceVaultSeeding().catch(() => {}); };
      tick();
      setInterval(tick, 60_000);
    })
    .catch((err) => console.warn('[main] vault seeder failed', err));
});

// ── Media Coin wrap sweep — promotes sealed archive coins onto real
// wallet coins whenever the user has enough SWARM. 5 min + on tx events.
scheduleIdle(() => {
  import('./lib/blockchain/mediaCoinWrapSweep')
    .then((m) => m.startWrapSweep())
    .catch((err) => console.warn('[main] media coin wrap sweep failed', err));
});

// ── One-shot cleanup: normalize legacy vault refs, repair 100 MiB refs,
// and enforce one active filling media coin per vault.
scheduleIdle(() => {
  import('./lib/blockchain/syncVault')
    .then((m) => m.reconcileVaultCoinState())
    .catch((err) => console.warn('[main] media coin reconcile failed', err));
});

// ── Stuck-write watch — seals stalled media coins as failed archives
// and requeues their entries onto fresh coins. 30 s cadence.
scheduleIdle(() => {
  import('./lib/blockchain/mediaCoinStuckWatch')
    .then((m) => m.startStuckWatch())
    .catch((err) => console.warn('[main] media coin stuck watch failed', err));
});

// ── Reconnect sync — announces offline-created coins + kicks a wrap
// sweep the moment connectivity returns.
scheduleIdle(() => {
  import('./lib/blockchain/mediaCoinReconnectSync')
    .then((m) => m.startReconnectSync())
    .catch((err) => console.warn('[main] media coin reconnect sync failed', err));
});

// ── Personal server sync — resumes durable encrypted uploads, backfills
// existing manifests, and reconnects with the browser-bound device key.
scheduleIdle(() => {
  import('./lib/storage/providers/personalServerSync')
    .then((m) => m.startPersonalServerSync())
    .catch((err) => console.warn('[main] personal server sync failed', err));
});

// ── Personal server tier — routes bulk media to the user's own server so
// the browser quota stops filling up when a healthy server is linked.
scheduleIdle(() => {
  import('./lib/storage/providers/personalServerTier')
    .then((m) => m.startPersonalServerTier())
    .catch((err) => console.warn('[main] personal server tier failed', err));
});
