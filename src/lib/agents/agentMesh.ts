import { hotBoxMesh } from '@/lib/hotbox/hotboxMesh';
import { attachAgentHost } from './agentHost';
import { agentTab } from './agentTab';

/** Answer this member's bots over the app's mesh. A bot's own tab answers nobody. Returns how to let go. */
export function attachAgentsToMesh(): () => void {
  return agentTab() ? () => {} : attachAgentHost(hotBoxMesh());
}
