import { describe, it, expect } from 'vitest';
import { PATHS, PATH_BADGES, badgeById, correctAnswer, nextBadge, shareableBadgeNames } from './path';
import { validBecomingRecord } from './store';

describe('Path of Beecoming', () => {
  it('offers four freely chosen paths, with no level gate or expiry', () => {
    expect(PATHS.map(p => p.id)).toEqual(['learning', 'community', 'creation', 'stewardship']);
    expect(new Set(PATH_BADGES.map(b => b.id)).size).toBe(PATH_BADGES.length);
    expect(new Set(PATH_BADGES.map(b => b.title)).size).toBe(16);
    expect(PATH_BADGES.filter(b => b.achievement).map(b => b.achievement)).toEqual(['achv-mesh-runner', 'achv-first-transmission', 'achv-project-architect', 'achv-project-steward']);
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
  it('includes only earned SWARM badge names when a member explicitly copies them', () => {
    expect(shareableBadgeNames(new Set(['first-steps', 'good-neighbour', 'ink-in-weave', 'returning-traveller']))).toEqual(['The First Keyhole', 'A Light Left Burning', 'Ink in the Weave', 'The Returning Thread']);
  });
});
