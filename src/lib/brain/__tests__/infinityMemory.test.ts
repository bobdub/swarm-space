import { describe, it, expect } from 'vitest';
import { selectEvictions, toNpcPiece, toPiece, isPrivatePost, MEMORY_MAX_TEXT, NPC_MAX_PIECES } from '../infinityMemory';

describe('infinityMemory', () => {
  it('keeps at most 2000 pieces, evicting oldest first', () => {
    const pieces = Array.from({ length: 2003 }, (_, i) => ({ id: `p${i}`, ts: i }));
    expect(selectEvictions(pieces)).toEqual(['p0', 'p1', 'p2']);
    expect(selectEvictions(pieces.slice(0, 2000))).toEqual([]);
  });

  it("tags a villager's line so that no reader feeds it to the learner", () => {
    expect(toNpcPiece({ id: 'a', npcId: 'npc-1', text: 'Hello, I am Aria.' })).toMatchObject({ id: 'npc:a', kind: 'npc', learned: false, consented: false });
  });

  it("counts villagers' lines apart, so they never push out what people wrote", () => {
    const people = Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}`, ts: i, kind: 'post' as const }));
    const npcs = Array.from({ length: NPC_MAX_PIECES + 2 }, (_, i) => ({ id: `n${i}`, ts: 5000 + i, kind: 'npc' as const }));
    expect(selectEvictions([...people, ...npcs])).toEqual(['n0', 'n1']);
  });

  it('clips text to 1000 characters', () => {
    const p = toPiece({ id: 'a', kind: 'post', text: 'x'.repeat(1500), consented: true });
    expect(p!.text.length).toBe(MEMORY_MAX_TEXT);
    expect(MEMORY_MAX_TEXT).toBe(1000);
  });

  it('skips walled and encrypted posts', () => {
    expect(isPrivatePost({ walled: true })).toBe(true);
    expect(isPrivatePost({ encrypted: true })).toBe(true);
    expect(isPrivatePost({ content: 'hi' })).toBe(false);
  });
});
