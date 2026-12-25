import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetBuilderRenderModeForTest as reload, getBuilderRenderMode, isLightBuilderMode, setBuilderRenderMode, skipsHeavyMedia,
} from '../builderRenderModeStore';
import { presencePeriodMs } from '../presenceCadence';

const KEY = 'brain:builder-render-mode:v1';

describe('performance pick', () => {
  beforeEach(() => { localStorage.clear(); reload(); });

  it('starts a device that never chose on Light', () => {
    expect(getBuilderRenderMode()).toBe('light');
  });

  it.each([['stacked', 'game'], ['game', 'game'], ['base', 'base'], ['light', 'light'], ['junk', 'light']])('reads a saved %s as %s', (saved, mode) => {
    localStorage.setItem(KEY, saved);
    reload();
    expect(getBuilderRenderMode()).toBe(mode);
  });

  it('keeps the pick across reloads and says what each one leaves out', () => {
    setBuilderRenderMode('base');
    reload();
    expect([getBuilderRenderMode(), skipsHeavyMedia(), isLightBuilderMode()]).toEqual(['base', true, false]);
    setBuilderRenderMode('game');
    expect([skipsHeavyMedia(), isLightBuilderMode()]).toEqual([false, false]);
  });
});

describe('presence cadence', () => {
  const at = { busy: false, steering: false, hasBoat: false, relaxed: false };
  it('is unchanged outside Light', () => {
    expect(presencePeriodMs(at)).toBe(1500);
    expect(presencePeriodMs({ ...at, hasBoat: true })).toBe(1000);
    expect(presencePeriodMs({ ...at, hasBoat: true, busy: true })).toBe(333);
  });
  it('doubles in Light, but never while rowing or steering', () => {
    expect(presencePeriodMs({ ...at, relaxed: true })).toBe(3000);
    expect(presencePeriodMs({ ...at, hasBoat: true, busy: true, relaxed: true })).toBe(666);
    expect(presencePeriodMs({ hasBoat: true, busy: true, steering: true, relaxed: true })).toBe(333);
  });
});
