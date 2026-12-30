import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BountyStack } from '@/lib/tokenHolds/bountyBoard';

const m = vi.hoisted(() => ({ stacks: [] as unknown[], posts: new Map<string, string>() }));
vi.mock('@/lib/tokenHolds/useBountyBoard', () => ({ useBountyBoard: () => m.stacks, useBountyPosts: () => m.posts }));
vi.mock('@/lib/tokenHolds/useHolds', () => ({ useMemberName: () => 'Ann' }));
import { BountyBoard } from '../BountyBoard';

const view = (id: string) => ({
  campaign: { id, ownerId: 'ann', name: `Job ${id}`, reward: 5, ticker: 'TOK', slots: 2 }, paid: new Set(['x']),
}) as unknown as BountyStack['front'];
const board = (first?: number) => render(<MemoryRouter><BountyBoard first={first} /></MemoryRouter>);
const links = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'));

beforeEach(() => { m.stacks = []; m.posts = new Map(); });

describe('BountyBoard', () => {
  it('says when there is nothing', () => {
    board();
    expect(screen.getByText(/No open bounties/)).toBeTruthy();
  });

  it("goes to the post, or to the creator's bounties when the post isn't here", () => {
    m.stacks = [{ front: view('1'), more: [] }, { front: view('2'), more: [] }];
    m.posts = new Map([['1', 'post-1']]);
    board();
    expect(links()).toEqual(['/posts/post-1', '/u/ann?tab=market&bounties=open']);
    expect(screen.getAllByText('Ann · 1 of 2 places left')).toHaveLength(2);
  });

  it('opens a stack, and shows the rest of a short list on request', () => {
    m.stacks = [{ front: view('1'), more: [view('2'), view('3')] }, { front: view('4'), more: [] }];
    board(1);
    expect(links()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '2 more from Ann' }));
    expect(links()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
    expect(links()).toHaveLength(4);
  });
});
