import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, RotateCcw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { listLoadingPoints, registerDefaultPoints } from '@/lib/guardrails/loadingChain';
import {
  getLoadingChainConfig,
  setLoadingChainConfig,
  defaultChainFor,
  effectiveChainOrder,
  minQFor,
  type LoadingChainConfig,
} from '@/lib/guardrails/config';

import { GuardrailsAutoTest } from '@/components/settings/guardrails/GuardrailsAutoTest';

// Ensure defaults are known even if the runner hasn't started yet
// (Settings can open before boot finishes).
registerDefaultPoints();

export function LoadingChainEditor() {
  const [cfg, setCfg] = useState<LoadingChainConfig>(() => getLoadingChainConfig());
  // The order things really start in, so the list never promises another one.
  const points = useMemo(() => {
    const all = listLoadingPoints();
    const map = new Map(all.map((p) => [p.id, p]));
    return effectiveChainOrder(cfg.order, all).map((id) => map.get(id)!);
  }, [cfg]);
  const pinnedCount = points.filter((p) => p.essential).length;
  const pinnedNames = points.filter((p) => p.essential).map((p) => p.label).join(' and ');

  const save = (updated: LoadingChainConfig) => {
    setCfg(updated);
    setLoadingChainConfig(updated);
  };

  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (idx < pinnedCount || target < pinnedCount || target >= points.length) return;
    const order = points.map((p) => p.id);
    [order[idx], order[target]] = [order[target], order[idx]];
    save({ ...cfg, order });
  };

  const toggleAdaptive = (v: boolean) => {
    save({ ...cfg, adaptive: v });
  };

  const resetToPreset = () => {
    save({ order: defaultChainFor(), adaptive: true });
  };

  return (
    <Card className="space-y-4 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
      <div className="flex items-start gap-3">
        <Sparkles className="h-5 w-5 text-accent shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h2 className="text-xl font-bold">Browser Guardrails</h2>
          <p className="text-sm text-foreground/60">
            Reorder subsystems and let the app pause background loading when
            your browser is stressed. {pinnedNames} are pinned: they always
            start first and never wait. Everything else you can rearrange, and
            the Brain follows this list too.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,10%,0.35)] px-4 py-3">
        <div>
          <p className="text-sm font-semibold">Adaptive pausing</p>
          <p className="text-xs text-foreground/60">
            Delay non-critical subsystems if the browser gets close to a stall.
          </p>
        </div>
        <Switch checked={cfg.adaptive} onCheckedChange={toggleAdaptive} />
      </div>

      <ol className="space-y-2">
        {points.map((p, idx) => {
          const pinned = p.essential;
          return (
            <li
              key={p.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,10%,0.35)] px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {idx + 1}. {p.label}
                  {pinned && (
                    <span className="ml-2 text-[10px] uppercase tracking-wide text-accent">
                      pinned
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-foreground/50">
                  {pinned
                    ? 'Always starts, never waits'
                    : cfg.adaptive
                      ? `Waits while browser health is below ${minQFor(p, cfg).toFixed(2)}`
                      : 'Starts in turn, without waiting'}
                </p>
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={idx <= pinnedCount}
                  onClick={() => move(idx, -1)}
                  aria-label={`Move ${p.label} up`}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={pinned || idx >= points.length - 1}
                  onClick={() => move(idx, 1)}
                  aria-label={`Move ${p.label} down`}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>

      <GuardrailsAutoTest current={cfg} onApply={save} />

      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-xs text-foreground/50">
          Changes take effect on next reload.
        </p>
        <Button type="button" variant="outline" onClick={resetToPreset} className="gap-2">
          <RotateCcw className="h-4 w-4" />
          Reset to preset
        </Button>
      </div>
    </Card>
  );
}

export default LoadingChainEditor;
