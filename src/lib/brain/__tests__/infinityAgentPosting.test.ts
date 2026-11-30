import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@/types';
import { agentTick, resetInfinityAgentForTests } from '../agent/infinityAgent';

const state = vi.hoisted(() => ({
  posts: [] as Post[], shy: false, guest: false, peers: ['peer-b'],
  text: 'As lanterns glow softly, the ocean carries quiet dreams.',
  generate: vi.fn(), broadcast: vi.fn(), sign: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'member-a' }) }));
vi.mock('@/lib/preview/guestAccess', () => ({ isGuestUser: () => state.guest }));
vi.mock('@/lib/p2p/shyMode', () => ({ getShyMode: () => state.shy }));
vi.mock('@/lib/virtualHub/avatars', () => ({ loadHubPrefs: () => ({ infinityChatMode: 'off' }) }));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({ getRoomChatMessages: () => [], getLocalMeshPeerId: () => 'peer-a' }));
vi.mock('@/lib/chat/networkChatRoom', () => ({ BRAIN_ROOM_ID: 'brain' }));
vi.mock('@/lib/brain/infinityMemory', () => ({ readMemorySince: async () => [] }));
vi.mock('@/lib/store', () => ({
  getAll: async () => state.posts,
  put: async (_store: string, post: Post) => { state.posts.push(post); },
}));
vi.mock('@/lib/p2p/replication', () => ({ signPost: async (post: Post) => {
  state.sign(post);
  return { ...post, signature: 'test-signature' };
} }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({
  getPeerId: () => 'peer-a', getConnectedPeerIds: () => state.peers, broadcastNewPost: state.broadcast,
}) }));
vi.mock('@/lib/p2p/entityVoice', () => ({
  ENTITY_USER_ID: 'network-entity', ENTITY_DISPLAY_NAME: 'Imagination',
  getEntityVoice: () => ({ generateText: (...args: unknown[]) => { state.generate(...args); return state.text; } }),
}));
vi.mock('@/lib/p2p/sharedNeuralEngine', () => ({ getSharedNeuralEngine: () => ({
  getDualLearning: () => ({ coreMemories: { list: () => [] }, languageLearner: { getExpressions: () => [
    { text: 'The ocean carries quiet dreams.', source: 'memory', weight: 2 },
    { text: 'As lanterns glow softly, the village remembers stars.', source: 'memory', weight: 2 },
  ] } }),
}) }));

async function reachReflection() {
  const start = Date.UTC(2026, 10, 30);
  for (let minute = 0; minute <= 30; minute++) {
    const now = start + minute * 60_000;
    vi.setSystemTime(now);
    await agentTick(state.peers.length, now);
  }
}

describe('agent reflection publishing flow', () => {
  beforeEach(() => {
    vi.useFakeTimers(); localStorage.clear(); resetInfinityAgentForTests();
    state.posts = []; state.shy = false; state.guest = false; state.peers = ['peer-b'];
    state.text = 'As lanterns glow softly, the ocean carries quiet dreams.';
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());
  it('realizes through EntityVoice, signs, stores and announces one channel post without learning consent', async () => {
    await reachReflection();
    expect(state.generate).toHaveBeenCalledWith(expect.stringContaining('ocean'), expect.anything(), 'reflect');
    expect(state.sign).toHaveBeenCalledOnce();
    expect(state.posts).toHaveLength(1);
    expect(state.posts[0].author).toBe('network-entity');
    expect(state.posts[0].content).toBe(state.text);
    expect(state.posts[0].infinityLearn).toBeUndefined();
    expect(state.broadcast).toHaveBeenCalledWith(state.posts[0]);
    vi.setSystemTime(Date.now() + 20 * 60_000);
    await agentTick(1);
    expect(state.posts).toHaveLength(1);
  });
  it('does not publish empty realization', async () => {
    state.text = ''; await reachReflection();
    expect(state.posts).toHaveLength(0); expect(state.sign).not.toHaveBeenCalled();
  });
  it('does not publish as a shy node', async () => {
    state.shy = true; await reachReflection(); expect(state.generate).not.toHaveBeenCalled();
  });
  it('does not publish as a guest', async () => {
    state.guest = true; await reachReflection(); expect(state.generate).not.toHaveBeenCalled();
  });
  it('does not publish offline', async () => {
    state.peers = []; await reachReflection(); expect(state.generate).not.toHaveBeenCalled();
  });
});