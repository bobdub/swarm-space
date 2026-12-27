/**
 * Logical Loading Points registry.
 *
 * Each point wraps an existing subsystem's dynamic import so the chain
 * runner can start / pause / resume it without rewriting the subsystem.
 */

import { getLoadingChainConfig } from './config';
import { neededQ } from './neededQ';
import { waitForHealth } from './waitForHealth';

/** The longest one part of a point holds back for the next. */
const BETWEEN_PARTS_MAX_WAIT_MS = 8000;

/** Let a stressed browser recover between two heavy parts of one point. */
async function breathe(id: LoadingPointId): Promise<void> {
  const cfg = getLoadingChainConfig();
  const point = getLoadingPoint(id);
  if (!cfg.adaptive || !point) return;
  await waitForHealth(() => neededQ(point, cfg), { maxWaitMs: BETWEEN_PARTS_MAX_WAIT_MS });
}

export type LoadingPointId =
  | 'local'
  | 'mesh'
  | 'brain'
  | 'brain-game'
  | 'blockchain'
  | 'torrents'
  | 'mining';

export interface LoadingPoint {
  id: LoadingPointId | string;
  label: string;
  essential: boolean;
  /** Won't start below this QScore. */
  minQScore: number;
  /** Suggests running work should back off below this QScore. */
  pauseBelowQScore: number;
  /** Idempotent boot. */
  start: () => Promise<void>;
  /** Optional teardown-lite: subsystem quiets down but keeps state. */
  pause?: () => void;
  resume?: () => void;
}

const points = new Map<string, LoadingPoint>();

export function registerLoadingPoint(p: LoadingPoint): void {
  points.set(p.id, p);
}

export function getLoadingPoint(id: string): LoadingPoint | undefined {
  return points.get(id);
}

export function listLoadingPoints(): LoadingPoint[] {
  return Array.from(points.values());
}

/** Register the seven built-in points that mirror `src/main.tsx` idle boots. */
export function registerDefaultPoints(): void {
  registerLoadingPoint({
    id: 'local',
    label: 'Local first',
    essential: true,
    minQScore: 0,
    pauseBelowQScore: 0,
    start: async () => {
      // Local sync flag reconciliation — cheap, always runs.
      try {
        const rawState = localStorage.getItem('p2p-connection-state');
        const connState = rawState ? (JSON.parse(rawState) as { enabled?: boolean; turnedOffAt?: number | null }) : null;
        if (connState?.enabled && !connState.turnedOffAt) {
          const raw = localStorage.getItem('swarm-mesh-flags');
          if (raw) {
            const flags = JSON.parse(raw);
            if (flags?.enabled !== true) {
              flags.enabled = true;
              localStorage.setItem('swarm-mesh-flags', JSON.stringify(flags));
            }
          }
        }
      } catch { /* ignore */ }
      // Content lookup responder — allows share-link guests to find hosts on this origin.
      await import('@/lib/p2p/contentLookup').then((m) => m.startContentLookupResponder()).catch(() => {});
    },
  });

  registerLoadingPoint({
    id: 'mesh',
    label: 'Mesh / P2P sync',
    // Peer discovery: without it a direct Brain visitor only reaches saved
    // contacts, and the Brain's frame rate kept it paused.
    essential: true,
    minQScore: 0.20,
    pauseBelowQScore: 0.20,
    start: async () => {
      await import('@/lib/p2p/roomDiscovery.standalone').then((m) => m.getRoomDiscovery().start()).catch(() => {});
      // The Global Cell owns Gun relay sockets: start it early only while the
      // mesh is enabled. Enabling the mesh later starts it from the mesh's
      // online path, and disabling releases it again.
      const meshEnabled = await import('@/lib/p2p/swarmMesh.standalone')
        .then((m) => m.getSwarmMeshStandalone().getFlags().enabled === true)
        .catch(() => true);
      if (meshEnabled) {
        await import('@/lib/p2p/globalCell').then((m) => m.getGlobalCell().start()).catch(() => {});
      }
      // Newcomer discovery over PeerJS signaling, so it works when every Gun relay is down.
      await import('@/lib/p2p/lobbyBeacon').then((m) => m.getLobbyBeacon().start()).catch(() => {});
      await import('@/lib/p2p/entityVoiceIntegration').then((m) => m.initEntityVoiceListener()).catch(() => {});
    },
  });

  registerLoadingPoint({
    id: 'brain',
    label: 'Brain / Infinity',
    essential: false,
    minQScore: 0.25,
    pauseBelowQScore: 0.25,
    start: async () => {
      await import('@/lib/uqrc/healthBridge').then((m) => m.startHealthBridge()).catch(() => {});
      await import('@/lib/remix/lab.bus').then((m) => m.bootLabBusBridges()).catch(() => {});
      await import('@/lib/brain/tool.bus').then((m) => m.bootToolBusBridges()).catch(() => {});
    },
  });

  registerLoadingPoint({
    id: 'brain-game',
    label: 'Brain game functions',
    essential: false,
    minQScore: 0.30,
    pauseBelowQScore: 0.25,
    start: async () => {
      await import('@/lib/world/worldPlacementsStore').then((m) => m.hydrateWorldPlacements()).catch(() => {});
      await import('@/lib/world/p2pPlacementBridge').then((m) => m.bootPlacementGossipBridge()).catch(() => {});
      await import('@/lib/remix/projectAppsBridge').then((m) => m.bootProjectAppsBridge()).catch(() => {});
      await breathe('brain-game');
      await import('@/lib/brain/npc/bootNpcWorld').then((m) => m.bootNpcWorld('swarm-shared-village')).catch(() => {});
    },
  });

  registerLoadingPoint({
    id: 'blockchain',
    label: 'Blockchain',
    essential: false,
    minQScore: 0.30,
    pauseBelowQScore: 0.25,
    start: async () => {
      await import('@/lib/blockchain').then((m) => m.initializeBlockchainIntegration()).catch(() => {});
      await import('@/lib/blockchain/coin.bus').then((m) => m.bootCoinBusBridges()).catch(() => {});
      await import('@/lib/blockchain/labourLedger').then((m) => m.bootLabourLedger()).catch(() => {});
      await import('@/lib/remix/labProjectBridge').then((m) => m.hydrateProjectMints()).catch(() => {});
      await import('@/lib/remix/brainSubmissionsStore').then((m) => m.hydrateBrainSubmissions()).catch(() => {});
      await import('@/lib/remix/harvestedInventory').then((m) => m.hydrateHarvestedInventory()).catch(() => {});
      await import('@/lib/remix/coinCraftingStore').then((m) => m.hydrateCoinCrafting()).catch(() => {});
    },
  });

  registerLoadingPoint({
    id: 'torrents',
    label: 'Torrents',
    essential: false,
    minQScore: 0.35,
    pauseBelowQScore: 0.30,
    start: async () => {
      // Fire-and-forget manifest backfill — deferred, non-blocking.
      setTimeout(() => {
        import('@/lib/fileEncryption').then((m) => void m.backfillManifestRawKeys()).catch(() => {});
      }, 3000);
    },
  });

  registerLoadingPoint({
    id: 'mining',
    label: 'Mining',
    essential: false,
    minQScore: 0.40,
    pauseBelowQScore: 0.30,
    start: async () => {
      // AutoMiningService is already mounted in App.tsx; nothing to boot here.
      // Kept as a chain point so guardrails can gate future eager mining work.
    },
  });
}
