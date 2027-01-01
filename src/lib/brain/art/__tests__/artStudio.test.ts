import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setShyMode } from '@/lib/p2p/shyMode';
import { saveHubPrefs } from '@/lib/virtualHub/avatars';
import { _resetHarvestedForTest, getHarvested, recordHarvestMany } from '@/lib/remix/harvestedInventory';
import { readPeerMint } from '@/lib/remix/creationSync';
import { onLabRecipe } from '@/lib/remix/lab.bus';
import { _resetMintedPrefabsForTest, listMintedPrefabs, mintPrefab } from '@/lib/remix/mintedPrefabsStore';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import { TOO_CLOSE, likeness } from '../artRemix';
import { summarizePicture } from '@/lib/remix/pictureSummary';
import type { LabPicture } from '@/lib/world/labPicture';
import {
  IDLE_MS, INFINITY_MINT, MADE_BY, SELF_TURN, discardWaiting, earlierPictures, forgetArt, getArtState, keepWaiting,
  forgetPrompt, learnEarlierPictures, learnFinishedDrawing, learnFinishedPicture, paintNext, paintWhenIdle, setArtOn,
  setLearnAll, subscribeArt, teachPrompt, whyQuiet,
} from '../artStudio';

const PIC: LabPicture = {
  w: 1000, h: 800, bg: '#f3ead6',
  strokes: [{ c: '#38bdf8', s: 12, p: [50, 100, 900, 120] }, { c: '#eab308', s: 12, p: [400, 50, 420, 700] }],
};
const signIn = (id: string, extra = {}) => {
  localStorage.setItem('me', JSON.stringify({ id, username: id, ...extra }));
  window.dispatchEvent(new Event('user-login'));
};
const nothing = () => expect(getArtState()).toMatchObject({ turn: 0, log: [], waiting: null, memory: { humans: 0 } });

beforeEach(() => {
  localStorage.clear();
  _resetMintedPrefabsForTest();
  signIn('ann');
});

describe('when Infinity may paint and learn', () => {
  it('is off until the member turns it on', () => {
    expect(whyQuiet()).toBe('off');
    expect(paintNext()).toBeNull();
    expect(learnFinishedPicture('mint:a', 'ann', PIC)).toBe(false);
    nothing();
    setArtOn(true);
    expect(whyQuiet()).toBeNull();
    expect(learnFinishedPicture('mint:a', 'ann', PIC)).toBe(true);
    expect(getArtState().memory.humans).toBe(1);
  });

  it('does nothing and counts nothing for a shy node, a muted Infinity or a guest', () => {
    signIn('mia');
    setArtOn(true);
    setShyMode(true);
    expect([whyQuiet(), paintNext(), paintWhenIdle(), learnFinishedPicture('mint:a', 'mia', PIC)]).toEqual(['shy', null, null, false]);
    setShyMode(false);
    saveHubPrefs({ infinityChatMode: 'off' });
    expect([whyQuiet(), paintNext(), paintWhenIdle(), learnFinishedPicture('mint:a', 'mia', PIC)]).toEqual(['muted', null, null, false]);
    nothing();
    signIn('guest', { _guest: true });
    setArtOn(true);
    expect([whyQuiet(), paintNext()]).toEqual(['guest', null]);
  });

  it('keeps accounts on one device apart', () => {
    setArtOn(true);
    learnFinishedPicture('mint:a', 'ann', PIC);
    signIn('ben');
    expect(getArtState().on).toBe(false);
    nothing();
  });
});

describe('what it learns from', () => {
  it('learns a picture once, never its own, and keeps no picture', () => {
    setArtOn(true);
    expect(learnFinishedPicture('mint:a', 'ann', PIC)).toBe(true);
    expect(learnFinishedPicture('mint:a', 'ann', PIC)).toBe(false);
    expect(learnFinishedPicture(`${INFINITY_MINT}1_ann_x`, 'ann', PIC)).toBe(false);
    expect(learnFinishedPicture('mint:b', 'ann', { ...PIC, strokes: [] })).toBe(false);
    expect(getArtState().turn).toBe(0);
    expect(JSON.stringify(localStorage)).not.toContain('strokes');
  });

  it('finds earlier pictures of this member only, and learns them when asked', async () => {
    setArtOn(true);
    const prefab = (id: string) => ({ ...deriveLike, id, picture: PIC });
    await mintPrefab({ prefab: prefab('mint:mine'), actorId: 'ann' });
    await mintPrefab({ prefab: prefab('mint:project'), actorId: 'ann', projectId: 'p1' });
    await mintPrefab({ prefab: prefab('mint:theirs'), actorId: 'ben' });
    expect(earlierPictures().map((r) => r.id)).toEqual(['mint:mine']);
    expect(learnEarlierPictures()).toBe(1);
    expect(earlierPictures()).toEqual([]);
  });

  it('learns nothing for somebody who signed in while the picture was being saved', () => {
    signIn('ben');
    setArtOn(true);
    expect(learnFinishedPicture('mint:a', 'ann', PIC)).toBe(false);
    nothing();
  });

  it('forgets everything when asked', () => {
    setArtOn(true);
    learnFinishedPicture('mint:a', 'ann', PIC);
    paintNext();
    forgetArt();
    nothing();
    expect(getArtState().on).toBe(true);
  });
});

describe('learning from anything they paint', () => {
  it('reads items, tools and rods only with its own switch on, and Infinity on', () => {
    setLearnAll(true);
    expect(learnFinishedDrawing('mint:a', 'ann', PIC)).toBe(false);
    setArtOn(true);
    setLearnAll(false);
    expect(learnFinishedDrawing('mint:a', 'ann', PIC)).toBe(false);
    setLearnAll(true);
    expect(learnFinishedDrawing('mint:a', 'ann', PIC)).toBe(true);
    expect(learnFinishedDrawing('mint:b', 'ben', PIC)).toBe(false);
    expect(getArtState().memory.humans).toBe(1);
    expect(JSON.stringify(localStorage)).not.toContain('strokes');
    forgetArt();
    expect(getArtState()).toMatchObject({ on: true, learnAll: true });
  });
});

describe('teach now', () => {
  it('paints what it was taught when asked for those words', () => {
    setArtOn(true);
    expect(teachPrompt('  ', PIC)).toBe(false);
    expect(teachPrompt('a Cross', PIC)).toBe(true);
    // Even again and again, though the pictures look alike.
    const painted = [paintNext('cross')!, paintNext('the red cross')!, paintNext('cross')!];
    for (const w of painted) expect(likeness(w.picture, PIC)).toBeLessThan(TOO_CLOSE);
    for (const w of painted) expect(summarizePicture(w.picture).lines).toBeLessThanOrEqual(8);
    expect(painted[0].picture).not.toEqual(painted[2].picture);
    expect(summarizePicture(paintNext('sea')!.picture).lines).toBeGreaterThan(8);
    forgetPrompt('CROSS');
    expect(getArtState().taught).toEqual([]);
    expect(summarizePicture(paintNext('cross')!.picture).lines).toBeGreaterThan(8);
  });

  it('learns the name a person gave a drawing, not one the Lab filled in', () => {
    setArtOn(true);
    learnFinishedPicture('mint:a', 'ann', PIC, ' Dragon ');
    learnFinishedPicture('mint:b', 'ann', PIC, 'Wood & Gems');
    learnFinishedPicture('mint:c', 'ann', PIC, '');
    learnFinishedDrawing('mint:d', 'ann', PIC, 'Sword');
    expect(getArtState().taught.map((t) => t.prompt)).toEqual(['Dragon']);
    setLearnAll(true);
    learnFinishedDrawing('mint:d', 'ann', PIC, 'Sword');
    expect(getArtState().taught.map((t) => t.prompt)).toEqual(['Dragon', 'Sword']);
    expect(getArtState().memory.humans).toBe(4);
  });

  it('learns nothing while quiet, and forgets with the rest', () => {
    expect(teachPrompt('cross', PIC)).toBe(false);
    setArtOn(true);
    teachPrompt('cross', PIC);
    forgetArt();
    expect(getArtState().taught).toEqual([]);
  });
});

describe('painting, and looking first', () => {
  it('makes nothing anybody else can see until it is kept', async () => {
    _resetPlayModeForTest({ online: true });
    _resetHarvestedForTest();
    recordHarvestMany([{ symbol: 'good:gold', count: 20 }]);
    const recipes = vi.fn();
    const stop = onLabRecipe(recipes);
    setArtOn(true);
    const told = vi.fn();
    const leave = subscribeArt(told);
    const waiting = paintNext('  gold   star ')!;
    expect(waiting.title).toBe('gold star');
    expect(told).toHaveBeenCalled();
    expect(listMintedPrefabs()).toEqual([]);

    const rec = (await keepWaiting())!;
    expect(rec.prefab.label).toBe(`gold star · ${MADE_BY}`);
    expect(rec.id.startsWith(INFINITY_MINT)).toBe(true);
    // Every release's own check takes it.
    expect(readPeerMint(rec)?.prefab.picture).toEqual(waiting.picture);
    expect(await keepWaiting()).toBeNull();
    expect(listMintedPrefabs()).toHaveLength(1);
    expect(getArtState().log.at(-1)).toMatchObject({ turn: 1, source: 'self', outcome: 'kept' });
    expect(getHarvested('good:gold')).toBe(20);
    expect(recipes).not.toHaveBeenCalled();
    stop(); leave();
  });

  it('notes what was thrown away or painted over', () => {
    setArtOn(true);
    paintNext();
    paintNext();
    discardWaiting();
    expect(getArtState().waiting).toBeNull();
    expect(getArtState().log.map((t) => t.outcome)).toEqual(['discarded', 'discarded']);
  });

  it('paints by itself only when nothing waits and the last one is a while ago', () => {
    setArtOn(true);
    expect(paintWhenIdle()).not.toBeNull();
    expect(paintWhenIdle(Date.now() + 2 * IDLE_MS)).toBeNull();
    discardWaiting();
    expect(paintWhenIdle()).toBeNull();
    expect(paintWhenIdle(Date.now() + 2 * IDLE_MS)).not.toBeNull();
  });
});

describe('one in 25', () => {
  it('still teaches when the next picture is painted while the 25th is being kept', async () => {
    setArtOn(true);
    for (let i = 0; i < SELF_TURN; i++) paintNext();
    const keeping = keepWaiting();
    expect(paintNext()?.turn).toBe(SELF_TURN + 1);
    await keeping;
    expect(getArtState().memory.self).toHaveLength(1);
    expect(getArtState().waiting?.turn).toBe(SELF_TURN + 1);
  });

  it.each([['turned off', () => setArtOn(false)], ['told to forget', forgetArt]])('teaches nothing when %s while the picture is being kept', async (_, change) => {
    setArtOn(true);
    for (let i = 0; i < SELF_TURN; i++) paintNext();
    const keeping = keepWaiting();
    change();
    expect(await keeping).not.toBeNull();
    expect(getArtState().memory.self).toEqual([]);
  });

  it('learns from itself only on a 25th picture, and only a kept one', async () => {
    setArtOn(true);
    for (let i = 1; i <= SELF_TURN * 2; i++) {
      expect(paintNext()).not.toBeNull();
      // The 50th is thrown away.
      if (i === SELF_TURN * 2) discardWaiting(); else await keepWaiting();
      expect(getArtState().memory.self).toHaveLength(i < SELF_TURN ? 0 : 1);
    }
    expect(getArtState().turn).toBe(SELF_TURN * 2);
    expect(getArtState().log.filter((t) => t.learned).map((t) => t.turn)).toEqual([SELF_TURN]);
  });
});

const deriveLike = {
  id: '', label: 'Mine', sectionId: 'consumables' as const, formula: 'H2O', constituents: [{ symbol: 'H', count: 2 }],
  density: 1, width: 1.2, depth: 0.05, height: 0.8, yawSnapStep: 1, color: '#38bdf8', mass: 1, basin: 0.2,
  waterResistance: 0.5, flammability: 0.1, shellTags: [0],
};
