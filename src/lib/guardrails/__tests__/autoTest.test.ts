import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthSample } from '../browserHealth';

const listeners = new Set<(s: HealthSample) => void>();
vi.mock('../browserHealth', () => ({
  startBrowserHealth: () => {}, whenHealthMeasured: async () => {},
  getBrowserQScore: () => 1,
  subscribeHealthSamples: (fn: (s: HealthSample) => void) => { listeners.add(fn); return () => listeners.delete(fn); },
}));

import { findBottleneck, loadReport, readStage, runAutoTest, saveReport, type AutoTestReport, type AutoTestStage, type StageResult } from '../autoTest';
import { suggestPreset } from '../autoTestPreset';
import { effectiveChainOrder, getLoadingChainConfig, LOADING_CHAIN_STORAGE_KEY, minQFor, setLoadingChainConfig } from '../config';
import { listLoadingPoints, registerDefaultPoints } from '../loadingChain';

registerDefaultPoints();
const points = listLoadingPoints();

const sample = (at: number, over: Partial<HealthSample> = {}): HealthSample => ({
  at, score: 0.95, fps: 60, longestFreezeMs: 20, peakLoopLagMs: 2, heapPressure: 0, ...over,
});
const stage = (id: StageResult['id'], strain: number, level: StageResult['level']): StageResult => ({
  id, strain, level, minFps: 60, freezeMs: 0, loopLagMs: 0, heapPressure: null, recoveryMs: 0,
});
const report = (stages: StageResult[], baseline = 0.95): AutoTestReport => ({ at: 1, baseline, baselineFps: 60, stages });

beforeEach(() => { localStorage.clear(); listeners.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe('reading a stage', () => {
  it('calls an unbothered browser light', () => {
    const r = readStage('light-pages', [sample(0), sample(1000)], 0.95);
    expect(r).toMatchObject({ level: 'light', recoveryMs: 0, heapPressure: null });
  });

  it('times recovery from the worst second to the first good one', () => {
    const r = readStage('brain-assets', [
      sample(0), sample(1000, { score: 0.3, fps: 9, longestFreezeMs: 700, peakLoopLagMs: 640 }),
      sample(2000, { score: 0.6 }), sample(3000, { score: 0.9 }),
    ], 0.95);
    expect(r).toMatchObject({ level: 'heavy', recoveryMs: 2000, minFps: 9, freezeMs: 700, loopLagMs: 640 });
  });

  it('says so when the browser never came back', () => {
    const r = readStage('brain-sync', [sample(0, { score: 0.7 }), sample(1000, { score: 0.75 })], 0.95);
    expect(r.recoveryMs).toBeNull();
    expect(r.level).toBe('heavy');
  });

  it('names no bottleneck when every stage is light', () => {
    expect(findBottleneck([stage('light-pages', 0.1, 'light')])).toBeNull();
    expect(findBottleneck([stage('light-pages', 0.3, 'moderate'), stage('brain-sync', 0.8, 'heavy')])?.id).toBe('brain-sync');
  });
});

describe('running the test', () => {
  const beat = (score = 0.95) => { const s = sample(performance.now(), { score }); [...listeners].forEach((fn) => fn(s)); };

  it('runs the stages one at a time and never ranks one that failed', async () => {
    vi.useFakeTimers();
    let busy = 0;
    const log: string[] = [];
    const make = (id: StageResult['id'], fail = false): AutoTestStage => ({
      id, title: id, detail: '',
      run: async () => {
        busy += 1;
        expect(busy).toBe(1);
        await new Promise((r) => setTimeout(r, 2000));
        busy -= 1;
        log.push(id);
        if (fail) throw new Error('no 3D here');
      },
    });
    const ticker = setInterval(() => beat(busy ? 0.2 : 0.95), 1000);
    const done = runAutoTest([make('brain-assets', true), make('brain-sync')], { signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(40_000);
    const result = await done;
    clearInterval(ticker);
    expect(log).toEqual(['brain-assets', 'brain-sync']);
    expect(result.stages[0]).toMatchObject({ error: 'no 3D here', strain: 0 });
    expect(findBottleneck(result.stages)?.id).toBe('brain-sync');
  });

  it('stops at once, even inside a stage that never ends, and cleans up', async () => {
    const control = new AbortController();
    const end = vi.fn();
    const done = runAutoTest(
      [{ id: 'brain-assets', title: '', detail: '', run: () => new Promise(() => {}), end }],
      { signal: control.signal },
    );
    const stopped = expect(done).rejects.toThrow('hidden');
    for (let i = 0; i < 4; i++) { beat(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }
    control.abort(new Error('hidden'));
    await stopped;
    expect(end).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  });

  it('keeps the last report and refuses a broken one', () => {
    saveReport(report([stage('brain-sync', 0.8, 'heavy')]));
    expect(loadReport()?.stages).toHaveLength(1);
    localStorage.setItem('swarm-guardrails-autotest', '{"at":1,"baseline":1,"stages":[{}]}');
    expect(loadReport()).toBeNull();
  });
});

describe('the recommended preset', () => {
  const current = { order: ['local', 'brain', 'brain-game', 'mesh', 'blockchain', 'torrents', 'mining'], adaptive: true };

  it('moves a heavy Brain load last and makes it wait for a calmer browser', () => {
    const s = suggestPreset(report([stage('brain-sync', 0.8, 'heavy')]), current, points);
    expect(s.config.order).toEqual(['local', 'mesh', 'brain', 'blockchain', 'torrents', 'mining', 'brain-game']);
    expect(s.config.minQ).toEqual({ 'brain-game': 0.5 });
    expect(s.changes).toHaveLength(2);
  });

  it('never asks for more than a slow browser can give', () => {
    const s = suggestPreset(report([stage('brain-sync', 0.8, 'heavy')], 0.45), current, points);
    for (const p of points.filter((x) => !x.essential)) expect(minQFor(p, s.config)).toBeLessThanOrEqual(0.3);
  });

  it('suggests nothing more once it is applied', () => {
    const r = report([stage('spinner-mesh', 0.3, 'moderate'), stage('explore-sync', 0.4, 'moderate'), stage('brain-assets', 0.9, 'heavy')]);
    const first = suggestPreset(r, current, points);
    expect(first.changes.length).toBeGreaterThan(0);
    setLoadingChainConfig(first.config);
    expect(suggestPreset(r, getLoadingChainConfig(), points).changes).toEqual([]);
  });

  it('leaves a fast browser alone', () => {
    expect(suggestPreset(report([stage('brain-sync', 0.1, 'light')]), current, points).changes).toEqual([]);
  });
});

describe('the saved order and thresholds', () => {
  it('puts everything pinned first and keeps the rest as chosen', () => {
    expect(effectiveChainOrder(['mining', 'mesh', 'unknown', 'brain', 'local'], points))
      .toEqual(['mesh', 'local', 'mining', 'brain', 'brain-game', 'blockchain', 'torrents']);
  });

  it('ignores thresholds that make no sense', () => {
    localStorage.setItem(LOADING_CHAIN_STORAGE_KEY, JSON.stringify({ order: ['local'], minQ: { mining: 9, brain: 'x', torrents: 0.4 } }));
    expect(getLoadingChainConfig().minQ).toEqual({ mining: 0.8, torrents: 0.4 });
  });
});
