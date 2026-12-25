import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let score = 1;
let pressure = 'calm';
let adaptive = true;
const started: string[] = [];

vi.mock('../browserHealth', () => ({ getBrowserQScore: () => score, startBrowserHealth: () => {}, whenHealthMeasured: async () => {} }));
vi.mock('@/lib/brain/renderGovernor', () => ({ renderGovernor: { isStruggling: () => pressure === 'strained' } }));
vi.mock('../deviceProfile', () => ({ recordChainSample: () => {} }));
vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  getLoadingChainConfig: () => ({ order: ['blockchain', 'brain-game'], adaptive }),
}));
vi.mock('../loadingChain', () => {
  const point = (id: string, minQScore: number) => ({
    id, label: id, essential: false, minQScore, start: async () => { started.push(id); },
  });
  const points = new Map([point('blockchain', 0.5), point('brain-game', 0.3)].map((p) => [p.id, p]));
  return {
    registerDefaultPoints: () => {},
    getLoadingPoint: (id: string) => points.get(id),
    listLoadingPoints: () => [...points.values()],
  };
});

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  started.length = 0;
  score = 1;
  pressure = 'calm';
  adaptive = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function load() {
  const chain = await import('../chainRunner');
  const gate = await import('../sceneGate');
  return { ...chain, ...gate };
}

/** Records how a wait ended without blocking on it. */
function track<T>(p: Promise<T>) {
  const out: { value?: T } = {};
  void p.then((v) => { out.value = v; });
  return out;
}

describe('scene gate', () => {
  it("waits for the point's turn in the user's order", async () => {
    const m = await load();
    score = 0.4; // enough for the village, not for the blockchain placed before it
    const turn = track(m.waitForSceneTurn('brain-game'));
    void m.startChain();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(started).toEqual([]);
    expect(turn.value).toBeUndefined();

    score = 0.9;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(started).toEqual(['blockchain', 'brain-game']);
    expect(turn.value).toBe('ready');
  });

  it('starts the point itself, once, when the wait runs out', async () => {
    const m = await load();
    score = 0.1;
    const turn = track(m.waitForSceneTurn('brain-game', { maxWaitMs: 20_000 }));
    void m.startChain();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(turn.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(turn.value).toBe('overdue');
    expect(started).toEqual(['brain-game']);

    score = 0.9;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started).toEqual(['brain-game', 'blockchain']);
  });

  it('asks for more while the Brain is struggling to draw', async () => {
    const m = await load();
    await m.runPoint('brain-game');
    score = 0.35;
    expect(await m.waitForSceneTurn('brain-game')).toBe('ready');

    pressure = 'strained';
    const turn = track(m.waitForSceneTurn('brain-game'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(turn.value).toBeUndefined();
    pressure = 'calm';
    await vi.advanceTimersByTimeAsync(4_000);
    expect(turn.value).toBe('ready');
  });

  it('holds the heavy work itself back while the Brain is struggling to draw', async () => {
    const m = await load();
    score = 0.35;
    pressure = 'strained';
    adaptive = true;
    void m.runPoint('blockchain');
    void m.startChain();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(started).toEqual(['blockchain']);
    pressure = 'calm';
    await vi.advanceTimersByTimeAsync(4_000);
    expect(started).toEqual(['blockchain', 'brain-game']);
  });

  it('does not wait on health with adaptive pausing off', async () => {
    const m = await load();
    adaptive = false;
    score = 0;
    await m.runPoint('brain-game');
    expect(await m.waitForSceneTurn('brain-game')).toBe('ready');
  });

  it('starts nothing for someone who already left', async () => {
    const m = await load();
    const leaving = new AbortController();
    const turn = track(m.waitForSceneTurn('brain-game', { signal: leaving.signal }));
    leaving.abort();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(turn.value).toBe('aborted');
    expect(started).toEqual([]);
  });

  it('holds a preload back for as long as the browser is busy', async () => {
    const m = await load();
    await m.runPoint('brain-game');
    score = 0.5;
    const calm = track(m.waitForCalm('brain-game', new AbortController().signal));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calm.value).toBeUndefined();
    score = 0.8;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(calm.value).toBe(true);
  });
});
