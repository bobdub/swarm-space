import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Check, Loader2, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { hasWebGLSupport } from '@/lib/brain/webglSupport';
import {
  findBottleneck,
  loadReport,
  runAutoTest,
  saveReport,
  type AutoTestProgress,
  type AutoTestReport,
  type SpikeLevel,
  type StageResult,
} from '@/lib/guardrails/autoTest';
import { suggestPreset } from '@/lib/guardrails/autoTestPreset';
import type { LoadingChainConfig } from '@/lib/guardrails/config';
import { listLoadingPoints } from '@/lib/guardrails/loadingChain';
import { buildAutoTestStages, type TestSceneKind, type TestScreen } from './autoTestStages';

const AutoTestScene = lazy(() => import('./AutoTestScene'));

/** A scene that hasn't drawn by now won't. */
const SCENE_TIMEOUT_MS = 30_000;

const LEVELS: Record<SpikeLevel, { label: string; className: string }> = {
  light: { label: 'Light spike', className: 'bg-emerald-400/15 text-emerald-300' },
  moderate: { label: 'Moderate spike', className: 'bg-yellow-300/15 text-yellow-200' },
  heavy: { label: 'Heavy spike', className: 'bg-red-400/15 text-red-300' },
};

const PHASES: Record<AutoTestProgress['phase'], string> = {
  settling: 'Letting the browser settle…',
  running: 'Running…',
  recovering: 'Timing the recovery…',
};

const seconds = (ms: number) => (ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function readings(r: StageResult): string {
  const parts = [
    `Longest freeze ${seconds(r.freezeMs)}`,
    `lowest ${Math.round(r.minFps)} fps`,
    `timer delay ${seconds(r.loopLagMs)}`,
  ];
  if (r.heapPressure !== null) parts.push(`memory ${Math.round(r.heapPressure * 100)}%`);
  parts.push(
    r.recoveryMs === null ? 'had not recovered after 10 s'
      : r.recoveryMs === 0 ? 'no slowdown to recover from'
        : `recovered in ${seconds(r.recoveryMs)}`,
  );
  return parts.join(' · ');
}

interface Props {
  current: LoadingChainConfig;
  onApply: (cfg: LoadingChainConfig) => void;
}

export function GuardrailsAutoTest({ current, onApply }: Props) {
  const [report, setReport] = useState<AutoTestReport | null>(() => loadReport());
  const [progress, setProgress] = useState<AutoTestProgress | null>(null);
  const [partial, setPartial] = useState<StageResult[]>([]);
  const [stopped, setStopped] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const [scene, setScene] = useState<TestSceneKind | null>(null);
  const sceneReady = useRef<() => void>(() => {});
  const running = useRef<AbortController | null>(null);
  const renderMode = useBuilderRenderMode();

  const stages = useMemo(() => {
    const screen: TestScreen = {
      show: (kind, signal) => new Promise<void>((resolve, reject) => {
        if (!hasWebGLSupport()) { reject(new Error('This browser could not draw 3D.')); return; }
        const timer = setTimeout(() => reject(new Error('The 3D scene did not appear in time.')), SCENE_TIMEOUT_MS);
        signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
        sceneReady.current = () => { clearTimeout(timer); resolve(); };
        setScene(kind);
      }),
      clear: () => setScene(null),
    };
    return buildAutoTestStages(screen);
  }, []);

  // Leaving Settings ends the test.
  useEffect(() => () => running.current?.abort(), []);

  const start = async () => {
    if (running.current) return;
    const control = new AbortController();
    running.current = control;
    setPartial([]);
    setStopped(null);
    setApplied(false);
    // A hidden tab draws no frames, so every reading would look like a stall.
    const onHidden = () => {
      if (document.visibilityState === 'hidden') control.abort(new Error('The test stopped because this tab was hidden. Keep it in front and run it again.'));
    };
    document.addEventListener('visibilitychange', onHidden);
    try {
      const done = await runAutoTest(stages, {
        signal: control.signal,
        onProgress: setProgress,
        onResult: (r) => setPartial((prev) => [...prev, r]),
      });
      saveReport(done);
      setReport(done);
    } catch (err) {
      setStopped(err instanceof Error && err.name !== 'AbortError' ? err.message : 'Test stopped.');
    } finally {
      document.removeEventListener('visibilitychange', onHidden);
      running.current = null;
      setProgress(null);
      setScene(null);
    }
  };

  const results = progress ? partial : report?.stages ?? [];
  const bottleneck = !progress && report ? findBottleneck(report.stages) : null;
  const suggestion = useMemo(
    () => (report ? suggestPreset(report, current, listLoadingPoints()) : null),
    [report, current],
  );
  const titleOf = (id: string) => stages.find((s) => s.id === id)?.title ?? id;
  const sceneryHeavy = report?.stages.some((s) => s.id === 'brain-assets' && s.level === 'heavy') ?? false;

  return (
    <section
      aria-label="Auto-test"
      className="space-y-3 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,10%,0.35)] px-4 py-3"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Auto-test</p>
          <p className="text-xs text-foreground/60">
            Runs five loads one by one and shows which slows this browser most. About a minute; keep this tab in front.
          </p>
        </div>
        {progress ? (
          <Button type="button" variant="outline" size="sm" className="shrink-0 gap-2" onClick={() => running.current?.abort()}>
            <Square className="h-3.5 w-3.5" />
            Stop
          </Button>
        ) : (
          <Button type="button" size="sm" className="shrink-0 gap-2" onClick={() => void start()}>
            <Activity className="h-3.5 w-3.5" />
            {report ? 'Run again' : 'Run Auto-test'}
          </Button>
        )}
      </div>

      {scene && (
        <Suspense fallback={<div className="h-32 rounded-xl bg-black" />}>
          <AutoTestScene key={scene} kind={scene} onReady={() => sceneReady.current()} />
        </Suspense>
      )}

      {stopped && <p role="status" className="text-xs text-yellow-200">{stopped}</p>}

      {!progress && report && (
        <p className="text-sm">
          {bottleneck ? (
            <>Biggest slowdown: <span className="font-semibold text-accent">{titleOf(bottleneck.id)}</span></>
          ) : 'Nothing slowed this browser noticeably.'}
          <span className="block text-[11px] text-foreground/50">
            Tested {new Date(report.at).toLocaleString()} · at rest {Math.round(report.baselineFps)} fps, health {report.baseline.toFixed(2)}
          </span>
        </p>
      )}

      {(progress || results.length > 0) && (
        <ol className="space-y-2">
          {stages.map((stage, idx) => {
            const r = results.find((x) => x.id === stage.id);
            const active = progress?.stage === stage.id;
            if (!r && !progress) return null;
            return (
              <li
                key={stage.id}
                className={`rounded-xl border px-3 py-2 ${bottleneck?.id === stage.id ? 'border-accent/60 bg-accent/10' : 'border-foreground/10'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="text-sm font-medium">{idx + 1}. {stage.title}</p>
                  {r?.error ? (
                    <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[11px] text-foreground/70">Not measured</span>
                  ) : r ? (
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVELS[r.level].className}`}>{LEVELS[r.level].label}</span>
                  ) : active ? (
                    <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
                  ) : null}
                </div>
                <p className="text-[11px] text-foreground/60">
                  {r ? r.error ?? readings(r) : active ? PHASES[progress.phase] : stage.detail}
                </p>
                {r?.note && !r.error && <p className="text-[11px] text-foreground/45">{r.note}</p>}
              </li>
            );
          })}
        </ol>
      )}

      {!progress && suggestion && (
        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-3 text-xs">
          {applied ? (
            <p role="status" className="flex items-center gap-2 font-semibold text-accent">
              <Check className="h-4 w-4" />
              Saved on this device. It takes effect on the next reload.
            </p>
          ) : suggestion.changes.length > 0 ? (
            <>
              <p className="font-semibold text-accent">Recommended for this browser</p>
              <ul className="list-disc space-y-1 pl-4 text-foreground/75">
                {suggestion.changes.map((c) => <li key={c}>{c}</li>)}
              </ul>
              <Button type="button" size="sm" onClick={() => { onApply(suggestion.config); setApplied(true); }}>
                Apply recommended
              </Button>
            </>
          ) : (
            <p className="text-foreground/75">Your guardrails already suit this browser. Nothing to change.</p>
          )}
          {sceneryHeavy && renderMode !== 'light' && (
            <p className="text-foreground/75">
              The Brain's scenery is the heavy part here. In the Brain, Options → Performance → Light eases it most.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
