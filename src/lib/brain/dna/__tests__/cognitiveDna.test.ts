import { afterEach, describe, expect, it } from 'vitest';
import { CoreMemoryStore, type CoreMemory } from '../../coreMemories';
import { SEMANTIC_DIM, SemanticLattice } from '../../../uqrc/semanticBasins';
import { DualLearningFusion } from '../../../p2p/dualLearningFusion';
import { __resetSharedFieldEngineForTests } from '../../../uqrc/fieldEngine';
import { CognitiveDna } from '../cognitiveDna';
import { rankExpressions } from '../../infinityPersonality';

afterEach(() => __resetSharedFieldEngineForTests());

const reflection: CoreMemory = {
  paragraphs: ['Tides carry silver across the shore.', 'Tides carry salt along the shore.', 'Tides return silver to the shore.'],
  topics: ['tides'], continuity: 0.8, seal: 'reflection-a', sealedAt: 1, coinId: 'coin-a',
};
// Deterministic learned geometry, not random hash alignment.
function geometry(): SemanticLattice {
  const semantic = new SemanticLattice();
  semantic.restore({ v: 1, words: [
    ...['tides', 'carry', 'silver', 'across', 'shore', 'salt', 'along', 'return'].map(w => [w, 1, [1, 0, 0, 0, 0, 0, 0, 0]]),
    ['mountain', 1, [0, 1, 0, 0, 0, 0, 0, 0]],
  ], pairs: [], triads: [] });
  return semantic;
}

describe('Cognitive DNA learning bridge', () => {
  it('projects in place without adding vocabulary or co-occurrence evidence', () => {
    const semantic = geometry();
    const before = semantic.serialize();
    const buffer = new Float32Array(SEMANTIC_DIM);
    expect(semantic.projectInto('tides unknown-word', buffer)).toBe(buffer);
    expect(buffer[0]).toBe(1);
    semantic.projectInto('unknown', buffer);
    expect([...buffer]).toEqual(Array(SEMANTIC_DIM).fill(0));
    expect(semantic.serialize()).toEqual(before);
  });

  it('excludes pending reflections and refreshes when a coin attaches', () => {
    const store = new CoreMemoryStore();
    store.restore([{ ...reflection, coinId: undefined }]);
    const dna = new CognitiveDna();
    const semantic = geometry();
    expect(dna.index(store, semantic)).toHaveLength(0);
    store.attachCoin(reflection.seal, 'coin-a');
    const strands = dna.index(store, semantic);
    expect(strands[0].nucleotides[0].coinId).toBe('coin-a');
    expect(dna.index(store, semantic)).toBe(strands);
  });

  it('unzips resonant held coins, leaves orthogonal and unknown prompts dormant', () => {
    const store = new CoreMemoryStore();
    store.restore([reflection]);
    const dna = new CognitiveDna();
    const semantic = geometry();
    const active = dna.recall(store, semantic, 'tides');
    expect(active.touchstones.has(reflection.paragraphs[0])).toBe(true);
    expect(active.support('tides')).toBeCloseTo(0.15);
    expect(active.support('mountain')).toBe(0);
    expect(dna.recall(store, semantic, 'mountain').expressions).toEqual([]);
    expect(dna.recall(store, semantic, 'unknown').expressions).toEqual([]);
    expect(active.support('tides')).toBeCloseTo(0.15);
  });

  it('rebuilds the same strands after local restoration and invalidates changed geometry', () => {
    const store = new CoreMemoryStore();
    store.restore([reflection]);
    const semantic = geometry();
    const dna = new CognitiveDna();
    const strands = dna.index(store, semantic);
    const restored = new CoreMemoryStore();
    restored.restore(JSON.parse(JSON.stringify(store.serialize())));
    expect(new CognitiveDna().index(restored, semantic)).toEqual(strands);
    semantic.restore({ v: 1, words: [['tides', 1, [0, 1, 0, 0, 0, 0, 0, 0]]], pairs: [], triads: [] });
    expect(dna.index(store, semantic)).not.toBe(strands);
  });

  it('adopts newly held reflection coins without mutating their payloads', () => {
    const store = new CoreMemoryStore();
    const dna = new CognitiveDna();
    const semantic = geometry();
    dna.index(store, semantic);
    const coin = { coinId: 'coin-a', wrappedReflection: {
      paragraphs: [...reflection.paragraphs], topics: ['tides'], continuity: 0.8,
      seal: reflection.seal, engravedAt: '2026-12-06T00:00:00.000Z',
    } };
    const before = JSON.stringify(coin);
    store.adoptCoins([coin]);
    expect(dna.recall(store, semantic, 'tides').expressions).toHaveLength(3);
    expect(JSON.stringify(coin)).toBe(before);
  });

  it('recalls a held reflection through Dual without training on its own output', () => {
    const fusion = new DualLearningFusion(undefined, undefined, () => 0.99);
    fusion.languageLearner.semantic.restore(geometry().serialize());
    const context = { recentPosts: ['tides'], currentEnergy: 0.5, creativityActive: true, massScore: 0, intent: 'engage' as const };
    expect(fusion.generateText([], context)).toBe('');
    fusion.coreMemories.restore([reflection]);
    const before = { vocab: fusion.languageLearner.exportVocab(), expressions: fusion.languageLearner.getExpressions(), semantic: fusion.languageLearner.semantic.serialize() };
    const memories = fusion.coreMemories.serialize();
    expect(reflection.paragraphs).toContain(fusion.generateText([], context));
    expect({ vocab: fusion.languageLearner.exportVocab(), expressions: fusion.languageLearner.getExpressions(), semantic: fusion.languageLearner.semantic.serialize() }).toEqual(before);
    expect(fusion.coreMemories.serialize()).toEqual(memories);
    expect(fusion.generateText([], { ...context, recentPosts: ['unknown'] })).toBe('');
  });

  it('reinforces eligible expression scoring but never grants relevance or permits echo', () => {
    const store = new CoreMemoryStore();
    store.restore([reflection]);
    const semantic = geometry();
    const dna = new CognitiveDna().recall(store, semantic, 'tides');
    const options = ['Tides mountain mountain.', 'Tides silver silver.'].map(text => ({ text, weight: 1, source: 'memory' as const }));
    const ctx = { recentPosts: ['tides'], maxChars: 400, personality: { awareness: 0, empathy: 0, coherence: 0, intent: 0, phase: '' } };
    expect(rankExpressions(options, ctx)[0].text).toBe(options[0].text);
    expect(rankExpressions(options, { ...ctx, cognitiveSupport: dna.support })[0].text).toBe(options[1].text);
    expect(rankExpressions(options, { ...ctx, recentPosts: ['unknown'], cognitiveSupport: dna.support })).toEqual([]);
    expect(rankExpressions(options, { ...ctx, recentPosts: ['Tides silver'], cognitiveSupport: dna.support }).some(e => e.text === options[1].text)).toBe(false);
  });

  it('uses coin recall in the full generation path once Dual is ready', () => {
    const fusion = new DualLearningFusion(undefined, undefined, () => 0.99);
    for (let i = 0; i < 60; i++) fusion.ingestContentEvent({
      text: `Zircon crystals sparkle beneath distant caverns mineral${i}.`,
      reactions: 3, comments: 2, shares: 1, trustScore: 70, timestamp: i,
    });
    fusion.languageLearner.semantic.restore(geometry().serialize());
    fusion.coreMemories.adoptCoins([{ coinId: 'coin-a', wrappedReflection: {
      paragraphs: reflection.paragraphs, topics: reflection.topics, continuity: 0.8,
      seal: reflection.seal, engravedAt: '2026-12-06T00:00:00.000Z',
    } }]);
    expect(fusion.isGenerationReady()).toBe(true);
    const before = fusion.languageLearner.getExpressions();
    const out = fusion.generate({ recentPosts: ['tides'], currentEnergy: 0.5, creativityActive: true, massScore: 0, intent: 'engage' });
    expect(out?.intent).toBe('engage');
    expect(reflection.paragraphs).toContain(out?.text);
    expect(fusion.languageLearner.getExpressions()).toEqual(before);
  });
});