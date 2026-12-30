import { describe, expect, it } from 'vitest';
import { boardRows, bountyPosts, countBounties, stackBounties, STACK_OVER } from '../bountyBoard';
import type { CampaignView } from '../holdLedger';
import type { Bounty } from '../records';

const view = (id: string, ownerId: string, createdAt: number) => ({ campaign: { type: 'bounty', id, ownerId, createdAt } }) as CampaignView<Bounty>;
const ids = (stacks: ReturnType<typeof stackBounties>) => stacks.map((s) => [s.front.campaign.id, ...s.more.map((v) => v.campaign.id)]);

describe('bounty board', () => {
  it('lists the newest first and folds a busy poster into one stack', () => {
    const busy = Array.from({ length: STACK_OVER + 1 }, (_, i) => view(`b${i}`, 'ben', 10 + i));
    const stacks = stackBounties([view('a1', 'ann', 5), ...busy, view('a2', 'ann', 50)]);
    expect(ids(stacks)).toEqual([['a2'], ['b3', 'b2', 'b1', 'b0'], ['a1']]);
    expect(countBounties(stacks)).toBe(6);
  });

  it('fills the spare rows of a painted board from the stacks', () => {
    const stacks = stackBounties([...Array.from({ length: 5 }, (_, i) => view(`b${i}`, 'ben', 10 + i)), view('a', 'ann', 1)]);
    const rows = (n: number) => boardRows(stacks, n).map((r) => [r.view.campaign.id, r.more]);
    expect(rows(1)).toEqual([['b4', 4]]);
    expect(rows(4)).toEqual([['b4', 0], ['b3', 0], ['b2', 2], ['a', 0]]);
    expect(rows(9)).toHaveLength(6);
  });

  it('gives a poster with a few a row for each', () => {
    const few = Array.from({ length: STACK_OVER }, (_, i) => view(`b${i}`, 'ben', i));
    expect(ids(stackBounties(few))).toEqual([['b2'], ['b1'], ['b0']]);
  });

  it('leaves out members this person blocked', () => {
    expect(ids(stackBounties([view('a', 'ann', 1), view('b', 'ben', 2)], new Set(['ben'])))).toEqual([['a']]);
  });

  it("finds a bounty's post only among its own creator's", () => {
    const { campaign } = view('a', 'ann', 1);
    const posts = [
      { id: 'fake', author: 'ben', tags: ['bounty:v1:a'] },
      { id: 'real', author: 'ann', tags: ['bounty:v1:a'] },
      { id: 'other', author: 'ann', tags: ['bounty:v1:z'] },
    ];
    expect([...bountyPosts(posts, [campaign])]).toEqual([['a', 'real']]);
  });
});
