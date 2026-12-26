/**
 * useMinedSwarm: the SWARM the shared chain really paid the signed-in member
 * for mining, shared by the Wallet's Mining tab and the Node Dashboard. It
 * reads the same ledger as the wallet's assets, so the two always agree.
 */
import { useEffect, useState } from "react";
import { getCurrentUser } from "@/lib/auth";
import { getLocalBlockSigner } from "@/lib/blockchain/blockHeader";
import { getSwarmChain, type MinedRewards } from "@/lib/blockchain/chain";
import { onChainTipChange } from "@/lib/blockchain/chainTip";

/** Why this device can't mine a block right now, if it can't. */
export type MiningBlocker = "wallet-locked" | "catching-up" | null;

export interface MinedSwarm {
  /** Null until the chain has loaded. */
  mined: MinedRewards | null;
  blocker: MiningBlocker;
  nextReward: { full: number; hollow: number };
}

/** The wallet can lock or unlock without a new block. */
const RECHECK_MS = 15_000;

export function useMinedSwarm(): MinedSwarm {
  const userId = getCurrentUser()?.id ?? "";
  const [state, setState] = useState<MinedSwarm>({ mined: null, blocker: null, nextReward: { full: 0, hollow: 0 } });

  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    const chain = getSwarmChain();
    const refresh = async () => {
      await chain.whenReady();
      const signer = await getLocalBlockSigner();
      if (stopped) return;
      setState({
        mined: chain.getMinedRewards(userId),
        blocker: !signer ? "wallet-locked" : !chain.isCaughtUp() ? "catching-up" : null,
        nextReward: { full: chain.nextMinerReward(false), hollow: chain.nextMinerReward(true) },
      });
    };
    void refresh();
    const off = onChainTipChange(() => void refresh());
    const timer = setInterval(() => void refresh(), RECHECK_MS);
    return () => { stopped = true; off(); clearInterval(timer); };
  }, [userId]);

  return state;
}
