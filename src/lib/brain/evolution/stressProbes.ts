/**
 * The narrow adapter between cell life and this device's health: one
 * read-only snapshot of call state, tab visibility, browser health, render
 * pressure and the mesh's total outgoing backlog. Nothing here is written
 * anywhere, and nothing read here may enter the canonical rules.
 */
import { getBrowserLevel } from '@/lib/guardrails/browserHealth';
import { isCallActive } from '@/lib/p2p/callActivity';
import { getPeerBacklogBytes } from '@/lib/p2p/peerBacklog';
import { renderGovernor } from '../renderGovernor';
import type { StressInputs } from './runtime';

export function readStressInputs(): StressInputs {
  let browser: StressInputs['browser'] = 'healthy';
  try { browser = getBrowserLevel(); } catch { browser = 'healthy'; }
  return {
    callActive: isCallActive(),
    hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
    browser,
    render: renderGovernor.pressure(),
    backlogBytes: getPeerBacklogBytes(),
  };
}
