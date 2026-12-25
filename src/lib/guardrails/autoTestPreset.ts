/**
 * What an Auto-test result suggests changing in the guardrails. Pure: it
 * proposes a config and says why, and never saves anything itself.
 */
import { levelFor, type AutoTestReport, type SpikeLevel } from './autoTest';
import { effectiveChainOrder, minQFor, MAX_MIN_Q, type LoadingChainConfig } from './config';
import type { LoadingPoint } from './loadingChain';

export interface PresetSuggestion {
  config: LoadingChainConfig;
  /** One plain sentence per change. Empty when the current setup already fits. */
  changes: string[];
}

/** How much calmer the browser must be before a point that spiked may start. */
const EXTRA_Q: Record<SpikeLevel, number> = { light: 0, moderate: 0.1, heavy: 0.2 };
/** A threshold this close to the resting score would rarely be met, and the point would never start. */
const ROOM_BELOW_RESTING = 0.15;
const LOWEST_Q = 0.1;

const toStep = (q: number) => Math.floor(q * 20 + 1e-6) / 20;

/**
 * Which loading point carries each stage's work. The first two stages have
 * none that can move: the mesh is pinned, and pages load when opened. The
 * Brain's scenery is drawn as soon as the Brain opens, so what helps is
 * holding back the placed pieces and villagers that come on top of it.
 */
const POINT_STRAIN: Record<string, (strain: (id: string) => number) => number> = {
  torrents: (s) => s('explore-sync'),
  'brain-game': (s) => Math.max(s('brain-assets'), s('brain-sync')),
};

export function suggestPreset(
  report: AutoTestReport,
  current: LoadingChainConfig,
  points: LoadingPoint[],
): PresetSuggestion {
  const strainOf = (id: string) => report.stages.find((s) => s.id === id)?.strain ?? 0;
  const byId = new Map(points.map((p) => [p.id, p]));
  const before = effectiveChainOrder(current.order, points);

  const spiked = before
    .filter((id) => POINT_STRAIN[id] && !byId.get(id)!.essential)
    .map((id) => ({ id, strain: POINT_STRAIN[id](strainOf) }))
    .filter((p) => levelFor(p.strain) !== 'light')
    .sort((a, b) => a.strain - b.strain);
  const moved = new Set(spiked.map((p) => p.id));
  // The heaviest goes last, so everything quicker is ready before it.
  const order = [...before.filter((id) => !moved.has(id)), ...spiked.map((p) => p.id)];

  const highest = Math.max(LOWEST_Q, toStep(report.baseline - ROOM_BELOW_RESTING));
  const meshExtra = EXTRA_Q[levelFor(strainOf('spinner-mesh'))] / 2;
  const minQ: Record<string, number> = {};
  const changes: string[] = [];

  for (const { id } of spiked) {
    if (order.indexOf(id) > before.indexOf(id)) changes.push(`${byId.get(id)!.label} starts later, after the lighter work.`);
  }
  for (const id of order) {
    const point = byId.get(id)!;
    if (point.essential) continue;
    const extra = moved.has(id) ? EXTRA_Q[levelFor(POINT_STRAIN[id](strainOf))] : meshExtra;
    const q = Math.min(toStep(point.minQScore + extra), highest, MAX_MIN_Q);
    if (Math.abs(q - point.minQScore) > 0.001) minQ[id] = q;
    const was = minQFor(point, current);
    if (q > was + 0.001) changes.push(`${point.label} waits for a calmer browser (${was.toFixed(2)} → ${q.toFixed(2)}).`);
    else if (q < was - 0.001) changes.push(`${point.label} no longer waits for more than this browser can give (${was.toFixed(2)} → ${q.toFixed(2)}).`);
  }
  if (!current.adaptive) changes.push('Adaptive pausing is turned on.');

  const config: LoadingChainConfig = { order, adaptive: true };
  if (Object.keys(minQ).length > 0) config.minQ = minQ;
  return { config, changes };
}
