import { useEffect } from "react";
import { startWalletTipSync } from "@/lib/blockchain/wallets/walletTips";

export function WalletTipService() {
  useEffect(() => startWalletTipSync(), []);
  // Bounties, airdrops and drops: their tokens move as signed tips, so they are served alongside.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@/lib/tokenHolds/holdSync").then(({ startHoldSync }) => { if (!gone) stop = startHoldSync(); });
    return () => { gone = true; stop?.(); };
  }, []);
  return null;
}
