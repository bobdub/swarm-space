import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRavenEnabled } from './flag';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

describe('where The Raven docks', () => {
  it('is in the public village only', () => {
    expect(isRavenEnabled({ kind: 'lobby' })).toBe(true);
    expect(isRavenEnabled({ kind: 'project' })).toBe(false);
    expect(isRavenEnabled({ kind: 'liveChat' })).toBe(false);
  });

  it('can be switched off and on again in one browser', () => {
    window.history.replaceState(null, '', '/brain?raven=off');
    expect(isRavenEnabled({ kind: 'lobby' })).toBe(false);
    window.history.replaceState(null, '', '/brain');
    expect(isRavenEnabled({ kind: 'lobby' })).toBe(false);
    window.history.replaceState(null, '', '/brain?raven=on');
    expect(isRavenEnabled({ kind: 'lobby' })).toBe(true);
  });

  it('can be switched off for everyone at build time', () => {
    vi.stubEnv('VITE_RAVEN', 'off');
    expect(isRavenEnabled({ kind: 'lobby' })).toBe(false);
  });
});
