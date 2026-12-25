/**
 * The health score a point needs right now. While a Brain scene is struggling
 * to draw, the Brain's own heavy work has to find the browser doing better in
 * every other way. Only that point asks for more: its wait is bounded by the
 * scene, so a device that always struggles still gets its world.
 */
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { minQFor, type LoadingChainConfig } from './config';
import type { LoadingPoint } from './loadingChain';

/** Extra score asked for while the Brain's own frames are strained. */
export const STRAINED_EXTRA_Q = 0.15;

export function neededWhileDrawing(base: number): number {
  return renderGovernor.isStruggling() ? base + STRAINED_EXTRA_Q : base;
}

export function neededQ(point: Pick<LoadingPoint, 'id' | 'minQScore'>, cfg: LoadingChainConfig): number {
  const base = minQFor(point, cfg);
  return point.id === 'brain-game' ? neededWhileDrawing(base) : base;
}
