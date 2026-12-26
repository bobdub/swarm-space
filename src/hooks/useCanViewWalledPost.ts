import { useEffect, useReducer } from "react";
import { getSwarmChain } from "@/lib/blockchain/chain";
import { canViewWalledPost } from "@/lib/blockchain/walledPost";
import type { Post } from "@/types";

const LOOK_AGAIN = ["p2p-posts-updated", "blockchain-transaction", "swarm-block-mined"];

/** `canViewWalledPost`, asked again once the ledger has loaded: an unlock paid on another device is known only from there. */
export function useCanViewWalledPost(post: Post | null | undefined, userId: string | undefined): boolean {
  const [, look] = useReducer((n: number) => n + 1, 0);
  const canView = !post || canViewWalledPost(post, userId);
  const waiting = !canView && !!userId;
  useEffect(() => {
    if (!waiting) return;
    let here = true;
    void getSwarmChain().whenReady().then(() => { if (here) look(); }).catch(() => { /* stays locked */ });
    for (const event of LOOK_AGAIN) window.addEventListener(event, look);
    return () => {
      here = false;
      for (const event of LOOK_AGAIN) window.removeEventListener(event, look);
    };
  }, [waiting]);
  return canView;
}
