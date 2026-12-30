import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLD_HEALTH_PER_S, LIFE_MAX, fallDamage } from '@/lib/brain/life/lifeMetrics';
import { _resetLifeForTest, bindLifeUser, damageLife, getLife, isColdNow, onLifeDeath } from '@/lib/brain/life/lifeStore';

const h = vi.hoisted(() => ({
  frame: null as null | ((s: unknown, dt: number) => void),
  body: { pos: [0, 0, 0], footing: undefined as undefined | { id: string } },
  landing: null as null | { on: string; speed: number },
  toast: { error: vi.fn(), warning: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('../../useGovernedFrame', () => ({ useGovernedFrame: (_a: string, _b: string, fn: typeof h.frame) => { h.frame = fn; } }));
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({ getBody: () => h.body, takeLanding: () => { const l = h.landing; h.landing = null; return l; } }),
}));

import { LifeMetricsDriver } from '../LifeMetricsDriver';

const live = (seconds: number) => { for (let i = 0; i < seconds; i++) h.frame!(null, 1); };

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  vi.clearAllMocks();
  h.landing = null;
  h.body = { pos: [40_000, 9_000, 0], footing: undefined };
  bindLifeUser('ann');
  render(<LifeMetricsDriver selfId="ann" />);
});
afterEach(cleanup);

describe('the dangers of the planets, as lived', () => {
  it('Nivara’s cold bites outside, warns, and stops aboard The Raven', () => {
    h.body.footing = { id: 'nivara' };
    live(10);
    expect(getLife().health).toBeCloseTo(LIFE_MAX - 10 * COLD_HEALTH_PER_S, 3);
    expect(isColdNow()).toBe(true);
    expect(h.toast.warning).toHaveBeenCalledTimes(1);
    expect(h.toast.warning.mock.calls[0][1].description).toContain('about 14 minutes');
    const { health } = getLife();
    h.body.footing = { id: 'the-raven' };
    live(10);
    expect(getLife().health).toBe(health);
    expect(isColdNow()).toBe(false);
  });

  it('warns once more when Health is low, and then you freeze', () => {
    const deaths: string[] = [];
    onLifeDeath((c) => deaths.push(c));
    h.body.footing = { id: 'nivara' };
    damageLife(760, 'shark');
    live(20);
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    live(300);
    expect(deaths).toEqual(['cold']);
  });

  it('a hard landing hurts on Verdane and nowhere else', () => {
    h.body.footing = { id: 'verdane' };
    h.landing = { on: 'verdane', speed: 8 };
    live(1);
    expect(getLife().health).toBe(LIFE_MAX - fallDamage(8));
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    for (const on of ['cindra', 'nivara', 'moon', 'the-raven']) { h.landing = { on, speed: 14 }; live(1); }
    expect(getLife().health).toBe(LIFE_MAX - fallDamage(8));
  });
});
