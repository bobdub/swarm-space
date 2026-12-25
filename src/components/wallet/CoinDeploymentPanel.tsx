import { useState, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Link2, Rocket, AlertTriangle, CheckCircle2, Coins, Globe, Pickaxe, Share2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { useAnnounce } from "@/hooks/useAnnounce";
import { useAuth } from "@/hooks/useAuth";
import { getSwarmBalance } from "@/lib/blockchain/token";
import { deployCoin, getUserCoins, getActiveCoins } from "@/lib/blockchain/coinDeployment";
import { COIN_DEPLOY_COST } from "@/lib/blockchain/types";
import { getDeployPricing, type DeployPricing } from "@/lib/blockchain/deployPricing";
import type { DeployedCoin } from "@/lib/blockchain/types";
import {
  COIN_MINING_EVENT,
  getCoinChainStats,
  getCoinMiningPreference,
  setCoinMiningPreference,
  type CoinChainStats,
} from "@/lib/blockchain/coinChainMining";
import {
  acceptChainOffer,
  COIN_OFFERS_EVENT,
  dismissChainOffer,
  listChainOffers,
  shareMyChain,
  type ChainOffer,
} from "@/lib/blockchain/coinChainShare";

const SHARE_COOLDOWN_MS = 60_000;

export function CoinDeploymentPanel() {
  const { user } = useAuth();
  const announce = useAnnounce();
  const [deployOpen, setDeployOpen] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [swarmBalance, setSwarmBalance] = useState(0);
  const [userCoins, setUserCoins] = useState<DeployedCoin[]>([]);
  const [networkCoins, setNetworkCoins] = useState<DeployedCoin[]>([]);
  const [pricing, setPricing] = useState<DeployPricing | null>(null);
  const [miningCoinId, setMiningCoinId] = useState<string | null>(null);
  const [chainStats, setChainStats] = useState<CoinChainStats | null>(null);
  const [offers, setOffers] = useState<ChainOffer[]>([]);
  const [sharing, setSharing] = useState(false);
  const [sharedAt, setSharedAt] = useState(0);

  // Form state
  const [chainName, setChainName] = useState("");
  const [ticker, setTicker] = useState("");
  const [projectGoal, setProjectGoal] = useState("");

  // Validation
  const tickerValid = /^[A-Z]{3,6}$/.test(ticker) && ticker !== "SWARM";
  const chainNameValid = chainName.trim().length >= 1 && chainName.length <= 32;
  const goalValid = projectGoal.trim().length >= 10;
  const coinCost = pricing?.coinDeploySwarm ?? COIN_DEPLOY_COST;
  const canAfford = swarmBalance >= coinCost;
  const formValid = tickerValid && chainNameValid && goalValid && canAfford;

  useEffect(() => {
    if (!user) return;
    void loadData();

    const interval = setInterval(() => void loadData(), 15000);
    const refreshOffers = () => setOffers(listChainOffers(user.id));
    const refreshMining = () => {
      setMiningCoinId(getCoinMiningPreference(user.id));
      void loadData();
    };
    const refreshCoins = () => void loadData();
    window.addEventListener(COIN_OFFERS_EVENT, refreshOffers);
    window.addEventListener(COIN_MINING_EVENT, refreshMining);
    window.addEventListener("coin-deployed", refreshCoins);
    return () => {
      clearInterval(interval);
      window.removeEventListener(COIN_OFFERS_EVENT, refreshOffers);
      window.removeEventListener(COIN_MINING_EVENT, refreshMining);
      window.removeEventListener("coin-deployed", refreshCoins);
    };
  }, [user]);

  const loadData = async () => {
    if (!user) return;
    const [bal, mine, all, price] = await Promise.all([
      getSwarmBalance(user.id),
      getUserCoins(user.id),
      getActiveCoins(),
      getDeployPricing(),
    ]);
    setSwarmBalance(bal);
    setUserCoins(mine);
    setNetworkCoins(all);
    setPricing(price);
    setOffers(listChainOffers(user.id));
    setMiningCoinId(getCoinMiningPreference(user.id));
    setChainStats(mine[0] ? await getCoinChainStats(mine[0].coinId, user.id) : null);
  };

  const myCoin = userCoins[0] ?? null;
  const miningMyCoin = !!myCoin && miningCoinId === myCoin.coinId;

  const handleMiningToggle = (on: boolean) => {
    if (!user || !myCoin) return;
    setCoinMiningPreference(user.id, on ? myCoin.coinId : null);
    setMiningCoinId(on ? myCoin.coinId : null);
    toast.success(on ? `Mining ${myCoin.ticker} on its own chain` : `Stopped mining ${myCoin.ticker}`);
  };

  const handleHelpToggle = (coin: DeployedCoin, on: boolean) => {
    if (!user) return;
    setCoinMiningPreference(user.id, on ? coin.coinId : null);
    setMiningCoinId(on ? coin.coinId : null);
    toast.success(on
      ? `Helping mine ${coin.ticker}. You'll join its miners once ${coin.ticker}'s deployer is online with you.`
      : `Stopped helping mine ${coin.ticker}`);
  };

  const handleShare = async () => {
    if (!myCoin) return;
    setSharing(true);
    try {
      const sent = await shareMyChain(myCoin);
      if (sent === 0) {
        toast.error("No peers connected right now. Connect to the mesh, then share again.");
      } else {
        setSharedAt(Date.now());
        toast.success(`Shared ${myCoin.ticker} with ${sent} peer${sent === 1 ? "" : "s"}`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't share your chain");
    } finally {
      setSharing(false);
    }
  };

  const handleAddOffer = async (coinId: string) => {
    if (!user) return;
    const coin = await acceptChainOffer(user.id, coinId);
    if (coin) toast.success(`${coin.chainName} (${coin.ticker}) added to your wallet`);
    await loadData();
  };

  const handleDismissOffer = (coinId: string) => {
    if (!user) return;
    dismissChainOffer(user.id, coinId);
    setOffers(listChainOffers(user.id));
  };

  const handleDeploy = async () => {
    if (!user || !formValid || myCoin) return;
    setDeploying(true);
    try {
      const { coin } = await deployCoin({
        userId: user.id,
        chainName: chainName.trim(),
        ticker: ticker.toUpperCase(),
        projectGoal: projectGoal.trim(),
      });
      toast.success(`${coin.chainName} (${coin.ticker}) deployed on SWARM!`);
      void announce({ kind: "chain", coin });
      setDeployOpen(false);
      setChainName("");
      setTicker("");
      setProjectGoal("");
      await loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Deployment failed");
    } finally {
      setDeploying(false);
    }
  };

  if (!user) return null;

  const affordPercent = Math.min(100, (swarmBalance / coinCost) * 100);

  return (
    <div className="space-y-6">
      {/* Your Coins */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Globe className="h-5 w-5 text-primary" />
                Your Chains
              </CardTitle>
              <CardDescription>
                {myCoin
                  ? "Your chain: its own sub-chain cross-linked to SWARM. Each account deploys one."
                  : "Deploy your chain: its own sub-chain cross-linked to SWARM. Each account deploys one."}
              </CardDescription>
            </div>
            {myCoin ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Switch
                    id="mine-my-coin"
                    checked={miningMyCoin}
                    onCheckedChange={handleMiningToggle}
                    disabled={myCoin.status !== "active"}
                  />
                  <Label htmlFor="mine-my-coin" className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <Pickaxe className="h-4 w-4" />
                    Start Mining my coin
                  </Label>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={() => void handleShare()}
                  disabled={sharing || Date.now() - sharedAt < SHARE_COOLDOWN_MS}
                >
                  <Share2 className="h-4 w-4" />
                  {sharing ? "Sharing..." : "Share my Chain"}
                </Button>
              </div>
            ) : (
            <Dialog open={deployOpen} onOpenChange={setDeployOpen}>
              <DialogTrigger asChild>
                <Button size="sm" className="gap-2">
                  <Rocket className="h-4 w-4" />
                  Deploy Coin
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Rocket className="h-5 w-5" />
                    Deploy a New Coin
                  </DialogTitle>
                  <DialogDescription>
                    Launch your own blockchain cross-chained to the SWARM network.
                    Costs {coinCost.toLocaleString()} SWARM dynamically — half locks as liquidity, half supports the community pool.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-5 pt-2">
                  {/* Balance check */}
                  <div className="rounded-lg border border-border/60 p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Your SWARM</span>
                      <span className="font-semibold tabular-nums">
                        {swarmBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <Progress value={affordPercent} className="h-1.5" />
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Required: {coinCost.toLocaleString()}</span>
                      {canAfford ? (
                        <span className="flex items-center gap-1 text-primary">
                          <CheckCircle2 className="h-3 w-3" /> Sufficient
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-destructive">
                          <AlertTriangle className="h-3 w-3" /> Need {(coinCost - swarmBalance).toLocaleString()} more
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Chain Name */}
                  <div className="space-y-1.5">
                    <Label htmlFor="coin-chain-name">Chain Name</Label>
                    <Input
                      id="coin-chain-name"
                      placeholder="e.g. ArtVerse"
                      value={chainName}
                      onChange={(e) => setChainName(e.target.value)}
                      maxLength={32}
                      className={chainName && !chainNameValid ? "border-destructive" : ""}
                    />
                    <p className="text-xs text-muted-foreground">1-32 characters. The name of your blockchain.</p>
                  </div>

                  {/* Ticker */}
                  <div className="space-y-1.5">
                    <Label htmlFor="coin-ticker">Ticker</Label>
                    <Input
                      id="coin-ticker"
                      placeholder="e.g. ART"
                      value={ticker}
                      onChange={(e) => setTicker(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                      maxLength={6}
                      className={ticker && !tickerValid ? "border-destructive" : ""}
                    />
                    {ticker === "SWARM" && (
                      <p className="text-xs text-destructive">SWARM is reserved</p>
                    )}
                    <p className="text-xs text-muted-foreground">3-6 uppercase letters. Must be unique.</p>
                  </div>

                  {/* Project Goal */}
                  <div className="space-y-1.5">
                    <Label htmlFor="coin-goal">Project Goal</Label>
                    <Textarea
                      id="coin-goal"
                      placeholder="Describe what this coin powers — its purpose and vision..."
                      value={projectGoal}
                      onChange={(e) => setProjectGoal(e.target.value)}
                      rows={3}
                      maxLength={500}
                      className={projectGoal && !goalValid ? "border-destructive" : ""}
                    />
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Min 10 characters</span>
                      <span className="tabular-nums">{projectGoal.length}/500</span>
                    </div>
                  </div>

                  {/* Info block */}
                  <div className="rounded-lg bg-muted/40 border border-border/40 p-3 space-y-1 text-xs text-muted-foreground">
                    <p className="font-medium text-foreground/80">What happens on deploy:</p>
                    <ul className="list-disc list-inside space-y-0.5 ml-1">
                      <li>{coinCost.toLocaleString()} SWARM total: {(pricing?.coinLiquidityLock ?? coinCost / 2).toLocaleString()} liquidity + {(pricing?.coinPoolContribution ?? coinCost / 2).toLocaleString()} pool</li>
                      <li>A new sub-chain is created and cross-linked to SWARM</li>
                      <li>You manage the chain — it syncs to the SWARM mesh automatically</li>
                      <li>Other users can discover and interact with your coin</li>
                    </ul>
                  </div>

                  <Button
                    onClick={handleDeploy}
                    disabled={!formValid || deploying}
                    className="w-full"
                  >
                    {deploying
                      ? "Deploying..."
                      : `Deploy ${ticker || "Coin"} — ${coinCost.toLocaleString()} SWARM`}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {userCoins.length === 0 ? (
            <div className="text-center py-10 space-y-3">
              <Coins className="h-12 w-12 mx-auto text-muted-foreground/40" />
              <p className="text-muted-foreground text-sm">
                You haven't deployed any coins yet.
              </p>
              <p className="text-xs text-muted-foreground/70 max-w-xs mx-auto">
                Deploy your own blockchain on the SWARM network for{" "}
                 {coinCost.toLocaleString()} SWARM. Funds support the community pool.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {userCoins.map((coin) => (
                <CoinCard key={coin.coinId} coin={coin} isOwner />
              ))}
              {myCoin && (
                <div className="rounded-lg bg-muted/40 border border-border/40 p-3 text-xs text-muted-foreground space-y-1">
                  <p className="font-medium text-foreground/80 flex items-center gap-1.5">
                    <Pickaxe className="h-3.5 w-3.5" />
                    {!miningMyCoin
                      ? `${myCoin.ticker} mining is off`
                      : chainStats && chainStats.companions < 1
                        ? `Waiting for a member or guest to connect before mining ${myCoin.ticker}`
                        : `Mining ${myCoin.ticker}`}
                  </p>
                  {chainStats ? (
                    <p className="tabular-nums">
                      Height {chainStats.height.toLocaleString()} · Mined {chainStats.supply.toLocaleString(undefined, { maximumFractionDigits: 2 })} {myCoin.ticker}
                      {" "}· Yours {chainStats.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                      {chainStats.maturing > 0 && ` (+${chainStats.maturing.toLocaleString(undefined, { maximumFractionDigits: 2 })} maturing)`}
                    </p>
                  ) : (
                    <p>Your chain starts with its first block once mining is on and your wallet is unlocked.</p>
                  )}
                  <p>Nobody mines alone: blocks are mined only while you're online with at least one member or guest connected, one per 30-second beat under the SWARM chain's rules. Peers you share your chain with can switch to it and help mine while you're online together. Mining your coin never creates SWARM.</p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Chains peers shared */}
      {offers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Share2 className="h-4 w-4 text-primary" />
              Shared with you
            </CardTitle>
            <CardDescription>Peers shared their chains. Add one to see it in your wallet's networks.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {offers.map((offer) => (
              <div key={offer.coin.coinId} className="rounded-lg border border-border/60 p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-bold">{offer.coin.ticker}</span>{" "}
                    <span className="text-sm">{offer.coin.chainName}</span>
                    <p className="text-xs text-muted-foreground">
                      Shared by {offer.sharerName || "a peer"} · {new Date(offer.receivedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" className="gap-1" onClick={() => void handleAddOffer(offer.coin.coinId)}>
                      <Plus className="h-4 w-4" />
                      Add to wallet
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => handleDismissOffer(offer.coin.coinId)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2">{offer.coin.projectGoal}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Network Chains */}
      {networkCoins.filter((c) => c.deployerUserId !== user.id).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Network Chains</CardTitle>
            <CardDescription>Chains deployed by other users on the SWARM mesh</CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="max-h-80">
              <div className="space-y-3">
                {networkCoins
                  .filter((c) => c.deployerUserId !== user.id)
                  .map((coin) => (
                    <CoinCard
                      key={coin.coinId}
                      coin={coin}
                      helping={miningCoinId === coin.coinId}
                      onHelpToggle={(on) => handleHelpToggle(coin, on)}
                    />
                  ))}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function CoinCard({
  coin,
  isOwner,
  helping,
  onHelpToggle,
}: {
  coin: DeployedCoin;
  isOwner?: boolean;
  helping?: boolean;
  onHelpToggle?: (on: boolean) => void;
}) {
  return (
    <div className="rounded-lg border border-border/60 p-4 space-y-3 transition-colors hover:bg-accent/20">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-lg leading-none">{coin.ticker}</span>
            <Badge
              variant={coin.status === "active" ? "default" : "secondary"}
              className="text-[10px] px-1.5 py-0"
            >
              {coin.status}
            </Badge>
            {isOwner && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                yours
              </Badge>
            )}
          </div>
          <p className="text-sm font-medium mt-1">{coin.chainName}</p>
        </div>
        <Link2 className="h-4 w-4 shrink-0 text-muted-foreground/50 mt-1" />
      </div>

      <p className="text-xs text-muted-foreground line-clamp-2">{coin.projectGoal}</p>

      <Separator className="opacity-40" />

      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div>
          <span className="text-muted-foreground block">Supply</span>
          <span className="font-semibold tabular-nums">{coin.totalSupply.toLocaleString()}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">Max</span>
          <span className="font-semibold tabular-nums">{coin.maxSupply.toLocaleString()}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">Deployed</span>
          <span className="font-semibold">{new Date(coin.deployedAt).toLocaleDateString()}</span>
        </div>
      </div>

      {onHelpToggle && coin.status === "active" && (
        <div className="flex items-center gap-2 pt-1">
          <Switch id={`help-mine-${coin.coinId}`} checked={!!helping} onCheckedChange={onHelpToggle} />
          <Label htmlFor={`help-mine-${coin.coinId}`} className="flex items-center gap-1.5 text-xs cursor-pointer">
            <Pickaxe className="h-3.5 w-3.5" />
            Help mine {coin.ticker}
          </Label>
        </div>
      )}
    </div>
  );
}
