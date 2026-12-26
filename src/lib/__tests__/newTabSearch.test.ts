import { beforeEach, expect, it, vi } from 'vitest';
import type { Post, Project } from '@/types';

const mocks = vi.hoisted(() => ({ posts: vi.fn(), projects: vi.fn(), tokens: vi.fn() }));
vi.mock('@/lib/feed', () => ({ fetchHomeFeed: mocks.posts }));
vi.mock('@/lib/projects', () => ({ getBrowsableProjects: mocks.projects }));
vi.mock('@/lib/blockchain/storage', () => ({ getAllProfileTokens: mocks.tokens }));
vi.mock('@/lib/blockchain/walledPost', () => ({ canViewWalledPost: (p: Post, id: string) => !p.walled || !!p.unlockedBy?.includes(id) }));

import { MAX_PER_GROUP, searchDevice } from '../newTabSearch';

const me = { id: 'me' };
const post = (id: string, content: string, more: Partial<Post> = {}) => ({ id, author: 'a', authorName: 'Alice', type: 'text', content, createdAt: '2026-01-01', ...more }) as Post;
const project = (id: string, name: string, description = '') => ({ id, name, description, members: [], feedIndex: [] }) as unknown as Project;
const token = { tokenId: 't', userId: 'a b', name: 'Rose coin', ticker: 'ROSE' };

beforeEach(() => {
  mocks.posts.mockReset().mockResolvedValue([]);
  mocks.projects.mockReset().mockResolvedValue([]);
  mocks.tokens.mockReset().mockResolvedValue([]);
});

it('finds projects, tokens and posts, with the best match first', async () => {
  mocks.projects.mockResolvedValue([project('p1', 'Garden', 'All about roses'), project('p2', 'Roses'), project('p3', 'Boats')]);
  mocks.tokens.mockResolvedValue([token]);
  mocks.posts.mockResolvedValue([post('x', 'My roses bloom'), post('y', 'Nothing here')]);
  const groups = await searchDevice('rose', me);
  expect(groups.map(({ heading, items }) => [heading, items.map(({ path }) => path)])).toEqual([
    ['Projects', ['/projects/p2', '/projects/p1']],
    ['Creator tokens', ['/u/a%20b?tab=market']],
    ['Posts', ['/posts/x']],
  ]);
  expect(mocks.projects).toHaveBeenCalledWith('me');
});

it('never finds or shows the words of a walled or sensitive post', async () => {
  mocks.posts.mockResolvedValue([
    post('w', 'secret roses', { walled: true, tags: ['roses'] }),
    post('n', 'secret roses', { nsfw: true }),
    post('u', 'secret roses', { walled: true, unlockedBy: ['me'] }),
  ]);
  expect((await searchDevice('roses', me))[0].items.map(({ id }) => id)).toEqual(['u']);
  const byAuthor = (await searchDevice('alice', me))[0].items;
  expect(byAuthor.map(({ text }) => text)).toEqual(['Walled post', 'Sensitive post', 'secret roses']);
});

it('keeps each group short, and shows the others when one cannot be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.tokens.mockRejectedValue(new Error('busy'));
  mocks.posts.mockResolvedValue(Array.from({ length: 9 }, (_, i) => post(`${i}`, 'roses')));
  const groups = await searchDevice('roses', me);
  expect(groups).toHaveLength(1);
  expect(groups[0].items).toHaveLength(MAX_PER_GROUP);
});
