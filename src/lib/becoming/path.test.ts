import { describe, it, expect } from 'vitest';
import { PATHS, PATH_BADGES, badgeById, correctAnswer, nextBadge, shareableBadgeNames } from './path';
import { validBecomingRecord } from './store';

describe('Path of Becoming', () => {
  it('offers four freely chosen paths, with no level gate or expiry', () => {
    expect(PATHS.map(p => p.id)).toEqual(['learning', 'community', 'confidence', 'willpower']);
    expect(new Set(PATH_BADGES.map(b => b.id)).size).toBe(PATH_BADGES.length);
    for (const path of PATHS) {
      expect(nextBadge(path.id, new Set())).toBeDefined();
      expect(nextBadge(path.id, new Set(PATH_BADGES.map(b => b.id)))).toBeUndefined();
      expect(path.welcome).toBeTruthy();
    }
  });
  it('checks learning with gentle retry and never allows unknown identifiers', () => {
    const first = badgeById('first-steps')!;
    expect(correctAnswer(first, 0)).toBe(false);
    expect(correctAnswer(first, 1)).toBe(true);
    expect(validBecomingRecord('first-steps', { id: 'first-steps' })).toBe(true);
    expect(validBecomingRecord('first-steps', { id: 'first-steps', medical: 'private' })).toBe(false);
    expect(validBecomingRecord('fake-badge', { id: 'fake-badge' })).toBe(false);
    expect(validBecomingRecord('helping-hand', { id: 'first-steps' })).toBe(false);
  });
  it('never includes confidence or willpower milestones in a shareable summary', () => {
    expect(shareableBadgeNames(new Set(['first-steps', 'good-neighbour', 'ask-for-support', 'returning-traveller']))).toEqual(['First Steps', 'Good Neighbour']);
  });
});
