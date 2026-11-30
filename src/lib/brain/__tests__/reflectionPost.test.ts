import { describe, expect, it } from 'vitest';
import { isNewReflection, mayPostReflection, reflectionSeed } from '../agent/reflectionPost';

const base = { connectedMs: 30 * 60_000, shy: false, member: true, self: 'peer-a', peers: ['peer-b'], now: 3 * 60 * 60_000, lastPostAt: 0 };
const memory = [
  { text: 'The ocean carries quiet dreams.', source: 'memory' as const, weight: 2 },
  { text: 'As lanterns glow softly, the village remembers stars.', source: 'memory' as const, weight: 2 },
];
describe('autonomous reflection posts', () => {
  it('unlocks at thirty connected minutes, not before', () => {
    expect(mayPostReflection(base)).toBe(true);
    expect(mayPostReflection({ ...base, connectedMs: 30 * 60_000 - 1 })).toBe(false);
  });
  it('stays silent offline, shy, as a guest, or without the elected peer', () => {
    expect(mayPostReflection({ ...base, peers: [] })).toBe(false);
    expect(mayPostReflection({ ...base, shy: true })).toBe(false);
    expect(mayPostReflection({ ...base, member: false })).toBe(false);
    expect(mayPostReflection({ ...base, self: 'peer-c' })).toBe(false);
    expect(mayPostReflection({ ...base, self: null })).toBe(false);
  });
  it('keeps a two-hour cooldown across stored and synced posts', () => {
    expect(mayPostReflection({ ...base, lastPostAt: base.now - 2 * 60 * 60_000 + 1 })).toBe(false);
    expect(mayPostReflection({ ...base, lastPostAt: base.now - 2 * 60 * 60_000 })).toBe(true);
  });
  it('requires at least two local memory expressions, not only the shipped prior', () => {
    expect(reflectionSeed(memory)).toContain('ocean');
    expect(reflectionSeed(memory.slice(0, 1))).toBe('');
    expect(reflectionSeed(memory.map(m => ({ ...m, source: 'personality' })))).toBe('');
  });
  it('rejects silence, copied expressions and repeated posts', () => {
    expect(isNewReflection('', memory, [])).toBe(false);
    expect(isNewReflection(memory[0].text, memory, [])).toBe(false);
    expect(isNewReflection('A new reflection.', memory, ['a new reflection.'])).toBe(false);
    expect(isNewReflection('As lanterns glow softly, the ocean carries quiet dreams.', memory, [])).toBe(true);
  });
});