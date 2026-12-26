import { NATIVE_ASSET_ID, NETWORK } from "@/lib/blockchain/network";
import { Fragment, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowDownToLine, ArrowUpFromLine, Copy, Coins, EyeOff, Eye, Plus } from "lucide-react";
import { toast } from "sonner";
import { getCurrentUser } from "@/lib/auth";
import { getAppWalletBalances, onAppWalletUpdate } from "@/lib/blockchain/wallets/appWallet";
import { onChainTipChange } from "@/lib/blockchain/chainTip";
import { REWARD_MATURITY_BLOCKS } from "@/lib/blockchain/issuance";
import { getDeviceOnlySwarmBalance, getMaturingSwarmRewards, getSwarmBalance } from "@/lib/blockchain/token";
import { getChainMintmeBalance } from "@/lib/blockchain/deposits/mintmeDeposit";
import { getChainEthBalance } from "@/lib/blockchain/deposits/ethDeposit";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { useNativeWalletAddress } from "@/hooks/useNativeWalletAddress";
import { SwarmBridgeDialog } from "./SwarmBridgeDialog";
import { NativeTransferDialog } from "./NativeTransferDialog";
import { MintMeNativeActions } from "./NetworkActionDialogs";
import { isEvmNetwork } from "@/lib/blockchain/walletNetworkPreference";
import { EthereumEthActions } from "./EthereumEthActions";
import { QRCodeSVG } from "qrcode.react";
import { useP2PContext } from "@/contexts/P2PContext";
import { CustomTokenRow, useCustomTokens } from "./NativeCustomTokens";
import { AssetDiscoverySettings } from "./AssetDiscoverySettings";
import { NativeTokenImport } from "./NativeTokenImport";
import { customTokenRef, getRecordedTokenBalance } from "@/lib/blockchain/deposits/customTokens";
import { getUserProfileTokenHoldings, type ProfileTokenHolding } from "@/lib/blockchain/profileTokenBalance";
import { nativeWalletInventory } from "@/lib/blockchain/wallets/nativeAssets";
import { canHideAsset, hydrateHiddenAssets, listHiddenAssets, setAssetHidden, HIDDEN_ASSETS_EVENT } from "@/lib/blockchain/wallets/hiddenAssets";
import { getUserWalletCoins } from "@/lib/blockchain/coinWrap";
import { isWeightedCoin } from "@/lib/blockchain/weightedCoin";
import { WeightedCoinRow } from "./WeightedCoinRow";
import type { AssetNetwork } from "./NetworkActionDialogs";

type Layer = "native";

/** Tip-asset id used to preselect the Send & Tip modal for a wallet row. */
const TRANSFER_ASSET_ID: Record<string, string> = {
  SWARM: NATIVE_ASSET_ID,
  CREDIT: "credits",
  MINTME: "external:MINTME",
  ETH: "native:ETH",
  BTC: "external:BTC",
};

export function AssetsTab({ network = "swarm", onDeployToken }: { network?: AssetNetwork; onDeployToken?: () => void }) {
  const userId = getCurrentUser()?.id ?? "";
  const { balance: credits } = useCreditBalance(userId || null);
  const [swarm, setSwarm] = useState(0);
  const [maturing, setMaturing] = useState(0);
  const [deviceOnly, setDeviceOnly] = useState(0);
  const [mintme, setMintme] = useState(0);
  const [bridge, setBridge] = useState({ ETH: 0, BTC: 0, MINTME: 0 });
  const layer: Layer = "native";
  const [weightedCount, setWeightedCount] = useState(0);
  const [holdings, setHoldings] = useState<ProfileTokenHolding[]>([]);
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => listHiddenAssets(userId));
  const { stats, getActivePeerConnections } = useP2PContext();
  const customTokens = useCustomTokens(userId);
  const offline = Math.max(stats.connectedPeers, getActivePeerConnections().length) === 0;

  useEffect(() => {
    if (!userId) return;
    const refresh = async () => {
      setBridge(getAppWalletBalances(userId));
      setMintme(getChainMintmeBalance(userId));
      try { setHoldings(await getUserProfileTokenHoldings(userId)); } catch { /* retain last known holdings */ }
      try {
        const [shared, ripening, local] = await Promise.all([getSwarmBalance(userId), getMaturingSwarmRewards(userId), getDeviceOnlySwarmBalance(userId)]);
        setSwarm(shared); setMaturing(ripening); setDeviceOnly(local);
      } catch { /* ignore */ }
      try { setWeightedCount((await getUserWalletCoins(userId)).filter(isWeightedCoin).length); } catch { /* retain */ }
      try { setHiddenIds(await hydrateHiddenAssets(userId)); } catch { /* retain last known */ }
    };
    void refresh();
    const onHidden = () => setHiddenIds(listHiddenAssets(userId));
    const off = onAppWalletUpdate(refresh);
    const offTip = onChainTipChange(() => void refresh());
    window.addEventListener("blockchain-transaction", refresh);
    window.addEventListener("credit-transaction", refresh);
    window.addEventListener(HIDDEN_ASSETS_EVENT, onHidden);
    return () => {
      off();
      offTip();
      window.removeEventListener("blockchain-transaction", refresh);
      window.removeEventListener("credit-transaction", refresh);
      window.removeEventListener(HIDDEN_ASSETS_EVENT, onHidden);
    };
  }, [userId]);

  const rows = [
    { code: "SWARM", label: NETWORK.ticker, amount: swarm, digits: 2 },
    { code: "CREDIT", label: "Labor", amount: credits, digits: 2 },
    { code: "MINTME", label: "MintMe", amount: mintme, digits: 4 },
    { code: "ETH", label: "ETH", amount: bridge.ETH + getChainEthBalance(userId), digits: 6 },
    { code: "BTC", label: "BTC", amount: bridge.BTC, digits: 6 },
  ];
  // The wallet lists every known asset — nothing is hidden automatically.
  const inventory = nativeWalletInventory({
    swarm, credits, mintme, eth: bridge.ETH + getChainEthBalance(userId), btc: bridge.BTC, holdings,
    custom: customTokens.map((token) => ({ token, amount: getRecordedTokenBalance(userId, customTokenRef(token)), available: getRecordedTokenBalance(userId, customTokenRef(token)) })),
  });
  const hidden = new Set(hiddenIds);
  const visible = (id: string) => !hidden.has(id);
  const hide = (id: string) => setAssetHidden(userId, id, true);
  const unhide = (id: string) => setAssetHidden(userId, id, false);
  const hiddenAssets = inventory.filter((a) => hidden.has(a.id));

  return (
    <section aria-label="Assets" className="space-y-3">
      {layer === "native" && offline && !isEvmNetwork(network) && (
        <div role="status" className="flex items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-muted-foreground" />
          Waiting for peers — native transfers travel through the mesh, so a peer must be online. Like mining, they unlock once you connect.
        </div>
      )}

      {layer === "native" && <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">Wallet assets</span>
          {network === "swarm" && onDeployToken ? (
            <Button type="button" size="sm" variant="outline" disabled={!userId} onClick={onDeployToken}>
              <Plus className="mr-1 h-3 w-3" />Deploy custom token
            </Button>
          ) : (
            <NativeTokenImport userId={userId} network={isEvmNetwork(network) ? network : undefined} />
          )}
        </div>
      </div>}

      <div className="grid gap-2">
        {rows.filter((r) => visible(r.code)).map((r) => (
          <Fragment key={r.code}>
          <div className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Coins className="h-4 w-4 text-primary" /> {r.label}
              </div>
              <div className="text-xl font-semibold tabular-nums">
                {r.amount.toLocaleString(undefined, { maximumFractionDigits: r.digits })}{" "}
                <span className="text-xs font-normal text-muted-foreground">{r.code}</span>
              </div>
            </div>
            <AssetActions code={r.code} label={r.label} amount={r.amount} userId={userId}
              network={network}
              layer={layer} offline={offline}
              onHide={layer === "native" && canHideAsset(r.code, r.amount) ? () => hide(r.code) : undefined} />
          </div>
          {layer === "native" && r.code === "SWARM" && (maturing > 0 || deviceOnly > 0) && (
            <div className="space-y-1 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
              {maturing > 0 && <p>+{maturing.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM from blocks you mined, spendable once {REWARD_MATURITY_BLOCKS} more blocks are on top of each.</p>}
              {deviceOnly > 0 && <p>{deviceOnly.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM is recorded on this device only, outside any shared block. Peers can't verify it, so it isn't counted above and can't be tipped or donated.</p>}
            </div>
          )}
          {layer === "native" && r.code === "SWARM" && weightedCount > 0 && <WeightedCoinRow count={weightedCount} />}
          </Fragment>
        ))}
        {customTokens.filter((t) => visible(`custom:${customTokenRef(t)}`)).map((t) => (
          <CustomTokenRow key={customTokenRef(t)} userId={userId} token={t} layer={layer}
            network={network}
            onHide={layer === "native" && canHideAsset(`custom:${customTokenRef(t)}`, getRecordedTokenBalance(userId, customTokenRef(t))) ? () => hide(`custom:${customTokenRef(t)}`) : undefined} />
        ))}
        {layer === "native" && holdings.filter((h) => visible(`creator:${h.tokenId}`)).map((h) => (
          <div key={h.tokenId} className={`flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between ${isEvmNetwork(network) ? "opacity-50" : ""}`}>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium"><Coins className="h-4 w-4 text-primary" />{h.ticker}<span className="text-xs text-muted-foreground">Creator token</span></div>
              <div className="text-xl font-semibold tabular-nums">{h.amount.toLocaleString(undefined, { maximumFractionDigits: 6 })}</div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-shrink-0">
              {isEvmNetwork(network) ? <SwarmOnlyButtons /> : <span title={SWARM_TRANSFER_HINT} className="inline-flex"><NativeTransferDialog userId={userId} assetId={`creator:${h.tokenId}`} assetLabel={h.ticker} amount={h.amount} /></span>}
              {canHideAsset(`creator:${h.tokenId}`, h.amount) && (
                <Button type="button" size="sm" variant="ghost" onClick={() => hide(`creator:${h.tokenId}`)}>
                  <EyeOff className="mr-1 h-3 w-3" />Hide
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>

      {userId && <AssetDiscoverySettings userId={userId} />}

      {layer === "native" && hiddenAssets.length > 0 && (
        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="text-xs font-medium text-muted-foreground">Hidden assets</p>
          <ul className="space-y-1">
            {hiddenAssets.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate text-muted-foreground">{a.label}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => unhide(a.id)}>
                  <Eye className="mr-1 h-3 w-3" />Show
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function AssetActions({ code, label, amount, userId, layer, network, onHide }: {
  code: string; label: string; amount: number; userId: string; layer: Layer; offline: boolean;
  network: AssetNetwork;
  onHide?: () => void;
}) {
  const cls = "grid grid-cols-2 gap-2 sm:flex sm:flex-shrink-0";
  const hideButton = onHide && (
    <Button type="button" size="sm" variant="ghost" onClick={onHide} title="Hide this asset while its balance is zero.">
      <EyeOff className="mr-1 h-3 w-3" />Hide
    </Button>
  );
  const swarmOnly = layer === "native" && network === "mintme" && ["SWARM", "CREDIT", "ETH", "BTC"].includes(code);
  if (swarmOnly) {
    return <div className={`${cls} opacity-50`}><SwarmOnlyButtons />{hideButton}</div>;
  }
  // The Ethereum view only moves ETH and Ethereum tokens; SWARM, Credits, MINTME and BTC are greyed out.
  if (layer === "native" && network === "ethereum") {
    if (code === "ETH") return <div className={cls}><EthereumEthActions userId={userId} amount={amount} />{hideButton}</div>;
    return <div className={`${cls} opacity-50`}><SwarmOnlyButtons hint={code === "MINTME" ? "MINTME lives on MintMe. Switch the network to MintMe to deposit or withdraw it." : `Not supported on Ethereum`} />{hideButton}</div>;
  }
  if (layer === "native" && code === "SWARM") {
    return (
      <div className={cls}>
        <SwarmBridgeDialog mode="deposit" balance={amount} userId={userId} className="w-full sm:w-auto" />
        <span title={SWARM_TRANSFER_HINT} className="inline-flex"><SwarmBridgeDialog mode="withdraw" balance={amount} userId={userId} className="w-full sm:w-auto" /></span>
      </div>
    );
  }
  if (layer === "native" && code === "CREDIT") {
    return (
      <div className={cls}>
        <ReceiveDialog label={label} userId={userId} />
        <span title={SWARM_TRANSFER_HINT} className="inline-flex"><NativeTransferDialog userId={userId} assetId={TRANSFER_ASSET_ID.CREDIT} assetLabel="Labor" amount={amount} /></span>
        {hideButton}
      </div>
    );
  }
  if (layer === "native" && code === "MINTME") {
    return (
      <div className={cls}>
        <MintMeNativeActions userId={userId} amount={amount} network={network} />
        {hideButton}
      </div>
    );
  }
  if (layer === "native" && (code === "ETH" || code === "BTC")) {
    return (
      <div className={cls}>
        <ReceiveDialog label={label} userId={userId} note="Native SWARM transfers only for now." />
        <span title={SWARM_TRANSFER_HINT} className="inline-flex"><NativeTransferDialog userId={userId} assetId={TRANSFER_ASSET_ID[code]} assetLabel={label} amount={amount} /></span>
        {hideButton}
      </div>
    );
  }
  const reason = "External deposits for this asset are not available yet.";
  return (
    <div className={cls}>
      <Button type="button" variant="outline" size="sm" disabled title={reason}><ArrowDownToLine className="mr-1 h-3 w-3" />Receive</Button>
      <Button type="button" variant="outline" size="sm" disabled title={reason}>
        <ArrowUpFromLine className="mr-1 h-3 w-3" />Transfer / Withdraw
      </Button>
    </div>
  );
}

const SWARM_TRANSFER_HINT = "Only transfer to online peers on SWARM";
const SWARM_ONLY_HINT = "Only supported on SWARM";

function SwarmOnlyButtons({ hint = SWARM_ONLY_HINT }: { hint?: string }) {
  return <>
    <span title={hint} className="inline-flex"><Button type="button" variant="outline" size="sm" disabled className="pointer-events-none w-full"><ArrowDownToLine className="mr-1 h-3 w-3" />Receive</Button></span>
    <span title={hint} className="inline-flex"><Button type="button" variant="outline" size="sm" disabled className="pointer-events-none w-full"><ArrowUpFromLine className="mr-1 h-3 w-3" />Transfer</Button></span>
  </>;
}

function ReceiveDialog({ label, userId, note }: { label: string; userId: string; note?: string }) {
  const [open, setOpen] = useState(false);
  const addr = useNativeWalletAddress(userId);
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={!userId} onClick={() => setOpen(true)}>
        <ArrowDownToLine className="mr-1 h-3 w-3" />Receive
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Receive {label}</DialogTitle></DialogHeader>
          {addr && <div className="mx-auto rounded-md border p-3"><QRCodeSVG value={addr} size={176} bgColor="#ffffff" fgColor="#000000" aria-label="Native wallet address QR code" /></div>}
          <Label>Your native SWARM wallet address</Label>
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-mono text-xs">{addr || "Loading address…"}</span>
            <Button type="button" size="icon" variant="ghost" disabled={!addr} aria-label="Copy address"
              onClick={() => void navigator.clipboard.writeText(addr).then(() => toast.success("Wallet address copied"))}>
              <Copy className="h-4 w-4" />
            </Button>
          </div>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}
