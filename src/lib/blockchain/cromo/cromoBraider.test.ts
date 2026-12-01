import { describe, it, expect } from 'vitest';
import { evaluateCromoHealth, weaveStrandBraid, validateCrossover, type CromoStrand } from './cromoBraider.standalone';

const anchor = (k: string, locked: boolean) => ({ publicKey: k, isLockedAuthority: locked, lastActiveBlockHeight: 1 });
const strand = (id: string, anchors = [anchor(id, true)], blockCount = 10, spends: CromoStrand['spends'] = []): CromoStrand =>
  ({ strandId: id, headHash: `h-${id}`, blockCount, anchors, spends });

describe('cromo health tiers', () => {
  it('0 locked wallets is unhealthy', () => expect(evaluateCromoHealth([anchor('a', false)]).status).toBe('unhealthy'));
  it('1 locked wallet is mutated', () => expect(evaluateCromoHealth([anchor('a', true), anchor('b', false)]).status).toBe('mutated'));
  it('2+ locked wallets is healthy', () => expect(evaluateCromoHealth([anchor('a', true), anchor('b', true)]).status).toBe('healthy'));
  it('same wallet on both strands counts once', () => expect(evaluateCromoHealth([anchor('a', true), anchor('a', true)]).status).toBe('mutated'));
});

describe('weaving', () => {
  it('is order independent and finalizes when healthy', async () => {
    const x = await weaveStrandBraid(strand('A'), strand('B'), 1);
    const y = await weaveStrandBraid(strand('B'), strand('A'), 1);
    expect(x.cromoId).toBe(y.cromoId);
    expect(validateCrossover(x)).toEqual({ valid: true, mode: 'final' });
  });
  it('unhealthy braid refuses crossover; mutated stays speculative', async () => {
    const u = await weaveStrandBraid(strand('A', [anchor('A', false)]), strand('B', [anchor('B', false)]));
    expect(validateCrossover(u).valid).toBe(false);
    const m = await weaveStrandBraid(strand('A'), strand('B', [anchor('B', false)]));
    expect(validateCrossover(m)).toMatchObject({ valid: true, mode: 'speculative' });
  });
  it('earliest spend wins, later duplicate is quarantined', async () => {
    const c = await weaveStrandBraid(
      strand('A', undefined, 10, [{ coinId: 'c1', timestamp: 5, signature: 's1' }]),
      strand('B', undefined, 10, [{ coinId: 'c1', timestamp: 3, signature: 's2' }]),
    );
    expect(c.quarantined).toEqual([{ coinId: 'c1', timestamp: 5, signature: 's1', strandId: 'A' }]);
  });
});
