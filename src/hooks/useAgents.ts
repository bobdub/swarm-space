import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { connectedAgents, subscribeAgents } from '@/lib/agents/agentHost';
import { ASK_MS, listAgents, onAgentsChange, type ListedAgent } from '@/lib/agents/agentStore';

/** The member's bots, kept current across tabs, with a clock for the sessions that wait. */
export function useAgents() {
  const account = useAuth().user?.id;
  const [agents, setAgents] = useState<ListedAgent[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const connected = useSyncExternalStore(subscribeAgents, connectedAgents);

  useEffect(() => {
    let live = true;
    const load = () => listAgents().then(
      (found) => { if (live) { setNow(Date.now()); setAgents(found); } },
      (error) => console.warn('[agents] bots could not be read', error),
    );
    void load();
    const stop = onAgentsChange(() => void load());
    return () => { live = false; stop(); };
  }, [account]);

  const ticking = agents.some((agent) => agent.ask);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  return { agents: agents.map((agent) => (agent.ask && now >= agent.ask.at + ASK_MS ? { ...agent, ask: undefined } : agent)), now, connected };
}
