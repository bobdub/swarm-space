import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuardrailsLevel } from '../bus';

let level: GuardrailsLevel = 'healthy';
vi.mock('../browserHealth', () => ({ getBrowserLevel: () => level, startBrowserHealth: () => {} }));

import { registerCallActivityProbe, registerSyncSaver, shouldYieldReplication, shouldYieldTorrents, type SyncSaver } from '@/lib/p2p/callActivity';
import { LOADING_CHAIN_STORAGE_KEY } from '../config';
import { GOVERNOR_HOLD_MS, startGovernor } from '../governor';

describe('The governor', () => {
  let pick: SyncSaver = 'calls';
  let hidden = false;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    level = 'healthy';
    pick = 'calls';
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    localStorage.removeItem(LOADING_CHAIN_STORAGE_KEY);
    registerSyncSaver(() => pick);
    stop = startGovernor();
  });
  afterEach(() => {
    stop();
    registerSyncSaver(null);
    registerCallActivityProbe(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('lets work for others run while the device is well, and when it is only a little busy', () => {
    expect(shouldYieldReplication()).toBe(false);
    level = 'warn';
    expect(shouldYieldReplication()).toBe(false);
  });

  it('steps work for others back while the device struggles, but not the files the person asked for', () => {
    for (const strained of ['degrade', 'critical'] as const) {
      level = strained;
      expect(shouldYieldReplication()).toBe(true);
      expect(shouldYieldTorrents()).toBe(false);
    }
  });

  it('holds for a while after the device recovers, so the work that strained it does not return at once', () => {
    level = 'critical';
    expect(shouldYieldReplication()).toBe(true);
    level = 'healthy';
    vi.advanceTimersByTime(GOVERNOR_HOLD_MS - 1);
    expect(shouldYieldReplication()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(shouldYieldReplication()).toBe(false);
  });

  it('does not take a hidden page for a struggling device', () => {
    hidden = true;
    level = 'critical';
    expect(shouldYieldReplication()).toBe(false);
  });

  it('stays out of it with Adaptive pausing off', () => {
    localStorage.setItem(LOADING_CHAIN_STORAGE_KEY, JSON.stringify({ order: ['local'], adaptive: false }));
    level = 'critical';
    expect(shouldYieldReplication()).toBe(false);
  });

  it('lets everything run on Game', () => {
    pick = 'off';
    level = 'critical';
    expect(shouldYieldReplication()).toBe(false);
  });

  it('is gone once stopped', () => {
    level = 'critical';
    expect(shouldYieldReplication()).toBe(true);
    stop();
    expect(shouldYieldReplication()).toBe(false);
  });
});
