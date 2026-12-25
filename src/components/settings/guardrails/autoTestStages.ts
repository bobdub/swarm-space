/**
 * What each Auto-test stage really does. Every stage uses the app's own code,
 * and none of them joins a room, posts, or changes a setting.
 */
import type { AutoTestStage } from '@/lib/guardrails/autoTest';
import { isPointFinished, runPoint } from '@/lib/guardrails/chainRunner';
import type { Post } from '@/types';

export type TestSceneKind = 'spinner' | 'world';

export interface TestScreen {
  /** Draw a scene; resolves once its first frames are up. */
  show: (kind: TestSceneKind, signal: AbortSignal) => Promise<void>;
  clear: () => void;
}

/** How long a drawn scene is watched. */
const WATCH_MS = 4000;
/** A page this quick came from memory, not from the network or the parser. */
const FROM_MEMORY_MS = 15;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function connectedPeers(): Promise<number> {
  const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
  return getSwarmMeshStandalone().getConnectedPeerIds().length;
}

const peerNote = (n: number) => (n === 0
  ? 'No peers were connected, so nothing came in from others.'
  : `${n} ${n === 1 ? 'peer was' : 'peers were'} connected.`);

export function buildAutoTestStages(screen: TestScreen): AutoTestStage[] {
  let releaseVillage: (() => void) | null = null;
  return [
    {
      id: 'spinner-mesh',
      title: '3D spinner and mesh connection',
      detail: 'Draws a small spinning globe while the mesh runs.',
      run: async (signal) => {
        const running = isPointFinished('mesh');
        await Promise.all([screen.show('spinner', signal), runPoint('mesh')]);
        await wait(WATCH_MS);
        return [running ? 'The mesh was already running.' : '', peerNote(await connectedPeers())].join(' ').trim();
      },
      end: screen.clear,
    },
    {
      id: 'light-pages',
      title: 'Light pages',
      detail: 'Loads the Meeting and Roleplay pages.',
      run: async () => {
        const t0 = performance.now();
        await import('@/pages/Meeting');
        await import('@/pages/Roleplay');
        return performance.now() - t0 < FROM_MEMORY_MS ? 'These pages were already loaded.' : undefined;
      },
    },
    {
      id: 'explore-sync',
      title: 'Explore and syncing',
      detail: 'Loads Explore and reads your saved posts and projects the way it does.',
      run: async () => {
        const [, store, projects, metrics, trending] = await Promise.all([
          import('@/pages/Explore'),
          import('@/lib/store'),
          import('@/lib/projects'),
          import('@/lib/postMetrics'),
          import('../../../../services/trending'),
        ]);
        const { getCurrentUser } = await import('@/lib/auth');
        const userId = getCurrentUser()?.id ?? null;
        const [posts] = await Promise.all([store.getAll<Post>('posts'), projects.getBrowsableProjects(userId)]);
        const visible = await projects.filterPostsByProjectMembership(posts, userId);
        trending.rankTrendingPosts({ posts: visible, metricsByPost: await metrics.getPostMetricsMap(visible.map((p) => p.id)) });
        return `Read ${posts.length} saved ${posts.length === 1 ? 'post' : 'posts'}. ${peerNote(await connectedPeers())}`;
      },
    },
    {
      id: 'brain-assets',
      title: 'Brain assets',
      detail: "Draws the Brain's ground, sea, sky, trees and plants at full size.",
      run: async (signal) => {
        await screen.show('world', signal);
        await wait(WATCH_MS);
        return 'Buildings, the bar and other players are not drawn in this test.';
      },
      end: screen.clear,
    },
    {
      id: 'brain-sync',
      title: 'Brain syncing',
      detail: 'Loads placed pieces and runs the villagers.',
      run: async (signal) => {
        const { retainNpcScene } = await import('@/lib/brain/npc/npcSceneGate');
        const placements = await import('@/lib/world/worldPlacementsStore');
        if (signal.aborted) return undefined;
        releaseVillage = retainNpcScene();
        await runPoint('brain-game');
        await placements.hydrateWorldPlacements();
        await wait(WATCH_MS);
        const placed = placements.listPlacements().length;
        return `${placed} placed ${placed === 1 ? 'piece' : 'pieces'}. ${peerNote(await connectedPeers())}`;
      },
      // Also runs the moment the test is stopped, so the villagers go back to sleep.
      end: () => { releaseVillage?.(); releaseVillage = null; },
    },
  ];
}
