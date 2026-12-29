import { useState, useSyncExternalStore } from "react";
import { Copy } from "lucide-react";
import { getSwarmMeshStandalone } from "@/lib/p2p/swarmMesh.standalone";

const subscribe = (changed: () => void) => getSwarmMeshStandalone().onTabChange(changed);
const isInAnotherTab = () => getSwarmMeshStandalone().isInAnotherTab();

/** True while another tab of this browser is the one on the mesh. */
// eslint-disable-next-line react-refresh/only-export-components
export const useInAnotherTab = () => useSyncExternalStore(subscribe, isInAnotherTab, () => false);

/** Says why this tab isn't connected, and lets the person connect it instead. */
export function OtherTabBanner() {
  const elsewhere = useInAnotherTab();
  const [taking, setTaking] = useState(false);
  if (!elsewhere) return null;

  const take = async () => {
    setTaking(true);
    try { await getSwarmMeshStandalone().useThisTab(); } finally { setTaking(false); }
  };

  return (
    <div role="status" className="relative z-40 flex flex-wrap items-center justify-center gap-2 border-b border-primary/30 bg-card px-3 py-2 text-xs text-foreground sm:text-sm">
      <Copy className="h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0">Swarm is already open in another tab, so this one isn't connected. Using this tab disconnects the other.</span>
      <button
        type="button"
        onClick={() => { void take(); }}
        disabled={taking}
        className="rounded-full border border-primary/50 px-3 py-1 font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
      >
        Use this tab
      </button>
    </div>
  );
}
