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
  // An asset the member is given for the first time joins their wallet and is announced.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@/lib/blockchain/wallets/assetDiscovery").then(({ startAssetDiscovery }) => { if (!gone) stop = startAssetDiscovery(); });
    return () => { gone = true; stop?.(); };
  }, []);
  // News of token launches, sub-chains and bounties, once the ledger backs it.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@/lib/announcements/alerts").then(({ startAlerts }) => { if (!gone) stop = startAlerts(); });
    return () => { gone = true; stop?.(); };
  }, []);
  return null;
}
