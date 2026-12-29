import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Coins, TrendingUp, TrendingDown, Shield, Users, Wallet as WalletIcon, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getProfileToken } from "@/lib/blockchain/storage";
import { creatorVaultAddress } from "@/lib/blockchain/creatorVaultCustody";
import { creatorVaultBacking } from "@/lib/blockchain/creatorVaultBacking";
import { creditsDueOf, openingDueOf, payOpeningDue, reconcileCreatorVault } from "@/lib/blockchain/creatorVaultLedger";
import type { CreatorToken, CreatorVault } from "@/lib/blockchain/types";
import {
  buyCreatorTokens,
  closeCreatorMarket,
  getCreatorVault,
  ladderState,
  vaultPrice,
  quoteBuy,
  quoteSell,
  sellCreatorTokens,
  withdrawCreatorEarnings,
} from "@/lib/blockchain/creatorVault";
import { getSwarmBalance } from "@/lib/blockchain/token";
import { getProfileTokenHolding } from "@/lib/blockchain/profileTokenBalance";
import { shownHolding } from "@/lib/blockchain/provenHolding";
import { CreatorAirdrop } from "@/components/profile/CreatorAirdrop";
import { CreatorBounties } from "@/components/profile/CreatorBounties";
import { useToast } from "@/hooks/use-toast";
import { usesBackedPrice } from "@/lib/blockchain/creatorPricing";
import { networkNow } from "@/lib/time/networkClock";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listPayAssets, listReceiveAssets, payWith, quotePay, quoteReceive, receiveIn, type AssetChoice, type AssetQuote } from "@/lib/blockchain/creatorMarketAssets";

interface Props {
  profileUserId: string;
  isOwnProfile: boolean;
  viewerId: string | null;
}

function fmt(n: number, digits = 4) {
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function CreatorMarketTab({ profileUserId, isOwnProfile, viewerId }: Props) {
  const { toast } = useToast();
  const [token, setToken] = useState<CreatorToken | null>(null);
  /** False until the first read answers: an unread market is not an undeployed one. */
  const [loaded, setLoaded] = useState(false);
  const [vault, setVault] = useState<CreatorVault | null>(null);
  const [swarm, setSwarm] = useState(0);
  const [custody, setCustody] = useState(0);
  /** SWARM of the opening price this vault never got. */
  const [openingDue, setOpeningDue] = useState(0);
  /** SWARM still to be released for the Credits this market was deployed with. */
  const [creditsDue, setCreditsDue] = useState(0);
  const refreshVersion = useRef(0);
  const [heldTokens, setHeldTokens] = useState(0);
  const [ownerHeld, setOwnerHeld] = useState(0);
  const [buyAmount, setBuyAmount] = useState("10");
  const [sellAmount, setSellAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [busy, setBusy] = useState(false);
  /** Other assets go through the SWARM Market, at its prices: what the member can pay with and be paid in. */
  const [payAssets, setPayAssets] = useState<AssetChoice[]>([]);
  const [receiveAssets, setReceiveAssets] = useState<AssetChoice[]>([]);
  const [payKey, setPayKey] = useState("swarm");
  const [receiveKey, setReceiveKey] = useState("swarm");
  const [payQuote, setPayQuote] = useState<AssetQuote | null>(null);
  const [receiveQuote, setReceiveQuote] = useState<AssetQuote | null>(null);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    const t = await getProfileToken(profileUserId).catch(() => undefined);
    if (version !== refreshVersion.current) return;
    // A failed read keeps what is on screen.
    if (t === undefined) return;
    // The token is shown at once: nothing below may leave the market looking undeployed.
    setToken(t); setLoaded(true);
    const read = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
    const [v, holding, ownerHolding, balance, held] = await Promise.all([
      t ? read(getCreatorVault(t.tokenId), null) : Promise.resolve(null),
      t && viewerId ? read(getProfileTokenHolding(viewerId, t.tokenId), null) : Promise.resolve(null),
      t ? read(getProfileTokenHolding(t.userId, t.tokenId), null) : Promise.resolve(null),
      viewerId ? read(getSwarmBalance(viewerId), 0) : Promise.resolve(0),
      t ? read(getSwarmBalance(creatorVaultAddress(t.tokenId)), 0) : Promise.resolve(0),
    ]);
    if (version !== refreshVersion.current) return;
    setVault(v); setHeldTokens(holding?.amount ?? 0);
    setOwnerHeld(ownerHolding?.amount ?? 0);
    if (t) {
      // A purchase that another trade came before counts for a little less than this device wrote down.
      const counted = (userId: string, amount: number, show: (n: number) => void) =>
        void shownHolding(userId, t.tokenId, amount).then((n) => { if (version === refreshVersion.current) show(n); }).catch(() => {});
      if (viewerId && holding) counted(viewerId, holding.amount, setHeldTokens);
      if (ownerHolding) counted(t.userId, ownerHolding.amount, setOwnerHeld);
    }
    setSwarm(balance); setCustody(held);
    // Take up trades made on other devices; a change announces itself and comes back here.
    if (t) void reconcileCreatorVault(t.tokenId);
    if (t) void creditsDueOf(t.tokenId).catch(() => 0).then((due) => { if (version === refreshVersion.current) setCreditsDue(due); });
    if (t) void openingDueOf(t.tokenId).catch(() => 0).then((due) => { if (version === refreshVersion.current) setOpeningDue(due); });
    if (t && viewerId) {
      const [pay, receive] = await Promise.all([
        listPayAssets(viewerId, t.tokenId).catch(() => []), listReceiveAssets(viewerId, t.tokenId).catch(() => []),
      ]);
      if (version !== refreshVersion.current) return;
      setPayAssets(pay); setReceiveAssets(receive);
    }
  }, [profileUserId, viewerId]);

  useEffect(() => {
    void refresh();
    const onUpdate = () => void refresh();
    if (typeof window !== "undefined") {
      window.addEventListener("creator-token-updated", onUpdate);
      window.addEventListener("creator-vault-update", onUpdate);
      window.addEventListener("blockchain-transaction", onUpdate);
      return () => {
        ++refreshVersion.current;
        window.removeEventListener("creator-token-updated", onUpdate);
        window.removeEventListener("creator-vault-update", onUpdate);
        window.removeEventListener("blockchain-transaction", onUpdate);
      };
    }
  }, [refresh]);

  const buyN = Number.isFinite(Number(buyAmount)) ? Math.max(0, Number(buyAmount)) : 0;
  const sellN = Number.isFinite(Number(sellAmount)) ? Math.max(0, Number(sellAmount)) : 0;
  const buyQuote = useMemo(() => quoteBuy(vault, buyN), [vault, buyN]);
  const sellQuote = useMemo(() => quoteSell(vault, sellN), [vault, sellN]);
  const ladder = useMemo(() => ladderState(vault), [vault]);
  const currentPrice = vaultPrice(vault);
  const backed = usesBackedPrice(networkNow());
  const unlockedSupply = token?.supply ?? 0;
  const circulating = vault?.circulatingSupply ?? 0;
  const availableForSale = Math.max(0, unlockedSupply - circulating);
  const buyExceedsAvailable = buyN > availableForSale;
  const isClosed = !!(vault?.closed || token?.closedAt);
  const backing = creatorVaultBacking(vault, custody);
  const isCreator = isOwnProfile && viewerId === token?.userId;
  const withdrawN = Number(withdrawAmount);
  const withdrawValid = Number.isFinite(withdrawN) && withdrawN > 0 && withdrawN <= backing.claimable;

  const payAsset = payAssets.find((a) => a.key === payKey) ?? null;
  const receiveAsset = receiveAssets.find((a) => a.key === receiveKey) ?? null;
  const tokenId = token?.tokenId;
  // What the purchase costs in the chosen asset, and what the sale pays in it, at the SWARM Market's figures.
  useEffect(() => {
    let live = true;
    setPayQuote(null);
    if (!viewerId || !payAsset || !(buyQuote.cost > 0)) return;
    void quotePay(viewerId, payAsset.asset, buyQuote.cost)
      .then((q) => { if (live) setPayQuote(q); })
      .catch((err) => { if (live) setPayQuote({ amount: 0, error: (err as Error).message }); });
    return () => { live = false; };
  }, [viewerId, payAsset, buyQuote.cost, tokenId]);
  useEffect(() => {
    let live = true;
    setReceiveQuote(null);
    if (!viewerId || !receiveAsset || !(sellQuote.proceeds > 0)) return;
    void quoteReceive(viewerId, receiveAsset.asset, sellQuote.proceeds)
      .then((q) => { if (live) setReceiveQuote(q); })
      .catch((err) => { if (live) setReceiveQuote({ amount: 0, error: (err as Error).message }); });
    return () => { live = false; };
  }, [viewerId, receiveAsset, sellQuote.proceeds, tokenId]);

  const handleBuy = async () => {
    if (!viewerId || !token || buyN <= 0) return;
    setBusy(true);
    let swapped: string | null = null;
    try {
      if (payAsset) {
        const paid = await payWith(viewerId, payAsset.asset, buyQuote.cost);
        swapped = `${fmt(paid, 8)} ${payAsset.label}`;
      }
      await buyCreatorTokens({ buyerId: viewerId, tokenId: token.tokenId, tokens: buyN });
      toast({ title: "Purchase complete", description: swapped ? `Bought ${buyN} ${token.ticker} for ${swapped}` : `Bought ${buyN} ${token.ticker}` });
      await refresh();
    } catch (err) {
      const why = (err as Error).message;
      toast({
        title: "Purchase failed", variant: "destructive",
        description: swapped ? `Your ${swapped} became SWARM at the SWARM Market, and that SWARM is in your wallet. The purchase itself did not go through: ${why}` : why,
      });
      if (swapped) await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const handleSell = async () => {
    if (!viewerId || !token || sellN <= 0) return;
    setBusy(true);
    try {
      const { proceeds } = await sellCreatorTokens({ sellerId: viewerId, tokenId: token.tokenId, tokens: sellN });
      setSellAmount("");
      if (receiveAsset) {
        try {
          const got = await receiveIn(viewerId, receiveAsset.asset, proceeds);
          toast({ title: "Sold to vault", description: `Sold ${sellN} ${token.ticker} for ${fmt(got, 8)} ${receiveAsset.label}` });
        } catch (err) {
          toast({
            title: "Sold for SWARM instead", variant: "destructive",
            description: `Sold ${sellN} ${token.ticker} for ${fmt(proceeds)} SWARM, which is in your wallet. The SWARM Market could not pay it in ${receiveAsset.label}: ${(err as Error).message}`,
          });
        }
      } else {
        toast({ title: "Sold to vault", description: `Sold ${sellN} ${token.ticker}` });
      }
      await refresh();
    } catch (err) {
      toast({ title: "Sell failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handlePayOpening = async () => {
    if (!viewerId || !token || !isCreator) return;
    if (!window.confirm(`Pay ${fmt(openingDue)} SWARM from your wallet into the ${token.ticker} vault? It is split over the vault's layers and can't be taken back.`)) return;
    setBusy(true);
    try {
      const paid = await payOpeningDue(viewerId, token.tokenId);
      toast({ title: "Vault completed", description: `${fmt(paid)} SWARM is in the ${token.ticker} vault. Your opening tokens count again.` });
      await refresh();
    } catch (err) {
      toast({ title: "Payment failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async () => {
    if (!viewerId || !token || !isCreator || !withdrawValid) return;
    const amt = withdrawN;
    if (!window.confirm(`Claim ${fmt(amt)} SWARM from the Creator Earnings layer to your native wallet?`)) return;
    setBusy(true);
    try {
      await withdrawCreatorEarnings({ creatorId: viewerId, tokenId: token.tokenId, amount: amt });
      toast({ title: "Withdrawn", description: `${amt} SWARM to your wallet` });
      setWithdrawAmount("");
      await refresh();
    } catch (err) {
      toast({ title: "Withdraw failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseMarket = async () => {
    if (!viewerId || !token || !isCreator) return;
    if (!window.confirm("Close this market permanently? This cannot be undone. The Open Market bucket will be sent to the community pool.")) return;
    setBusy(true);
    try {
      await closeCreatorMarket({ creatorId: viewerId, tokenId: token.tokenId });
      toast({ title: "Market closed" });
      await refresh();
    } catch (err) {
      toast({ title: "Close failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  if (!token && !loaded) {
    return <div className="px-6 py-16 text-center text-sm text-foreground/70" role="status">Loading market…</div>;
  }
  if (!token) {
    return (
      <div className="rounded-md border border-dashed border-border bg-muted/30 px-6 py-16 text-center text-sm text-foreground/70 backdrop-blur-xl">
        {isOwnProfile ? (
          <>
            <p className="mb-3 font-display uppercase tracking-[0.2em] text-foreground">
              No Creator Token deployed
            </p>
            <p>
              Launch your token from Wallet → Creator Token. Your current launch cost is shown there.
            </p>
          </>
        ) : (
          "This creator hasn't launched a token market yet."
        )}
      </div>
    );
  }

  const rewards = { ownerId: token.userId, token, isCreator, viewerId, held: heldTokens, marketClosed: isClosed };
  const v = vault;
  const canSell = backing.backed && heldTokens > 0 && ((v?.buybackReserve ?? 0) > 0 || (v?.stabilityFloor ?? 0) > 0);

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4 text-sm text-muted-foreground">
        Settlement: SWARM · Held in Coin Vault: <span className="font-mono text-foreground">{fmt(custody)} SWARM</span>
        {!vault && <p className="mt-2">No vault record yet. A purchase starts a funded vault; viewing this profile does not create one.</p>}
        {openingDue > 0 && !isClosed && (
          <div className="mt-2 space-y-2" data-testid="creator-opening-due">
            <p>
              {fmt(openingDue)} SWARM of this token's deployment never reached the vault. The market counts only what the vault holds,
              and the opening tokens can't be sold until it is paid in.
            </p>
            {isCreator && (
              <Button size="sm" onClick={handlePayOpening} disabled={busy || swarm < openingDue}>
                {swarm < openingDue ? `You need ${fmt(openingDue)} SWARM to complete it` : `Pay in the missing ${fmt(openingDue)} SWARM`}
              </Button>
            )}
          </div>
        )}
        {creditsDue > 0 && !isClosed && (
          <p className="mt-2" data-testid="creator-credits-liquidity">
            This token was deployed with Credits, and its market is open. {fmt(creditsDue)} SWARM of its liquidity is held in Credits
            until the Market Vault releases it here by itself. The opening tokens can be sold from then on. There is nothing more to pay.
          </p>
        )}
        {vault && !backing.backed && <p className="mt-2 text-destructive">Recorded layers exceed held SWARM by {fmt(backing.shortfall)}. Sell-backs, earnings claims and closure are unavailable until the vault is reconciled. Sync your wallet before retrying.</p>}
      </div>
      {isClosed && (
        <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-foreground/80 flex items-center gap-2">
          <Lock className="h-4 w-4 text-primary" /> This market is <strong className="mx-1">closed</strong> — trading and listings are disabled.
        </div>
      )}
      {/* Header */}
      <div className="rounded-md border border-border bg-muted/30 p-6 backdrop-blur-xl">
        {token.banner && (
          <img
            src={token.banner}
            alt={`${token.name} banner`}
            className="mb-5 aspect-[3/1] w-full rounded-md border border-border object-cover"
          />
        )}
        <div className="flex flex-wrap items-center gap-4">
          {token.image && (
            <img src={token.image} alt={token.ticker} className="h-16 w-16 rounded-md object-cover" />
          )}
          <div className="min-w-0 flex-1 break-words">
            <div className="font-display text-2xl uppercase tracking-[0.2em] text-foreground">
              {token.name}
            </div>
            <div className="text-sm text-foreground/60">
              ${token.ticker} · Creator Token Market
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground/70" data-testid="creator-market-supply">
              <span><span className="font-mono text-foreground">{fmt(circulating, 2)}</span> circulating</span>
              <span>Owner holds <span className="font-mono text-foreground">{fmt(ownerHeld, 2)}</span> ${token.ticker}</span>
            </div>
            {token.description && (
              <p className="mt-2 text-sm text-foreground/70">{token.description}</p>
            )}
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-widest text-foreground/50">Current Price</div>
            <div className="font-mono text-2xl text-primary">
              {fmt(currentPrice, 6)} SWARM
            </div>
          </div>
        </div>
      </div>

      <CreatorAirdrop {...rewards} />
      <CreatorBounties {...rewards} />

      {/* Stats */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={<TrendingUp className="h-4 w-4" />} label="Circulating" value={fmt(v?.circulatingSupply ?? 0, 2)} />
        <StatCard
          icon={<Coins className="h-4 w-4" />}
          label="Available for Sale"
          value={`${fmt(availableForSale, 2)} / ${fmt(unlockedSupply, 0)}`}
        />
        <StatCard icon={<Coins className="h-4 w-4" />} label="Lifetime Deposits" value={`${fmt(v?.totalDeposited ?? 0, 2)} SWARM`} />
        <StatCard icon={<Shield className="h-4 w-4" />} label="Stability Floor" value={`${fmt(v?.stabilityFloor ?? 0, 2)} SWARM`} />
        <StatCard icon={<Users className="h-4 w-4" />} label="Community" value={`${fmt(v?.communityContributed ?? 0, 2)} SWARM`} />
        <StatCard icon={<WalletIcon className="h-4 w-4" />} label="Open Market" value={`${fmt(v?.buybackReserve ?? 0, 2)} SWARM`} />
        <StatCard icon={<TrendingDown className="h-4 w-4" />} label="Lifetime Buybacks" value={`${fmt(v?.lifetimeBuybacks ?? 0, 2)} SWARM`} />
        <StatCard icon={<Coins className="h-4 w-4" />} label="Creator Earnings" value={`${fmt(v?.creatorEarnings ?? 0, 2)} SWARM`} />
        <StatCard icon={<TrendingUp className="h-4 w-4" />} label="You Hold" value={`${fmt(heldTokens, 2)} ${token.ticker}`} />
      </div>

      {/* Ladder: only before the vault-backed price, which pays every sell in full from the backing. */}
      {backed ? (
        <p className="rounded-md border border-border bg-muted/30 p-4 text-xs text-foreground/70" data-testid="creator-backed-price-note">
          The price of {token.ticker} follows the liquidity its vault holds behind the tokens in circulation.
          Every purchase raises it, every sale lowers it, and adding liquidity raises it for everyone.
          If someone else trades just before you, your trade goes by the price it meets.
        </p>
      ) : (
      <div className="rounded-md border border-border bg-muted/30 p-6">
        <div className="mb-3 flex items-center justify-between">
          <div className="font-display uppercase tracking-[0.2em] text-foreground">Buyback Ladder</div>
          <div className="text-xs text-foreground/60">
            Active Tier: <span className="font-mono text-primary">T{ladder.active}</span> · Ratio{" "}
            {(ladder.ratio * 100).toFixed(1)}%
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {ladder.tiers.map((step) => {
            const active = ladder.active >= step.tier;
            return (
              <div
                key={step.tier}
                className={`rounded-md border p-3 text-center text-xs transition ${
                  active
                    ? "border-border bg-muted/30 text-foreground"
                    : "border-border bg-muted/30 text-foreground/50"
                }`}
              >
                <div className="font-mono">T{step.tier}</div>
                <div className="mt-1 font-display uppercase tracking-widest">{step.label}</div>
                <div className="mt-1 text-[10px] text-foreground/60">
                  unlocks {Math.round(step.unlockShare * 100)}%
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Buy / Sell — open to everyone, including the creator */}
      {viewerId && !isClosed && (
        <div className="grid gap-6 md:grid-cols-2">
          <div role="form" className="rounded-md border border-border bg-muted/30 p-6 space-y-3">
            <div className="font-display uppercase tracking-[0.2em] text-foreground">Buy {token.ticker}</div>
            <div className="text-xs text-foreground/60">Your SWARM: {fmt(swarm, 4)}</div>
            {payAssets.length > 0 && (
              <div className="space-y-1">
                <label htmlFor="creator-pay-with" className="text-xs text-foreground/70">Pay with</label>
                <Select value={payAsset ? payKey : "swarm"} onValueChange={setPayKey}>
                  <SelectTrigger id="creator-pay-with" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="swarm">SWARM · {fmt(swarm, 4)}</SelectItem>
                    {payAssets.map((a) => <SelectItem key={a.key} value={a.key}>{a.label} · {fmt(a.balance, 4)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="text-[10px] uppercase tracking-widest text-foreground/50">
              Market has {fmt(availableForSale, 2)} {token.ticker} unlocked · {fmt(unlockedSupply, 0)}/
              {token.maxSupply.toLocaleString()} total supply unlocked
            </div>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={availableForSale}
              value={buyAmount}
              onChange={(e) => setBuyAmount(e.target.value)}
              placeholder="Tokens to buy"
            />
            <div className="text-sm text-foreground/70">
              Cost: <span className="font-mono">{fmt(buyQuote.cost, 4)} SWARM</span> · avg{" "}
              <span className="font-mono">{fmt(buyQuote.perToken, 6)}</span>/token
            </div>
            {payAsset && buyN > 0 && (
              <div className="text-xs text-foreground/70" data-testid="creator-pay-quote">
                {!payQuote ? "Pricing…" : payQuote.error ? <span className="text-destructive">{payQuote.error}</span> : (
                  <>You pay about <span className="font-mono">{fmt(payQuote.amount, 8)} {payAsset.label}</span>. It is swapped for SWARM at the SWARM Market's price, and that SWARM buys the tokens.</>
                )}
              </div>
            )}
            <Button
              type="button"
              onClick={handleBuy}
              disabled={busy || buyN <= 0 || buyExceedsAvailable || (payAsset ? !payQuote || !!payQuote.error : buyQuote.cost > swarm)}
              className="w-full"
            >
              {buyExceedsAvailable
                ? `Only ${fmt(availableForSale, 2)} available`
                : !payAsset && buyQuote.cost > swarm
                  ? "Insufficient SWARM"
                  : `Buy ${buyN || 0} ${token.ticker}${payAsset ? ` with ${payAsset.label}` : ""}`}
            </Button>
          </div>

          <div role="form" className="rounded-md border border-border bg-muted/30 p-6 space-y-3">
            <div className="font-display uppercase tracking-[0.2em] text-foreground">Sell to Vault</div>
            <div className="text-xs text-foreground/60">You hold: {fmt(heldTokens, 4)} {token.ticker}</div>
            {receiveAssets.length > 0 && (
              <div className="space-y-1">
                <label htmlFor="creator-receive-in" className="text-xs text-foreground/70">Receive</label>
                <Select value={receiveAsset ? receiveKey : "swarm"} onValueChange={setReceiveKey}>
                  <SelectTrigger id="creator-receive-in" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="swarm">SWARM</SelectItem>
                    {receiveAssets.map((a) => <SelectItem key={a.key} value={a.key}>{a.label} · the SWARM Market holds {fmt(a.balance, 4)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={heldTokens}
              value={sellAmount}
              onChange={(e) => setSellAmount(e.target.value)}
              placeholder="Tokens to sell"
              disabled={!canSell}
            />
            <div className="text-sm text-foreground/70">
              Proceeds: <span className="font-mono">{fmt(sellQuote.proceeds, 4)} SWARM</span>{" "}
              {sellQuote.capped && sellN > 0 && (
                <span className="text-[10px] text-primary">(liquidity-capped)</span>
              )}
            </div>
            {sellN > 0 && sellQuote.source !== "none" && (
              <div className="text-[10px] uppercase tracking-widest text-foreground/50">
                Paid from{" "}
                {sellQuote.source === "backing"
                  ? "the vault's backing"
                  : sellQuote.source === "reserve"
                  ? `Ladder Tier ${sellQuote.tier}`
                  : sellQuote.source === "floor"
                    ? "Stability Floor"
                    : `Ladder Tier ${sellQuote.tier} + Stability Floor`}
              </div>
            )}
            {receiveAsset && sellN > 0 && sellQuote.proceeds > 0 && (
              <div className="text-xs text-foreground/70" data-testid="creator-receive-quote">
                {!receiveQuote ? "Pricing…" : receiveQuote.error ? <span className="text-destructive">{receiveQuote.error}</span> : (
                  <>You receive about <span className="font-mono">{fmt(receiveQuote.amount, 8)} {receiveAsset.label}</span>. The vault pays SWARM, which is swapped at the SWARM Market's price.</>
                )}
              </div>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={handleSell}
              disabled={busy || !canSell || sellN <= 0 || sellN > heldTokens || sellN > circulating || sellQuote.proceeds <= 0 || (!!receiveAsset && (!receiveQuote || !!receiveQuote.error))}
              className="w-full"
            >
              {heldTokens <= 0
                ? "No tokens held"
                : sellN > 0 && sellQuote.proceeds <= 0
                  ? "No vault liquidity"
                  : `Sell ${sellN || 0} ${token.ticker}`}
            </Button>
          </div>
        </div>
      )}

      {/* Creator earnings withdraw */}
      {isCreator && viewerId && (
        <div role="form" className="rounded-md border border-border bg-muted/30 p-6 space-y-3">
          <div className="font-display uppercase tracking-[0.2em] text-foreground">Creator Earnings</div>
          <div className="text-sm text-foreground/70">
            Claimable: <span className="font-mono">{fmt(backing.claimable, 4)} SWARM</span>
          </div>
          <div className="flex gap-2">
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={backing.claimable}
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              placeholder="Amount to withdraw"
            />
            <Button
              type="button"
              onClick={handleWithdraw}
              disabled={busy || !withdrawValid}
            >
              Claim
            </Button>
          </div>
        </div>
      )}


      {/* Close Market — creator only */}
      {isCreator && viewerId && !isClosed && (
        <div className="rounded-md border border-border bg-muted/30 p-6 space-y-2">
          <div className="flex items-center gap-2 font-display uppercase tracking-[0.2em] text-foreground">
            <Lock className="h-4 w-4" /> Market Closure Protocol
          </div>
          <div className="text-xs text-foreground/60">
            Dissolves the Open Market bucket to the community pool and freezes this token forever (cannot be redeployed).
          </div>
          <Button type="button" variant="destructive" onClick={handleCloseMarket} disabled={busy || !backing.backed}>
            Close Market Permanently
          </Button>
        </div>
      )}
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-4">
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-foreground/60">
        {icon} {label}
      </div>
      <div className="mt-1 break-words font-mono text-lg text-foreground">{value}</div>
    </div>
  );
}