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
  // The pub's weekly quiz: villagers enter, finished answers go in, and Bob's Kitty pays out.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@/lib/pub/quiz/quizKeeper").then(({ startQuizKeeper }) => { if (!gone) stop = startQuizKeeper(); });
    return () => { gone = true; stop?.(); };
  }, []);
  // A Credits purchase cut short by a closed tab gets its SWARM.
  useEffect(() => {
    const settle = () => void Promise.all([import("@/lib/auth"), import("@/lib/blockchain/creditTrades")])
      .then(([{ getCurrentUser }, { settleCreditTrades }]) => { const me = getCurrentUser()?.id; return me ? settleCreditTrades(me) : undefined; }).catch(() => {});
    settle();
    window.addEventListener("wallet-lock-changed", settle);
    return () => window.removeEventListener("wallet-lock-changed", settle);
  }, []);
  return null;
}
