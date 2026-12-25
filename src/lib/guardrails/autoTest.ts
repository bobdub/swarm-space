/**
 * Auto-test — runs the app's heavy startups one at a time and reads what each
 * does to this browser, from the same health samples the guardrails use.
 *
 * This file only measures. What each stage does is in
 * `components/settings/guardrails/autoTestStages.ts`, and what to change
 * because of it is in `autoTestPreset.ts`.
 */
import { startBrowserHealth, subscribeHealthSamples, type HealthSample } from './browserHealth';

export type AutoTestStageId = 'spinner-mesh' | 'light-pages' | 'explore-sync' | 'brain-assets' | 'brain-sync';
export type SpikeLevel = 'light' | 'moderate' | 'heavy';

export interface AutoTestStage {
  id: AutoTestStageId;
  title: string;
  detail: string;
  /** Do the work. May return a note on what the reading covers. */
  run: (signal: AbortSignal) => Promise<string | void>;
  /** Take down anything left on screen, before recovery is timed. */
  end?: () => void;
}

export interface StageResult {
  id: AutoTestStageId;
  level: SpikeLevel;
  /** 0 (nothing felt) to 1 (as bad as it gets); ranks the stages. */
  strain: number;
  minFps: number;
  freezeMs: number;
  loopLagMs: number;
  /** Peak share of the memory limit, or null when the browser doesn't say. */
  heapPressure: number | null;
  /** Worst second to the first good one. 0 = never dipped, null = still slow when the wait ended. */
  recoveryMs: number | null;
  note?: string;
  error?: string;
}

export interface AutoTestReport {
  at: number;
  /** The score this browser rests at, before anything was asked of it. */
  baseline: number;
  /** Frames per second at rest. */
  baselineFps: number;
  stages: StageResult[];
}

export type AutoTestProgress = { stage: AutoTestStageId; phase: 'settling' | 'running' | 'recovering' };

/** A second within this much of the resting score counts as recovered. */
const RECOVERED_WITHIN = 0.08;
const SETTLE_SAMPLES = 2;
const MAX_SETTLE_SAMPLES = 8;
const MAX_RECOVERY_SAMPLES = 10;
const MODERATE_STRAIN = 0.25;
const HEAVY_STRAIN = 0.6;

export function levelFor(strain: number): SpikeLevel {
  if (strain >= HEAVY_STRAIN) return 'heavy';
  return strain >= MODERATE_STRAIN ? 'moderate' : 'light';
}

/** Turn one stage's samples into its result. Pure. */
export function readStage(id: AutoTestStageId, samples: HealthSample[], baseline: number): StageResult {
  const max = (pick: (s: HealthSample) => number) => samples.reduce((m, s) => Math.max(m, pick(s)), 0);
  const freezeMs = max((s) => s.longestFreezeMs);
  const heap = max((s) => s.heapPressure);
  const good = baseline - RECOVERED_WITHIN;

  let worst = 0;
  samples.forEach((s, i) => { if (s.score < samples[worst].score) worst = i; });
  const dip = samples.length > 0 ? Math.max(0, baseline - samples[worst].score) : 0;
  let recoveryMs: number | null = 0;
  if (dip > RECOVERED_WITHIN) {
    const back = samples.slice(worst).find((s) => s.score >= good);
    recoveryMs = back ? back.at - samples[worst].at : null;
  }

  const strain = Math.min(1, Math.max(
    freezeMs / 800,
    dip / 0.6,
    recoveryMs === null ? 1 : recoveryMs / 10_000,
    // Memory only matters once it is nearly gone.
    heap >= 0.9 ? HEAVY_STRAIN : 0,
  ));
  return {
    id,
    level: levelFor(strain),
    strain,
    minFps: samples.length > 0 ? Math.min(...samples.map((s) => s.fps)) : 0,
    freezeMs,
    loopLagMs: max((s) => s.peakLoopLagMs),
    heapPressure: heap > 0 ? heap : null,
    recoveryMs,
  };
}

/** The stage that slowed the browser most, or null when none did. */
export function findBottleneck(stages: StageResult[]): StageResult | null {
  const worst = stages.reduce<StageResult | null>((m, s) => (!m || s.strain > m.strain ? s : m), null);
  return worst && worst.level !== 'light' ? worst : null;
}

function nextSample(signal: AbortSignal): Promise<HealthSample> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const stop = () => { unsub(); reject(signal.reason); };
    const unsub = subscribeHealthSamples((s) => {
      unsub();
      signal.removeEventListener('abort', stop);
      resolve(s);
    });
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Wait for two calm seconds in a row, or give up after a few. */
async function settle(signal: AbortSignal, resting: number | null): Promise<HealthSample[]> {
  const seen: HealthSample[] = [];
  while (seen.length < MAX_SETTLE_SAMPLES) {
    seen.push(await nextSample(signal));
    const last = seen.slice(-SETTLE_SAMPLES);
    const floor = resting === null ? last[0].score - RECOVERED_WITHIN : resting - RECOVERED_WITHIN;
    if (last.length === SETTLE_SAMPLES && last.every((s) => s.score >= floor)) return last;
  }
  return seen.slice(-SETTLE_SAMPLES);
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Reject as soon as the test is stopped, even if a stage's own work never ends. */
function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Run every stage in order. Rejects with the signal's reason when stopped. */
export async function runAutoTest(
  stages: AutoTestStage[],
  { signal, onProgress, onResult }: {
    signal: AbortSignal;
    onProgress?: (p: AutoTestProgress) => void;
    onResult?: (r: StageResult) => void;
  },
): Promise<AutoTestReport> {
  startBrowserHealth();
  let baseline: number | null = null;
  let baselineFps = 0;
  const results: StageResult[] = [];

  for (const stage of stages) {
    onProgress?.({ stage: stage.id, phase: 'settling' });
    const calm = await settle(signal, baseline);
    if (baseline === null) {
      baseline = mean(calm.map((s) => s.score));
      baselineFps = mean(calm.map((s) => s.fps));
    }

    const samples: HealthSample[] = [];
    const unsub = subscribeHealthSamples((s) => { samples.push(s); });
    let note: string | undefined;
    let error: string | undefined;
    try {
      onProgress?.({ stage: stage.id, phase: 'running' });
      try {
        note = (await orStopped(stage.run(signal), signal)) || undefined;
      } catch (err) {
        if (signal.aborted) throw err;
        error = err instanceof Error ? err.message : String(err);
      } finally {
        stage.end?.();
      }
      onProgress?.({ stage: stage.id, phase: 'recovering' });
      // The first sample still holds the end of the work itself.
      await nextSample(signal);
      for (let i = 0; i < MAX_RECOVERY_SAMPLES; i++) {
        if ((await nextSample(signal)).score >= baseline - RECOVERED_WITHIN) break;
      }
    } finally {
      unsub();
    }
    const reading = readStage(stage.id, samples, baseline);
    // A stage that failed says nothing about this browser: never rank it.
    const result: StageResult = error ? { ...reading, level: 'light', strain: 0, note, error } : { ...reading, note };
    results.push(result);
    onResult?.(result);
  }
  return { at: Date.now(), baseline: baseline ?? 1, baselineFps, stages: results };
}

const REPORT_KEY = 'swarm-guardrails-autotest';

/** The last result stays on this device, so it is still there after a reload. */
export function saveReport(report: AutoTestReport): void {
  try { localStorage.setItem(REPORT_KEY, JSON.stringify(report)); } catch { /* storage unavailable */ }
}

export function loadReport(): AutoTestReport | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(REPORT_KEY) ?? 'null') as AutoTestReport | null;
    const whole = parsed && Number.isFinite(parsed.at) && Number.isFinite(parsed.baseline)
      && Array.isArray(parsed.stages) && parsed.stages.length > 0
      && parsed.stages.every((s) => s && Number.isFinite(s.strain) && Number.isFinite(s.freezeMs) && Number.isFinite(s.minFps));
    return whole ? parsed : null;
  } catch {
    return null;
  }
}
