/** The species wiki's names: what is kept, who wins, and what goes over the mesh. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetPlayModeForTest, setMeshOnline } from '@/lib/world/playMode';
import {
  MAX_DISCOVERIES, MAX_SPECIES_NAME, NAMING_SINCE_MS, UNKNOWN_SPECIES, _resetSpeciesNamesForTest, cleanSpeciesName, getSpeciesName,
  isDiscovered, listDiscoveries, mergeSpeciesName, recordDiscovery, speciesLabel,
} from '@/lib/world/speciesNamesStore';
import {
  LOOKUP_WAIT_MS, _resetSpeciesLookupsForTest, acceptSpeciesNameMessage, attachSpeciesNameGossip, lookupState, nameSpecies,
  requestSpeciesName, type SpeciesNameMessage,
} from '@/lib/world/speciesNameLookup';

const NOW = NAMING_SINCE_MS + 10 * 86_400_000;
const LOOK = { swatch: '#a0b0c0', rooted: false, elements: [0.2, 0.2, 0.1, 0.3, 0.1, 0.1] };
const rec = (namedAt: number, name = 'Glim', namedBy = 'ann', speciesId = 7) => ({ speciesId, name, namedBy, namedAt });
const sent: SpeciesNameMessage[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  sent.length = 0;
  _resetSpeciesNamesForTest();
  _resetSpeciesLookupsForTest();
  _resetPlayModeForTest({ online: true });
  attachSpeciesNameGossip((m) => sent.push(m));
});
afterEach(() => { vi.useRealTimers(); });

describe('discoveries', () => {
  it('are entered once, newest first, and survive a reload', () => {
    expect(recordDiscovery(7, LOOK, NOW)).toBe(true);
    expect(recordDiscovery(7, { ...LOOK, swatch: '#000000' }, NOW + 5)).toBe(false);
    recordDiscovery(0xffffffff, LOOK, NOW + 9);
    _resetSpeciesNamesForTest(false);
    expect(listDiscoveries().map((d) => d.speciesId)).toEqual([0xffffffff, 7]);
    expect(listDiscoveries()[1]).toEqual({ speciesId: 7, ...LOOK, discoveredAt: NOW });
  });

  it('make room by dropping the oldest unnamed one', () => {
    for (let id = 1; id <= MAX_DISCOVERIES; id++) recordDiscovery(id, LOOK, NOW);
    mergeSpeciesName(rec(NOW, 'Kept', 'me', 1), NOW);
    recordDiscovery(5000, LOOK, NOW);
    expect(isDiscovered(1)).toBe(true);
    expect(isDiscovered(2)).toBe(false);
    expect(isDiscovered(5000)).toBe(true);
  });
});

describe('names', () => {
  it('the earliest wins in either order, with fixed ties', () => {
    const a = rec(NOW - 50, 'Early', 'zed'), b = rec(NOW, 'Late', 'ann'), tie = rec(NOW - 50, 'Tie', 'bob');
    for (const order of [[a, b, tie], [tie, b, a], [b, a, tie]]) {
      _resetSpeciesNamesForTest();
      for (const r of order) mergeSpeciesName(r, NOW);
      expect(speciesLabel(7)).toBe('Tie');
    }
  });

  it('refuses times that cannot be true and malformed records', () => {
    for (const bad of [rec(0), rec(NAMING_SINCE_MS - 1), rec(NOW + 6 * 60_000), rec(NaN), rec(NOW, '  '), rec(NOW, 'x', ''),
      rec(NOW, 'x', 'ann', -1), rec(NOW, 'x', 'ann', 1.5), null, 'x', { ...rec(NOW), name: 4 }]) {
      expect(mergeSpeciesName(bad, NOW)).toBe(false);
    }
    expect(speciesLabel(7)).toBe(UNKNOWN_SPECIES);
  });

  it('are one short visible line', () => {
    expect(cleanSpeciesName('  Glim \n  foot\u202e\u200b ')).toBe('Glim foot');
    expect([...cleanSpeciesName('🦎'.repeat(60))!]).toHaveLength(MAX_SPECIES_NAME);
    expect(cleanSpeciesName('\u200b')).toBeNull();
  });
});

describe('asking and naming', () => {
  it('asks once with the species id alone, and opens naming when nobody answers', () => {
    recordDiscovery(7, LOOK, NOW);
    requestSpeciesName(7);
    requestSpeciesName(7);
    expect(sent).toEqual([{ type: 'species-name-query', speciesId: 7 }]);
    expect(nameSpecies(7, 'Mine', 'me')).toMatch(/Still asking/);
    vi.advanceTimersByTime(LOOKUP_WAIT_MS);
    expect(lookupState(7)).toBe('open');
    expect(nameSpecies(7, ' Mine ', 'me')).toBeNull();
    expect(sent[1]).toEqual({ type: 'species-name-record', speciesId: 7, name: 'Mine', namedBy: 'me', namedAt: NOW + LOOKUP_WAIT_MS });
    expect(nameSpecies(7, 'Other', 'me')).toMatch(/already named Mine/);
  });

  it('takes the earliest of two answers, also when it comes late', () => {
    recordDiscovery(7, LOOK, NOW);
    requestSpeciesName(7);
    acceptSpeciesNameMessage({ type: 'species-name-record', ...rec(NOW - 10, 'Later') }, () => {});
    acceptSpeciesNameMessage({ type: 'species-name-record', ...rec(NOW - 20, 'Sooner') }, () => {});
    expect(speciesLabel(7)).toBe('Sooner');
    vi.advanceTimersByTime(LOOKUP_WAIT_MS);
    expect(lookupState(7)).toBe('unasked');
  });

  it('answers a query only with a name it holds', () => {
    const reply = vi.fn();
    acceptSpeciesNameMessage({ type: 'species-name-query', speciesId: 7 }, reply);
    recordDiscovery(7, LOOK, NOW);
    acceptSpeciesNameMessage({ type: 'species-name-query', speciesId: 7 }, reply);
    expect(reply).not.toHaveBeenCalled();
    mergeSpeciesName(rec(NOW), NOW);
    acceptSpeciesNameMessage({ type: 'species-name-query', speciesId: 7 }, reply);
    expect(reply).toHaveBeenCalledWith({ type: 'species-name-record', ...rec(NOW) });
    expect(sent).toEqual([]);
  });

  it('two names given apart settle on the earlier one, whichever side asks', () => {
    const reply = vi.fn();
    mergeSpeciesName(rec(NOW, 'Ours'), NOW);
    requestSpeciesName(7);
    requestSpeciesName(7);
    expect(sent).toEqual([{ type: 'species-name-query', speciesId: 7 }]);
    // The peer's is later: it hears ours. The same record again needs no answer.
    acceptSpeciesNameMessage({ type: 'species-name-record', ...rec(NOW + 5, 'Theirs') }, reply);
    expect(reply).toHaveBeenCalledWith({ type: 'species-name-record', ...rec(NOW, 'Ours') });
    acceptSpeciesNameMessage({ type: 'species-name-record', ...rec(NOW, 'Ours') }, reply);
    // The peer's is earlier: ours gives way, and nothing is sent back.
    acceptSpeciesNameMessage({ type: 'species-name-record', ...rec(NOW - 5, 'First') }, reply);
    expect(speciesLabel(7)).toBe('First');
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('offline: asks nothing, names nothing, and starts over once connected again', () => {
    recordDiscovery(7, LOOK, NOW);
    requestSpeciesName(7);
    vi.advanceTimersByTime(LOOKUP_WAIT_MS);
    setMeshOnline(false);
    requestSpeciesName(7);
    expect(sent).toHaveLength(1);
    expect(nameSpecies(7, 'Mine', 'me')).toMatch(/Connect with other players/);
    setMeshOnline(true);
    expect(nameSpecies(7, 'Mine', 'me')).toMatch(/Still asking/);
    requestSpeciesName(7);
    expect(sent).toHaveLength(2);
    expect(getSpeciesName(7)).toBeUndefined();
  });

  it('asks about a few species at a time, and in the end about all', () => {
    for (let id = 1; id <= 20; id++) requestSpeciesName(id);
    expect(sent).toHaveLength(8);
    vi.advanceTimersByTime(3 * LOOKUP_WAIT_MS);
    expect(sent).toHaveLength(20);
  });
});
