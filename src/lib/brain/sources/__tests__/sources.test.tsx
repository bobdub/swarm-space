import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InfinityBooks } from '@/components/brain/InfinityBooks';
import { NeuralStateEngine } from '@/lib/p2p/neuralStateEngine';
import { getSharedNeuralEngine } from '@/lib/p2p/sharedNeuralEngine';
import { rankExpressions } from '@/lib/brain/infinityPersonality';
import { LESSON_MAX_TENSION, SemanticLattice } from '@/lib/uqrc/semanticBasins';
import { APPROVED_SOURCES } from '../approvedSources';
import { makeLesson, tiesOf, type Lesson } from '../lesson';
import { setBookOn, teachApprovedSources } from '../teachSources';

// Written for this test; no author's text belongs here.
const SAMPLE = [
  'The heron watched the lagoon at dawn. A crab didn\'t mind the heron.',
  'Every evening a heron crossed the lagoon, slowly. The lantern stood alone.',
];
const lessonFiles = import.meta.glob<Lesson>('../lessons/*.json', { import: 'default', eager: true });
const lessonOf = (id: string) => lessonFiles[`../lessons/${id}.json`];

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('a lesson made from a book', () => {
  it('keeps only words met together more than once, in alphabetical order', () => {
    expect(makeLesson(SAMPLE)).toEqual({ v: 1, words: [['heron', 3], ['lagoon', 2]], pairs: [[0, 1, 2]] });
  });

  it('is the same whatever order the sentences come in, so it cannot tell the story', () => {
    expect(makeLesson([...SAMPLE].reverse())).toEqual(makeLesson(SAMPLE));
  });

  it('ignores an entry that is not one word', () => {
    expect(tiesOf({ v: 1, words: [['a whole sentence', 2], ['heron', 2]], pairs: [[0, 1, 2]] }).size).toBe(0);
  });
});

describe('teaching a book', () => {
  const taught = () => {
    const lattice = new SemanticLattice();
    lattice.teach('sample', tiesOf(makeLesson(SAMPLE)));
    return lattice;
  };

  it('helps Infinity find a line people taught it, and is gone when forgotten', () => {
    const lattice = taught();
    const lines = [{ text: 'The lagoon is calm tonight.', weight: 1, source: 'memory' as const }];
    const answer = () => rankExpressions(lines, { recentPosts: ['heron'], maxChars: 400, semantic: lattice }).map((line) => line.text);
    expect(answer()).toEqual(['The lagoon is calm tonight.']);
    lattice.forget('sample');
    expect(answer()).toEqual([]);
    expect(lattice.tension('heron', 'lagoon')).toBe(0);
  });

  it('leaves what people taught as it was, and is never saved', () => {
    const lattice = new SemanticLattice();
    for (let i = 0; i < 6; i++) lattice.ingest('The heron rests by the river.', 0.8);
    const before = JSON.stringify(lattice.serialize());
    const river = lattice.tension('heron', 'river');
    lattice.teach('sample', tiesOf(makeLesson(SAMPLE)));
    expect(JSON.stringify(lattice.serialize())).toBe(before);
    expect(lattice.tension('heron', 'river')).toBe(river);
    lattice.forget('sample');
    expect(JSON.stringify(lattice.serialize())).toBe(before);
  });

  it('never pulls harder than the limit', () => {
    const lattice = new SemanticLattice();
    lattice.teach('sample', tiesOf(makeLesson(Array(50).fill('Heron lagoon.'))));
    expect(lattice.tension('heron', 'lagoon')).toBe(LESSON_MAX_TENSION);
  });
});

describe('the approved list', () => {
  it('has an author, a link and a permission for every book, and a lesson for no other', () => {
    for (const { id, title, author, url, permission } of APPROVED_SOURCES) {
      expect([title, author, permission].every((text) => text.trim().length > 0), id).toBe(true);
      expect(url).toMatch(/^https:\/\//);
      expect(tiesOf(lessonOf(id)).size, id).toBeGreaterThan(0);
    }
    expect(Object.keys(lessonFiles).sort()).toEqual(APPROVED_SOURCES.map(({ id }) => `../lessons/${id}.json`).sort());
  });

  it('holds single words in alphabetical order, never a sentence', () => {
    for (const { words, pairs } of Object.values(lessonFiles)) {
      const list = words.map(([word]) => word);
      expect(list).toEqual([...list].sort());
      expect(list.every((word) => /^[\p{L}\p{N}_]+$/u.test(word))).toBe(true);
      expect(pairs.every(([a, b, times]) => a < b && times >= 2)).toBe(true);
    }
  });

  it('adds nothing to the words peers exchange or the sentences Infinity keeps', async () => {
    const engine = new NeuralStateEngine();
    const { languageLearner } = engine.getDualLearning();
    const vocab = JSON.stringify(engine.exportDigest().vocab);
    await teachApprovedSources(languageLearner.semantic);
    expect(languageLearner.semantic.taught).toEqual(APPROVED_SOURCES.map(({ id }) => id));
    expect(JSON.stringify(engine.exportDigest().vocab)).toBe(vocab);
    expect(languageLearner.getExpressions()).toEqual([]);
  });

  it('keeps a book forgotten on this device after a restart, until it is switched on again', async () => {
    const [{ id }] = APPROVED_SOURCES;
    const lattice = new SemanticLattice();
    await teachApprovedSources(lattice);
    await setBookOn(lattice, id, false);
    expect(lattice.taught).not.toContain(id);
    const restarted = new SemanticLattice();
    await teachApprovedSources(restarted);
    expect(restarted.taught).not.toContain(id);
    await setBookOn(restarted, id, true);
    expect(restarted.taught).toContain(id);
  });
});

describe("the books on Infinity's profile", () => {
  it('names the author, links to the text and forgets the book when switched off', async () => {
    const [{ id, title, author, url }] = APPROVED_SOURCES;
    const { semantic } = getSharedNeuralEngine().getDualLearning().languageLearner;
    await teachApprovedSources(semantic);
    render(<InfinityBooks />);
    expect(screen.getByRole('link', { name: title })).toHaveAttribute('href', url);
    expect(screen.getByText(new RegExp(`by ${author}`))).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: `Learn from ${title}` }));
    expect(semantic.taught).not.toContain(id);
    fireEvent.click(screen.getByRole('switch', { name: `Learn from ${title}` }));
    await waitFor(() => expect(semantic.taught).toContain(id));
  });
});
