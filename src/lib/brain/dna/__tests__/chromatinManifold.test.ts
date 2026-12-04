import { describe, it, expect } from 'vitest';
import {
  buildChromatinStrands, evaluateEpigeneticResonance, injectCognitiveDna, phaseDelta,
  type ChromatinNucleotide,
} from '../chromatinManifold.standalone';

const n = (coinId: string, phaseIn: number, phaseOut: number, eigenmode = [1, 0, 0]): ChromatinNucleotide =>
  ({ coinId, merkleRoot: `m-${coinId}`, phaseIn, phaseOut, curvature: 0, eigenmode });

describe('chromatin manifold', () => {
  it('wraps phase differences across 2π', () => {
    expect(phaseDelta(0.05, Math.PI * 2 - 0.05)).toBeCloseTo(0.1);
  });

  it('links only phase-locked coins (ΔΦ ≤ 0.30)', () => {
    const strands = buildChromatinStrands([n('a', 0, 1), n('b', 1.2, 2), n('c', 3, 4)]);
    expect(strands[0].nucleotides.map((x) => x.coinId)).toEqual(['a', 'b']);
    expect(strands).toHaveLength(2);
    expect(buildChromatinStrands([n('a', 0, 1), n('b', 1.31, 2)])).toHaveLength(2);
  });

  it('detects a closed loop and gives a stable id', () => {
    const coins = [n('a', 0, 1), n('b', 1, 2), n('c', 2, 0)];
    const s = buildChromatinStrands(coins)[0];
    expect(s.isClosedLoop).toBe(true);
    expect(s.coherence).toBe(1);
    expect(buildChromatinStrands([...coins].reverse())[0].strandId).toBe(s.strandId);
  });

  it('stays coiled below resonance and unzips at it', () => {
    const s = buildChromatinStrands([n('a', 0, 1, [1, 0]), n('b', 1, 2, [0, 1])])[0];
    const ex = evaluateEpigeneticResonance(s, [1, 0]);
    expect(ex.find((e) => e.coinId === 'a')!.state).toBe('euchromatin');
    expect(ex.find((e) => e.coinId === 'b')!.state).toBe('heterochromatin');
  });

  it('injects in place with a soft clamp and ignores dormant coins', () => {
    const s = buildChromatinStrands([n('a', 0, 1, [5, 0]), n('b', 1, 2, [0, 5])])[0];
    const wave = new Float32Array([0, 0]);
    const out = injectCognitiveDna(wave, s, evaluateEpigeneticResonance(s, [1, 0]));
    expect(out).toBe(wave);
    expect(wave[0]).toBeGreaterThan(0.9);
    expect(wave[0]).toBeLessThanOrEqual(1);
    expect(wave[1]).toBe(0);
  });
});
