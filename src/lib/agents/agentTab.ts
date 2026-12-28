/**
 * Whether this page was loaded from a caretaker's agent link. Such a tab is
 * the bot's: it goes by the peer id kept for the bot, links to the caretaker
 * and nobody else, and never mines. Settled once, when the page loads, so
 * moving about in the app can't lift it.
 */
import { parseAgentInvite, type AgentInvite } from './agentInvite';

function readTab(): AgentInvite | null {
  if (typeof window === 'undefined') return null;
  const invite = parseAgentInvite(window.location.pathname, window.location.hash);
  if (!invite) return null;
  try {
    // The caretaker opened their own link: that is an ordinary tab of theirs.
    if (invite.hostPeerId === `peer-${localStorage.getItem('swarm-mesh-node-id')}`) return null;
  } catch { /* storage unavailable */ }
  return invite;
}

const tab = readTab();

export const agentTab = (): AgentInvite | null => tab;
