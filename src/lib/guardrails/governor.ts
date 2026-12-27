/**
 * The governor — while this device is struggling, work done for others steps
 * back, the same way it does for a call: fewer spare copies at once, and no
 * pages fetched ahead. What the person asked for themselves is not slowed.
 *
 * It reads the Browser QScore and nothing else, so it follows whatever makes
 * the browser slow: a heavy page, or another program taking the processor.
 */
import { registerStrainProbe } from '@/lib/p2p/callActivity';
import { getBrowserLevel, startBrowserHealth } from './browserHealth';
import { getLoadingChainConfig } from './config';

/** How long the step back lasts after the last bad reading, so that work which caused the strain does not return at once. */
export const GOVERNOR_HOLD_MS = 20_000;

let heldUntil = 0;

/** True while the device is short of headroom and Adaptive pausing is on. */
export function deviceStrained(now: number = Date.now()): boolean {
  if (!getLoadingChainConfig().adaptive) return false;
  // A hidden page draws no frames and its timers run late, which reads as strain where there is none.
  const hidden = typeof document !== 'undefined' && document.hidden;
  const level = getBrowserLevel();
  if (!hidden && (level === 'degrade' || level === 'critical')) heldUntil = now + GOVERNOR_HOLD_MS;
  return now < heldUntil;
}

/** App-level, once. Returns how to stop it. */
export function startGovernor(): () => void {
  startBrowserHealth();
  registerStrainProbe(deviceStrained);
  return () => {
    heldUntil = 0;
    registerStrainProbe(null);
  };
}
