import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@/types';

const state = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  cell: null as string | null,
  posts: new Map<string, unknown>(),
  publish: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => state.user }));
vi.mock('@/lib/p2p/userCell', () => ({ privateCellScope: () => state.cell }));
vi.mock('@/lib/store', () => ({ get: async (_store: string, id: string) => state.posts.get(id) }));
vi.mock('@/lib/mentions', () => ({ bindMentions: async () => [] }));
vi.mock('@/lib/brain/agent/learnConsent', () => ({ selfLearnStamp: () => ({}) }));
vi.mock('@/lib/content/publishPost', () => ({ postAuthorFields: async () => ({ author: 'me' }), publishPost: state.publish }));

import { answerDesk } from '../deskShares';

const mesh = { broadcastPost: vi.fn(), announceContent: vi.fn() };
const ask = { what: 'post', id: 'share-0001', text: ' A song https://youtu.be/x ', account: 'me' } as const;
const postId = 'post-desk-share-0001';

beforeEach(() => {
  state.user = { id: 'me', username: 'bobdub' };
  state.cell = null;
  state.posts.clear();
  state.publish.mockReset().mockImplementation(async (post: Post, { onStored }: { onStored: () => void }) => { state.posts.set(post.id, post); onStored(); });
});
afterEach(() => vi.restoreAllMocks());

describe('The Publishing Desk posting to Swarm Space', () => {
  it('posts the words as the member, once, however often it is asked', async () => {
    const both = await Promise.all([answerDesk(ask, mesh), answerDesk(ask, mesh)]);
    expect([...both, await answerDesk(ask, mesh)]).toEqual(Array(3).fill({ sent: true, postId }));
    expect(state.publish).toHaveBeenCalledTimes(1);
    expect(state.publish.mock.calls[0][0]).toMatchObject({ id: postId, author: 'me', content: 'A song https://youtu.be/x', projectId: null });
    expect(await answerDesk({ what: 'find', id: ask.id }, mesh)).toEqual({ postId });
  });

  it('posts nothing for another member, a guest, nobody or inside a private cell', async () => {
    const tried = [];
    state.cell = 'u/abc';
    tried.push(await answerDesk(ask, mesh));
    state.cell = null;
    for (const user of [{ id: 'other', username: 'x' }, { id: 'me', username: 'g', _guest: true }, null]) {
      state.user = user;
      tried.push(await answerDesk(ask, mesh));
    }
    expect(tried.map((answer) => Object.keys(answer!))).toEqual(Array(4).fill(['later']));
    expect(await answerDesk({ what: 'who' }, mesh)).toBeNull();
    expect(state.publish).not.toHaveBeenCalled();
  });

  it('is sent once the post is stored, and tried again only when it was not', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.publish.mockRejectedValueOnce(new Error('storage'));
    expect(await answerDesk(ask, mesh)).toHaveProperty('later');
    state.publish.mockImplementationOnce(async (_post: Post, { onStored }: { onStored: () => void }) => { onStored(); throw new Error('credits'); });
    expect(await answerDesk(ask, mesh)).toEqual({ sent: true, postId });
  });
});
